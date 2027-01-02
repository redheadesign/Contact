import { acceptRow, hasCodexEvidence, makeBatch } from './evidence'
import { clock, keyFor, type Contact, type Data } from './model'
import { analyzeAll } from './review'
import type { Batch, Effort, Row, Run, RunItem, RunProgress } from './batchTypes'

export const batchSize = 500
const versions = { rules: 4, dictionary: 4, decision: 1 }
type Options = { cloud: boolean; effort: Effort; model?: string; instruction?: string; title?: string; notices?: string[]; profiles?: Run['profiles'] }

const eligible = (data: Data, c: Contact) =>
  !data.deleted[keyFor(c)] && !data.reviews?.[keyFor(c)]?.archived

// A profile refresh covers profiles and their linked channels only. A
// self-introduction from a group has its own context and stays on device.
function analysisInput(c:Contact, run:Run) {
  if (!run.profiles || !c.tgId) return c
  const linked = c.channelState === 'available' && c.channelSource.startsWith('Профиль')
  return {...c, intro:undefined, introDate:undefined,
    channelState:linked ? c.channelState : 'unknown' as const}
}

// Keep the completed run and its original evidence, answers, profile counts
// and item order. Re-queue only active cards missing a validated response.
export async function queueUnanswered(data:Data):Promise<Data> {
  const run=data.analysis
  if (!run?.cloud || run.stopped || remaining(run) || data.profileRun) throw Error('Разбор ещё не закончен.')
  const seen=new Map(run.items.map(i=>[i.id,i]))
  const waiting=new Map<string, RunItem>()
  const cards=await Promise.all(data.contacts.map(async c=>{
    const item=seen.get(c.id)
    if (!item || !c.tgId || c.source==='Пример' || !eligible(data,c) || item.state==='codex' || item.state==='changed' ||
      data.reviews?.[keyFor(c)]?.codexRevision || run.profiles?.unavailable.includes(c.id)) return c
    const next={...c,extendedEvidence:true as const}
    if(!hasCodexEvidence(analysisInput(next,run)))return c
    waiting.set(c.id,{id:c.id,state:'waiting',rev:await revision(next,run)})
    return next
  }))
  return {...data,contacts:cards,analysis:{...run,items:run.items.map(i=>waiting.get(i.id)??i)}}
}

// Identity, archive flags and review history never go to the provider. The
// digest is only a local cache key. Re-ordering JSON keys on disk is harmless.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a === b ? 0 : 1)
      .map(([k,v]) => [k, canonical(v)]))
  return value
}
async function revision(c: Contact, run: Run) {
  const { avatar: _, conferences: _groups, chatRefs: _refs, chatArt: _art, exportable: _export, updatedAt: _updated,
    statusFinding: _statusFinding, telegramContact: _saved, channelPosts, ...values } = c
  const facts = { ...values, ...(c.extendedEvidence && {telegramContact:_saved,statusFinding:_statusFinding}),
    channelPosts: channelPosts?.map(({text, date, forwarded, authored, target}) =>
    ({text, date, forwarded, authored, target})) }
  // Preserve the revision contract of pending runs saved before a rule
  // change. A new run uses the current dictionary and cannot reuse old votes.
  const bytes = new TextEncoder().encode(JSON.stringify(canonical([run.versions, run.model, run.effort, run.instruction, facts])))
  try {
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
  } finally { bytes.fill(0) }
}

export function remaining(run?: Run) {
  return run?.items.filter(item => item.state === 'waiting').length ?? 0
}

export async function begin(data: Data, keys: Set<string>, options: Options): Promise<Data> {
  const selected = data.contacts.filter(c => keys.has(keyFor(c)) && eligible(data, c))
  if (!selected.length) throw new Error('В выборке нет доступных контактов.')
  const unavailable = new Set(options.profiles?.unavailable)
  const changed = new Set(options.profiles?.changed)
  const { next } = analyzeAll({ ...data, contacts: selected.filter(c =>
    !unavailable.has(c.id) && !changed.has(c.id)) })
  const run: Run = {
    id: crypto.randomUUID(), created: clock(), title: options.title || 'Вся картотека',
    notices: options.notices ?? [], effort: options.effort, versions, items: [], calls: 0,
    profiles: options.profiles,
    cloud: options.cloud, model: options.cloud ? options.model || undefined : undefined,
    instruction: options.cloud ? options.instruction?.trim() || undefined : undefined,
  }
  const byId = new Map(next.contacts.map(c => [c.id, c]))
  for (let offset = 0; offset < selected.length; offset += batchSize) {
    const cards = selected.slice(offset, offset + batchSize).map(c => byId.get(c.id) ?? c)
    const available = new Set(makeBatch(cards.map(c => analysisInput(c,run))).people.map(p => p.id))
    const part = await Promise.all(cards.map(async (c, i): Promise<RunItem> => {
      const review = next.reviews[keyFor(c)]
      const id = c.id
      if (changed.has(id)) return {id, state:'changed'}
      if (unavailable.has(id)) return {id, state:'local'}
      if (!available.has(i + 1) || review?.archived) {
        delete review?.analyzedAt
        delete review?.codexRevision
        return { id, state: 'empty' }
      }
      if (!options.cloud) return { id, state: 'local' }
      const rev = await revision(c, run)
      if (!options.profiles && review?.codexRevision === rev) return { id, state: 'codex', reused: true }
      if (review) {
        delete review.analyzedAt
        delete review.codexRevision
      }
      return { id, state: 'waiting', rev }
    }))
    run.items.push(...part)
  }
  return { ...next, contacts: data.contacts.map(c => byId.get(c.id) ?? c), analysis: run,
    analysisDraft: options.cloud ? undefined : data.analysisDraft }
}

