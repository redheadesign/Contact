import { batchSize, processRun, remaining, type BatchRunner } from './batches'
import { cachedStatusHints, collectProfiles, prepareProfiles, resumeProfiles, type ProfileRunner, type ProfileRun } from './profileQueue'
import type { Data } from './model'

// Keep arbitrary provider text, input fragments and CLI output out of
// the progress card. Only show causes exposed by our own adapter.
export function codexPauseMessage(error: unknown) {
  const reason = error instanceof Error ? error.message : String(error)
  const label = reason.startsWith('Достигнут лимит Codex') ? 'Достигнут лимит Codex.' :
    reason.startsWith('Войдите в Codex') ? 'Нужен вход в Codex.' :
    reason.startsWith('Codex не ответил вовремя') ? 'Codex не ответил вовремя.' :
    reason.startsWith('Модель недоступна') ? 'Модель Codex недоступна.' :
    reason.startsWith('Эта модель не поддерживает') ? 'Модель не поддерживает выбранный уровень рассуждений.' :
    reason.startsWith('Часть ответов не прошла') || reason.startsWith('Не удалось разобрать результат') ?
      'Ответ Codex не прошёл проверку.' :
    reason.startsWith('Материалы не поместились') ? 'Превышен размер запроса к Codex.' :
    'Codex недоступен.'
  return label + ' Сбор профилей продолжается.'
}

type Options = Omit<ProfileRunner, 'checkpoint'> & {
  analyze: BatchRunner['request']
  onProgress?: BatchRunner['onProgress']
  cancelCodex: () => void
  onCodexError?: (error:unknown) => void
}

function ready(run: ProfileRun) {
  const offset = run.prepared ?? 0
  return offset < run.items.length &&
    !run.items.slice(offset,offset+batchSize).some(item => item.state === 'queued')
}

// Advance the cursor and persist the waiting list in the same encrypted
// write. The next group is admitted only after the previous answers commit.
async function appendGroup(data:Data, run:ProfileRun):Promise<Data> {
  const offset = run.prepared ?? 0
  const group = run.items.slice(offset,offset+batchSize)
  const updated = {...run,prepared:offset+group.length}
  const next = await prepareProfiles({...data,profileRun:{...run,items:group}},true)
  const prior = data.analysis
  const part = next.analysis
  if (!part) return {...data,profileRun:updated}
  const before = prior?.profiles
  const after = part.profiles!
  const profiles = before ? {
    loaded:before.loaded+after.loaded, channels:before.channels+after.channels,
    posts:before.posts+after.posts, unavailable:[...before.unavailable,...after.unavailable],
    changed:[...before.changed,...after.changed],
  } : after
  const analysis = prior ? {...prior,profiles,items:[...prior.items,...part.items]} : {...part,id:run.id}
  return {...next,profileRun:updated,analysis}
}

export async function runProfilePipeline(options:Options) {
  const {read,commit,signal,request,analyze,onProgress,cancelCodex,onCodexError} = options
  const initial = read().profileRun
  if (!initial || signal.aborted) return
  const live = () => !signal.aborted && read().profileRun?.id === initial.id
  if (initial.previewOf) {
    if (read().analysis?.id !== initial.previewOf || remaining(read().analysis))
      throw new Error('Изменилась очередь разбора.')
    await collectProfiles(options)
    if (!live()) return
    const updated = await cachedStatusHints(read(),live)
    if (live()) await commit(data=>live() && data.profileRun?.id === initial.id &&
      data.analysis?.id === initial.previewOf && !data.profileRun.items.some(i=>i.state==='queued')
      ? {...data,contacts:updated(data),profileRun:undefined} : data)
    return
  }
  if (read().analysis && read().analysis?.id !== initial.id)
    throw new Error('В картотеке другая очередь разбора.')
  await commit(resumeProfiles)
  if (!live()) return

  // Serialize writes and legacy single-window readers. The native pool
  // reconciles each in-flight grant against every committed checkpoint.
  let tail = Promise.resolve()
  function exclusive<T>(action:()=>Promise<T>) {
    const next = tail.then(action)
    tail = next.then(()=>{},()=>{})
    return next
  }

  const model = new AbortController()
  let sending = false
  let failed = false
  let failure:unknown
  const abortModel = () => {
    model.abort()
    if (sending) cancelCodex()
  }
  signal.addEventListener('abort',abortModel,{once:true})

  async function drain(dispatched:()=>void) {
    while (live() && !model.signal.aborted && !failed) {
      const current = read()
      const run = current.profileRun!
      if (remaining(current.analysis)) {
        await processRun({
          read, signal:model.signal, onProgress,
          sourceBatch:Math.max(1,Math.ceil((run.prepared ?? 0)/batchSize)),
          commit:apply=>exclusive(()=>commit(data=>live() && !model.signal.aborted ? apply(data) : data)),
          request: async (...args)=>{
            if (!live() || model.signal.aborted) throw new Error('Разбор остановлен.')
            sending = true
            try {
              const answer = analyze(...args)
              dispatched()
              return await answer
            }
            finally { sending = false }
          },
        })
        continue
      }
      if (!ready(run)) return
      await exclusive(async()=>{
        if (!live() || model.signal.aborted) return
        const base = read()
        const next = await appendGroup(base,base.profileRun!)
        // An edit may have won the race while local evidence was prepared.
        // On conflict the loop rebuilds the group from the latest snapshot.
        await commit(data=>data === base && live() && !model.signal.aborted ? next : data)
      })
    }
  }

  let worker:Promise<void> | undefined
  const wake = () => {
    if (worker || failed || !live() || model.signal.aborted) return
    if (!remaining(read().analysis) && !ready(read().profileRun!)) return
    // Let the first request finish hashing and acquire its snapshot before
    // Telegram can replace it with a new checkpoint. Never wait for the
    // model's response here, including when a second group is already ready.
    let dispatched!:()=>void
    const started = new Promise<void>(resolve=>{dispatched=resolve})
    worker = drain(dispatched).catch(error=>{
      if (!live() || model.signal.aborted) return
      // Codex can be offline while Telegram still works. Finish collecting
      // profiles and preserve the failed request for an explicit resume.
      failed = true
      failure = error
      onCodexError?.(error)
    }).finally(()=>{ worker = undefined; dispatched() })
    return started
  }
  try {
    await wake()
    await collectProfiles({...options,
      request:options.resize ? request : (id,item,lane)=>exclusive(async()=>{
        if (!live()) return {status:'cancelled' as const}
        return request(id,item,lane)
      }),
      commit:apply=>exclusive(()=>commit(apply)),
      checkpoint:wake,
    })
    if (!live()) return
    await worker
    await wake()
    await worker
    if (!live()) return
    if (failed) throw failure
    await commit(data=>{
      if (!live()) return data
      const run = data.profileRun!
      if (run.prepared!==run.items.length || remaining(data.analysis))
        throw new Error('В очереди остались незавершённые карточки.')
      const {analysis} = data
      if (!analysis?.profiles) return {...data,profileRun:undefined}
      const diagnostics = {probes:run.probes ?? 0,retries:0,peer:0,panel:0,changed:0,unknown:0}
      for (const item of run.items) {
        if (item.retry) diagnostics.retries++
        if (item.state === 'unavailable') diagnostics[item.issue ?? 'unknown']++
      }
      return {...data,profileRun:undefined,analysis:{...analysis,profiles:{
        ...analysis.profiles,diagnostics,throughput:run.throughput}}}
    })
  } finally {
    signal.removeEventListener('abort',abortModel)
    if (!model.signal.aborted) abortModel()
    await worker
  }
}