export type BatchRunner = {
  read: () => Data
  commit: (apply: (current: Data) => Data) => Promise<void>
  request: (batch: Batch, effort: Effort, model?: string) => Promise<{rows: Row[]; tokens?: number}>
  signal: AbortSignal
  onProgress?: (progress: RunProgress) => void
  sourceBatch?: number
}
const malformed = 'Часть ответов не прошла проверку. Продолжите, чтобы повторить только их.'
function checkedRows(cards: Contact[], batch: Batch, rows: Row[]) {
  const answers = new Map<number, Contact>()
  const seen = new Set<number>()
  const expected = new Set(batch.people.map(p => p.id))
  for (const row of rows) {
    if (!Array.isArray(row) || !expected.has(row[0])) continue
    const id = row[0]
    if (seen.has(id)) { answers.delete(id); continue }
    seen.add(id)
    if (row.length !== 6 || !row.slice(0, 4).every(Number.isSafeInteger) ||
        ![row[4],row[5]].every(refs => Array.isArray(refs) && refs.every(Number.isSafeInteger))) continue
    const next = acceptRow(cards[id - 1], batch, row)
    if (next) answers.set(id, next)
  }
  return answers
}

// Queue ownership belongs to one unlocked window. Nothing restarts a transfer
// without a fresh gesture. Only a completed part causes a vault rewrite.
export async function processRun({ read, commit, signal, request, onProgress, sourceBatch }: BatchRunner) {
  const activeRun = read().analysis
  if (!activeRun) return
  const start: Run = activeRun
  const valid = () => !signal.aborted && read().analysis?.id === start.id
  let calls = start.calls
  let tokens = start.tokens ?? 0
  // Distinguish an isolated invalid claim from a provider that cannot
  // return a usable response at all. The latter must remain resumable.
  let validSibling = false
  async function part(targets: RunItem[], batchNumber: number, retries = 0, retry = retries > 0): Promise<void> {
    function enter(phase: RunProgress['phase'], size: number) {
      if (!valid()) return false
      onProgress?.({ runId: start.id, phase, batch: batchNumber, size, retry })
      return valid()
    }
    if (!targets.length || !enter('preparing', targets.length)) return
    const data = read()
    const live = new Map(data.contacts.map(c => [c.id, c]))
    const stale = new Set<string>()
    const candidates = await Promise.all(targets.map(async item => {
      const c = live.get(item.id)
      if (c && eligible(data, c) && item.rev === await revision(c, start)) return c
      stale.add(item.id)
    }))
    if (!valid()) return
    // A user edit could have completed while the digests were being computed.
    if (data !== read()) return part(targets, batchNumber, retries, retry)
    const cards: Contact[] = []
    const inputs: Contact[] = []
    for (const card of candidates) {
      if (!card) continue
      const input = analysisInput(card, start)
      // An authored post may have aged out while a queue was paused. Skip
      // just that card and renumber before sending the surviving candidates.
      if (!hasCodexEvidence(input)) {
        stale.add(card.id)
        continue
      }
      cards.push(card)
      inputs.push(input)
    }
    const batch = makeBatch(inputs, retries > 0 || inputs.every(c=>c.extendedEvidence))
    if (start.instruction) batch.instruction = start.instruction
    const updates = new Map<string, { before: Contact; after: Contact; hash: string }>()
    const unresolved = new Map<string, Contact>()
    async function checkpoint() {
      if (!enter('saving', cards.length)) return
      await commit(current => {
        if (!valid() || current.analysis?.id !== start.id) return current
        const reviews = { ...current.reviews }
        const accepted = new Set<string>()
        const review = new Set<string>()
        const currentCards = current.contacts.map(c => {
          if (unresolved.get(c.id) === c && eligible(current, c)) review.add(c.id)
          const result = updates.get(c.id)
          if (!result || c !== result.before || !eligible(current, c)) return c
          accepted.add(c.id)
          const key = keyFor(c)
          reviews[key] = { ...reviews[key], analyzedAt: clock(), codexRevision: result.hash }
          return result.after
        })
        const items = current.analysis.items.map((item): RunItem => {
          if (accepted.has(item.id)) return {id:item.id,state:'codex'}
          if (review.has(item.id)) return {id:item.id,state:'review'}
          if (stale.has(item.id) || updates.has(item.id) || unresolved.has(item.id)) return {id:item.id,state:'changed'}
          return item
        })
        return { ...current, reviews, contacts: currentCards, analysis: { ...current.analysis, items, calls, tokens } }
      })
    }
    const split = async () => {
      if (targets.length < 2) throw new Error('Одна карточка не помещается в запрос. Проверьте её описание.')
      const half = Math.ceil(targets.length / 2)
      // A smaller request gets a fresh retry budget and keeps its original batch.
      await part(targets.slice(0, half), batchNumber, 0, retry)
      await part(targets.slice(half), batchNumber, 0, retry)
    }
    if (!cards.length) return checkpoint()
    if (!enter('waiting', cards.length)) return
    let output: {rows: Row[]; tokens?: number}
    try {
      calls++
      output = await request(batch, start.effort, start.model)
      if (output?.tokens && Number.isSafeInteger(output.tokens) && output.tokens > 0) tokens += output.tokens
    } catch (error) {
      if (!valid()) return
      if (String(error) === 'SPLIT' && targets.length > 1) return split()
      await checkpoint()
      if (String(error) === 'SPLIT') throw new Error('Материалы не поместились в запрос. Проверьте описание контакта.')
      throw error
    }
    if (!enter('checking', cards.length)) return
    const parsed = checkedRows(inputs, batch, Array.isArray(output?.rows) ? output.rows : [])
    if (parsed.size) validSibling = true
    await Promise.all(Array.from(parsed, async ([id, result]) => {
      const before = cards[id - 1]
      const after = inputs[id - 1] === before ? result : {...before, proof:result.proof,
        role:result.role, company:result.company, updatedAt:result.updatedAt}
      updates.set(before.id, { before, after, hash: await revision(after, start) })
    }))
    const missing = targets.filter(t => !updates.has(t.id) && !stale.has(t.id))
    // A row that failed validation three times must not block other
    // batches. Retain the original card, without a model vote, revision,
    // timestamp, or an archive action. Never consume a transport error.
    if (retries >= 2 && validSibling) {
      for (const card of cards) if (!updates.has(card.id)) unresolved.set(card.id, card)
    }
    await checkpoint()
    if (!valid() || unresolved.size) return
    if (missing.length) {
      if (retries >= 2) throw new Error(malformed)
      // Keep a small, already isolated tail in one request. Recursively
      // splitting four such rows would take seven calls instead of three.
      if (missing.length === targets.length && targets.length > 1 && (!validSibling || targets.length > 8)) {
        const half = Math.ceil(missing.length / 2)
        await part(missing.slice(0, half), batchNumber, retries + 1)
        await part(missing.slice(half), batchNumber, retries + 1)
      } else await part(missing, batchNumber, retries + 1)
    }
  }
  if (sourceBatch !== undefined) {
    // The profile pipeline admits one group of 500 at a time. Deleted and
    // archived cards can make the previous groups shorter than 500.
    const waiting = start.items.filter(item => item.state === 'waiting')
    if (waiting.length > batchSize) throw new Error('В очереди больше одной партии Codex.')
    const offset = (sourceBatch - 1) * batchSize
    const profiles = read().profileRun
    const ids = profiles?.id === start.id ?
      new Set(profiles.items.slice(offset,offset+batchSize).map(t => t.id)) : undefined
    validSibling = start.items.some((t,i) => (ids ? ids.has(t.id) : i >= offset) &&
      t.state === 'codex' && !t.reused)
    return part(waiting, sourceBatch)
  }
  // A sparse tail spread across seven original groups still fits in one
  // request. Smaller recovery batches include exact per-person code lists.
  const tail=start.items.filter(i=>i.state==='waiting')
  if (read().catchUp?.runId===start.id && read().catchUp?.stage==='cards') {
    for(let i=0;valid() && i<tail.length;i+=64){
      validSibling=false
      await part(tail.slice(i,i+64),Math.floor(i/64)+1)
    }
    return
  }
  for (let i = 0; valid() && i < start.items.length; i += batchSize) {
    const group = start.items.slice(i, i + batchSize)
    validSibling = group.some(t => t.state === 'codex' && !t.reused)
    await part(group.filter(t => t.state === 'waiting'), i / batchSize + 1)
  }
}
