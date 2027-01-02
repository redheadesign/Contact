import { batchSize, begin, remaining } from './batches'
import { readQueue, type Resize, type Throughput } from './profileReaders'
import type { Effort, Run } from './batchTypes'
import { accepted, clock, findChannel, handle, keyFor, type Contact, type Data } from './model'
import { isPhoto } from './photos'
import { statusLogo } from './statusMark'
import { knownCompanies, companyKey } from './companies'

// Stored only in the encrypted vault. A checkpoint is not permission to
// resume after the app closes, and newly imported cards never join this run.
export type ProfileItem = {
  id: string
  tgId: string
  updatedAt: string
  channel?: 'linked' | string
  state: 'queued' | 'ready' | 'empty' | 'unavailable' | 'changed' | 'local'
  posts?: number
  linked?: boolean
  retry?: boolean
  issue?: 'peer' | 'panel' | 'changed' | 'unknown'
}
export type ProfileRun = {
  includeStatuses?: boolean
  id: string
  previewOf?: string
  packsOnly?: true
  items: ProfileItem[]
  model?: string
  instruction: string
  effort: Effort
  // Length of the immutable prefix already transferred to data.analysis.
  prepared?: number
  probes?: number
  sourceRepairs?: {next?:true; retries?:true}
  throughput?: Throughput
}
type Result = {
  status: 'ok'
  id: string
  bio: string
  username?: string
  telegramContact?: boolean
  statusIcon?: string
  statusLabel?: string
  statusDocId?: string
  statusPackTitle?: string
  statusGift?: true
  channel?: string
  channelId?: string
  linked?: boolean
  channelTitle?: string
  channelAvatar?: string
  channelBio?: string
  channelState: 'available' | 'none' | 'unknown'
  channelPosts?: Contact['channelPosts']
}
export type ProfileReply = Result | {status: 'unavailable'; issue?:ProfileItem['issue']} |
  {status: 'deferred' | 'login' | 'limited' | 'unsupported' | 'cancelled' | 'offline' | 'dialog' | 'moved'}
export type ProfileProgress = {
  phase: 'connecting' | 'sources' | 'login' | 'reading' | 'preparing' | 'pausing'
  done: number
  total: number
  loaded: number
  unavailable: number
  etaMinutes?: number
  group?: [number,number]
  workers?: number
  perMinute?: number
}

export const hasPeer = (c: Contact) => /^[1-9]\d{0,15}$/.test(c.tgId) && Number(c.tgId) < 2 ** 52
const active = (d: Data, c: Contact) => !d.deleted[keyFor(c)] && !d.reviews?.[keyFor(c)]?.archived

export function startProfiles(data: Data, prefs: Pick<ProfileRun, 'effort' | 'model' | 'instruction' | 'includeStatuses'>): Data {
  if (remaining(data.analysis) || data.profileRun) throw new Error('Сначала завершите текущую очередь.')
  const items = data.contacts.filter(c => active(data, c)).map((c): ProfileItem => ({
    id: c.id, tgId: c.tgId, updatedAt:c.updatedAt,
    ...(hasPeer(c) ? { state:'queued', channel:'linked' } : { state:'local' }),
  }))
  if (!items.some(i => i.state === 'queued')) throw new Error('Нет доступных профилей Telegram.')
  return {...data, analysis:undefined, profileRun: {id:crypto.randomUUID(), items,
    prepared:0, effort:prefs.effort, model:prefs.model, instruction:prefs.instruction.trim(),
    ...(prefs.includeStatuses && {includeStatuses:true})}}
}

// Restored retries can finish ahead of thousands of ordinary profiles.
// Form full groups from completed rows, without moving the prepared prefix
// or reordering requests. Do this only before source preparation or after
// it has finished: native preparation reports positions in this snapshot.
function batchReady(items:ProfileItem[], prepared = 0) {
  if (items.length-prepared < batchSize) return items
  let gap = -1, done = 0
  for (let i=prepared; i<items.length; i++) {
    if (items[i].state !== 'queued') done++
    else if (gap < 0) gap = i
  }
  const end = prepared + done - done%batchSize
  if (gap < 0 || gap >= end) return items
  const prefix = items.slice(0,gap)
  const rest:ProfileItem[] = []
  for (let i=gap; i<items.length; i++) {
    const item = items[i]
    if (prefix.length < end && item.state !== 'queued') prefix.push(item)
    else rest.push(item)
  }
  return prefix.concat(rest)
}

// 0.12.0/1 could stop in the middle of a streak. Give the earlier misses
// one retry at the back, without revisiting any successfully read cards.
export function resumeProfiles(data:Data):Data {
  const run = data.profileRun
  if (!run) return data
  if (run.prepared !== undefined) {
    const items = batchReady(run.items,run.prepared)
    return items === run.items ? data : {...data,profileRun:{...run,items}}
  }
  if (data.analysis) return data
  const retry = run.items.filter(i=>i.state==='unavailable')
    .map(i=>({...i, state:'queued' as const, retry:true}))
  return {...data, profileRun:{...run, prepared:0,
    items:batchReady([...run.items.filter(i=>i.state!=='unavailable'),...retry])}}
}

export function profileProgress(run: ProfileRun): ProfileProgress {
  const meter: ProfileProgress = {phase:'connecting',done:0,total:0,loaded:0,unavailable:0}
  for (const item of run.items) {
    if (item.state === 'local') continue
    meter.total++
    if (item.state !== 'queued') meter.done++
    if (item.state === 'ready' || item.state === 'empty') meter.loaded++
    if (item.state === 'unavailable') meter.unavailable++
  }
  return meter
}

type Post = NonNullable<Contact['channelPosts']>[number]

// A local media refresh is tied to a finished collection. No new import,
// unknown channel, changed profile or archived card may join it.
function previewScope(data:Data, analysis:NonNullable<Data['analysis']>) {
  const ids = new Set(analysis.items.filter(i=>i.state !== 'changed').map(i=>i.id))
  return data.contacts.filter(c => ids.has(c.id) && active(data,c) && hasPeer(c) && c.profileState === 'checked')
}

export function startPreviews(data:Data, packsOnly=false):Data {
  const analysis = data.analysis
  if (!analysis?.profiles || data.profileRun || analysis.stopped || remaining(analysis))
    throw new Error('Сначала завершите разбор профилей.')
  const items = previewScope(data,analysis)
    // Only an observed gift rules out a set. An empty field can also
    // mean the set dialog loaded too late.
    .filter(c => !packsOnly || (isPhoto(c.statusIcon)
      ? !c.statusPackTitle && !c.statusGift : !!c.statusDocId))
    .map((c):ProfileItem => {
      const channel = !packsOnly && !c.manual.includes('channel') && c.channelSource.startsWith('Профиль') &&
        c.channelState==='available' && /^-[1-9]\d{0,15}$/.test(c.channelPeerId ?? '') ? c.channelPeerId : undefined
      return {id:c.id,tgId:c.tgId,updatedAt:c.updatedAt,state:'queued',channel}
    })
  if (!items.length) throw new Error(packsOnly ? 'Нет новых наборов для проверки.' : 'Нет проверенных профилей Telegram.')
  return {...data,profileRun:{id:crypto.randomUUID(),previewOf:analysis.id,packsOnly:packsOnly || undefined,items,prepared:0,
    effort:analysis.effort,model:analysis.model,instruction:analysis.instruction ?? ''}}
}

// Only retain previews bound to the same numeric broadcast. A title or a
// recycled username alone is not a channel identity. Cached-only text must
// not silently become new evidence for a model request.
function latestPosts(fresh: Post[] | undefined, previous: Post[] | undefined, peer: string | undefined) {
  if (!fresh && !previous?.length) return undefined
  const posts: Post[] = []
  for (const [items, cached] of [[fresh,false],[previous,true]] as const) {
    for (const p of items ?? []) {
      if (p.forwarded || (!p.text.trim() && !isPhoto(p.thumbnail)) || !Number.isFinite(Date.parse(p.date))) continue
      if (p.target && peer && !p.target.startsWith('post:' + peer.slice(1) + ':')) continue
      const seen = posts.find(other => p.target && other.target ? p.target === other.target :
        p.text === other.text && p.date === other.date)
      if (seen) {
        // Never attach an old picture to a different post, even in the same channel.
        if (cached && p.target && p.target === seen.target && p.date === seen.date) {
          if (!seen.thumbnail && isPhoto(p.thumbnail)) seen.thumbnail = p.thumbnail
          if (!seen.text.trim() && p.text.trim()) {
            seen.text = p.text
            seen.authored = false
          }
        }
        continue
      }
      posts.push(cached ? {...p, authored:false} : {...p})
    }
  }
  return posts.sort((a,b)=>Date.parse(b.date)-Date.parse(a.date) ||
    (Number(b.target?.split(':')[2])||0) - (Number(a.target?.split(':')[2])||0)).slice(0,3)
}

function statusFields(card:Contact, result:Result) {
  const same = !!result.statusDocId && result.statusDocId === card.statusDocId
  const gift = result.statusDocId && (result.statusGift || (same && !result.statusPackTitle && card.statusGift))
  return {
    ...(result.telegramContact !== undefined && {telegramContact: result.telegramContact}),
    ...(card.statusFinding && (!same || gift || result.statusPackTitle && result.statusPackTitle!==card.statusPackTitle) &&
      {statusFinding:undefined}),
    statusIcon:isPhoto(result.statusIcon) ? result.statusIcon : same ? card.statusIcon : undefined,
    statusBrand:gift ? undefined : (result.statusLabel && knownCompanies.get(companyKey(result.statusLabel))) ||
      (same ? card.statusBrand : undefined),
    statusDocId:result.statusDocId,
    statusPackTitle:!gift && result.statusDocId ? result.statusPackTitle || (same ? card.statusPackTitle : undefined) : undefined,
    statusGift:gift ? true as const : undefined,
  }
}

async function withStatusLogo(card:Contact) {
  if (!card.statusDocId || card.statusBrand || card.statusGift || !card.statusIcon) return card
  const statusBrand = await statusLogo(card.statusIcon)
  return statusBrand ? {...card,statusBrand} : card
}

// A set repair can also recover hints from earlier builds without granting
// any more Telegram reads. A changed card no longer matches the object key.
export async function cachedStatusHints(data:Data, live:()=>boolean) {
  const updates = new Map<Contact,Contact>()
  const run = data.profileRun
  if (run?.packsOnly && run.previewOf && data.analysis?.id === run.previewOf &&
      !remaining(data.analysis) && !data.analysis.stopped && !run.items.some(i=>i.state==='queued')) {
    for (const card of previewScope(data,data.analysis)) {
      if (!live()) break
      const updated = await withStatusLogo(card)
      if (updated !== card) updates.set(card,updated)
    }
  }
  return (current:Data) => updates.size && live() && current.profileRun?.id === run?.id &&
    current.analysis?.id === run?.previewOf
    ? current.contacts.map(c=>active(current,c) ? updates.get(c) ?? c : c)
    : current.contacts
}

// Display-only content must not change a previous analysis, its cited posts,
// or the revision used to resume a batch. A newer preview is held separately.
export function refreshPreviews(card:Contact, result:Result, packsOnly=false):Contact {
  // A metadata-only retry must not remove a cached icon on a partial read
  // or touch posts, channel details, model inputs and manual edits.
  if (packsOnly && !result.statusDocId) return card
  const next = {...card,...statusFields(card,result)}
  if (packsOnly) return next
  const peer = card.channelPeerId
  if (!peer || result.channelId !== peer || !result.linked || result.channelState !== 'available' ||
      card.channelState !== 'available' || !card.channelSource.startsWith('Профиль') || card.manual.includes('channel')) return next
  if (isPhoto(result.channelAvatar)) next.channelAvatar = result.channelAvatar
  const previous = card.channelPreview ?? card.channelPosts?.[0]
  const post = latestPosts(result.channelPosts, previous ? [previous] : undefined, peer)?.[0]
  if (post && (!previous || post.target !== previous.target || post.date !== previous.date ||
    post.thumbnail !== previous.thumbnail || post.text !== previous.text))
    next.channelPreview = {...post,authored:false}
  return next
}

// A collapsed panel or a temporarily missing field is not a request to
// erase local notes. Never transfer an old preview to a different channel.
export function enrich(card: Contact, result: Result): Contact {
  const next = {...card, ...statusFields(card,result), profileState:'checked' as const, updatedAt:clock()}
  const username=handle(result.username)
  if (username && !card.manual.includes('telegram')) next.telegram=username
  if (!card.manual.includes('bio') && result.bio.trim()) next.bio = result.bio.trim()
  const title = result.channelTitle?.trim()
  const usable = title && !/^(?:@|[a-z][a-z\d+.-]*:)/i.test(title) ? title : ''
  const link = findChannel(result.bio, handle(result.channel), usable)
  if (!card.manual.includes('channel')) {
    if (link.channel) {
      Object.assign(next, link)
      next.channelState = result.channelState === 'none' ? 'unknown' : result.channelState
      next.channelTitle = title
      next.channelPeerId = result.linked && /^-[1-9]\d{0,15}$/.test(result.channelId ?? '')
        ? result.channelId : undefined
      const same = !!next.channelPeerId && card.channelPeerId === next.channelPeerId &&
        card.channelSource.startsWith('Профиль')
      next.channelBio = result.channelBio?.trim() || (same ? card.channelBio : undefined)
      next.channelAvatar = isPhoto(result.channelAvatar) && next.channelPeerId && result.channelState === 'available'
        ? result.channelAvatar : same ? card.channelAvatar : undefined
      next.channelPosts = latestPosts(result.channelPosts, same ? card.channelPosts : undefined, next.channelPeerId)
      next.channelPreview = same && card.channelPreview &&
        Date.parse(card.channelPreview.date) > Date.parse(next.channelPosts?.[0]?.date ?? '1970-01-01')
        ? card.channelPreview : undefined
    } else {
      next.channelState = card.channel || title ? 'unknown' : result.channelState
      if (!card.channel) next.channelSource = next.channelState === 'unknown' ? 'Не проверен' : ''
    }
  }
  return accepted(next)
}

export type ProfileRunner = {
  read: () => Data
  commit: (apply:(current:Data)=>Data) => Promise<void>
  connect: (signal:AbortSignal, login:()=>void) => Promise<void>
  prepare?: (runId:string, group:(current:[number,number])=>void,
    focus?:'next'|'retries') => Promise<{restored?:number[]}|void>
  request: (runId:string, item:ProfileItem, lane:number) => Promise<ProfileReply>
  resize?: Resize
  capacity?: import('./profileReaders').CheckCapacity
  progress: (value:ProfileProgress) => void
  signal: AbortSignal
  now?: () => number
  checkpoint?: () => Promise<void> | void
}
export const dialogMessage = 'Telegram ждёт действия. Закройте диалог в Telegram Web и продолжите.'
const failures = {
  limited: 'Telegram ограничил запросы. Продолжите позже.',
  login: 'Нужно заново войти в Telegram. Нажмите «Продолжить».',
  unsupported: 'Не удалось прочитать профиль в Telegram Web. Очередь сохранена.',
  cancelled: 'Проверка Telegram остановлена. Прогресс сохранён.',
  moved: 'В Telegram сменился открытый профиль. Прогресс сохранён.',
  offline: 'Нет подключения к Telegram. Проверьте сеть и нажмите «Продолжить».',
  dialog: dialogMessage,
}
const matches = (item: ProfileItem, c?:Contact) =>
  c && c.id === item.id && item.tgId === c.tgId && item.updatedAt === c.updatedAt

// One Web K navigation per lane. Never include sign-in or time spent
// paused in the estimate. The samples live only for this invocation.
export async function collectProfiles({read,commit,connect,prepare,request,progress,signal,resize,capacity,
  checkpoint,now = () => performance.now()}: ProfileRunner) {
  const run = read().profileRun
  if (!run) return
  const runId = run.id
  const previews = !!run.previewOf
  const meter = profileProgress(run)
  const completed: {time:number;loaded:number}[] = []
  let probes = run.probes ?? 0
  const stats:Throughput={workers:1,trials:[]}
  if(resize) meter.workers=1
  const live = () => read().profileRun?.id === run.id && !signal.aborted
  function report(phase: ProfileProgress['phase']) {
    if (live()) progress({...meter,phase})
  }
  const buffer = new Map<string,{item:ProfileItem; card?:Contact}>()
  async function flush(wake=true) {
    if (!buffer.size) return
    await commit(data => {
      if (data.profileRun?.id !== runId) return data
      const reviews = {...data.reviews}
      const applied = new Map<string,ProfileItem>()
      const contacts = data.contacts.map(c => {
        const row = buffer.get(c.id)
        if (!row || !matches(row.item, c) || !active(data,c)) return c
        const update = row.card
        applied.set(c.id, update ? {...row.item,updatedAt:update.updatedAt} : row.item)
        if (!update) return c
        if (previews) return update
        const key = keyFor(c)
        const {analyzedAt:_, codexRevision:__, ...rest} = reviews[key] ?? {}
        reviews[key] = rest
        return update
      })
      const items = data.profileRun.items.map((row):ProfileItem => buffer.has(row.id)
        ? applied.get(row.id) ?? {...row,state:'changed'} : row)
      // Move only newly deferred rows. Leave the prepared prefix, in-flight
      // batch order and the tail of earlier retries untouched.
      const later = (row:ProfileItem) => row.state === 'queued' && row.retry && buffer.has(row.id)
      const throughput=stats.trials.length ? {...stats,trials:[...stats.trials]} : data.profileRun.throughput
      return {...data, reviews, contacts, profileRun:{...data.profileRun,probes,throughput,
        items:batchReady([...items.filter(row=>!later(row)),...items.filter(later)],data.profileRun.prepared)}}
    })
    buffer.clear()
    if (wake && live()) await checkpoint?.()
  }
  let previous: Data | undefined
  let cards = new Map<string,Contact>()
  let misses = 0
  let deferredStreak = 0, newlyDeferred = 0
  const restored = new Set<number>()
  if (!live()) return
  if (meter.done < meter.total) {
    report('connecting')
    await connect(signal, () => report('login'))
    if (live() && prepare && (meter.total-meter.done>=8 || run.items.some(i=>i.state==='queued' && i.retry))) {
      report('sources')
      const match = await prepare(runId,group=>{meter.group=group; report('sources')})
      for(const i of match?.restored ?? []) if(run.items[i]?.retry) restored.add(i)
      delete meter.group
    }
  }
  let savedAt = now()
  let success=false
  try {
    if (live()) report('reading')
    // A resumed queue may have thousands of items before the old retries.
    // Retry only confirmed matches early. Prepared groups stay immutable.
    const queued = run.items.filter((item,i)=>item.state==='queued' && !restored.has(i))
    const pending = restored.size
      ? run.items.filter((item,i)=>item.state==='queued' && restored.has(i)).concat(queued)
      : queued
    let finished = run.items.length - pending.length
    // A long run can outlive Web K's in-memory peer cache. Revisit only
    // matching member lists between reads, never with other lanes in flight.
    // Persist each attempt before making it, including across a crash.
    async function repair(focus:'next'|'retries') {
      if (!prepare || !live() || (meter.workers ?? 1) !== 1 ||
          read().profileRun?.sourceRepairs?.[focus]) return
      await flush()
      if (!live()) return
      await commit(data=>{
        const current=data.profileRun
        if (!live() || current?.id!==runId) return data
        return {...data,profileRun:{...current,sourceRepairs:{...current.sourceRepairs,[focus]:true}}}
      })
      if (!live()) return
      report('sources')
      try {
        await prepare(runId,group=>{meter.group=group; report('sources')},focus)
      } finally { delete meter.group }
      report('reading')
      savedAt=now()
    }
    const results=readQueue({runId,pending,resize,stats,live,now,
      capacity:run.packsOnly ? async()=>({ceiling:1,grow:false,pressure:false}) : capacity,
      before:async item=>{
        if (item.retry && buffer.has(item.id)) await flush()
        if (item.retry && newlyDeferred>=10) await repair('retries')
        else if (!item.retry && deferredStreak>=10) await repair('next')
      },
      change:workers=>{
        meter.workers=workers
        completed.length=0
        delete meter.etaMinutes
        delete meter.perMinute
        report('reading')
      },
      read:async(item,lane)=>{
        const data = read()
        if (previous !== data) {
          cards = new Map(data.contacts.map(c => [c.id,c]))
          previous = data
        }
        const card=cards.get(item.id)
        if(!card || !matches(item,card) || !active(data,card)) return {}
        return {card,reply:await request(run.id,item,lane)}
      },
    })
    for await (const {item,card:c,reply} of results) {
      if (!live()) return
      if (reply?.status==='deferred' && !item.retry) {
        deferredStreak++
        newlyDeferred++
      } else deferredStreak=0
      if (!c || !reply) {
        buffer.set(item.id,{item:{...item,state:'changed'}})
      } else {
        if (reply.status === 'unavailable' || reply.status === 'deferred') {
          // A run of private or missing peers is not evidence of a lost
          // session. Confirm Web K health independently before continuing.
          if (++misses >= 5) {
            probes++
            report('connecting')
            await connect(signal, () => report('login'))
            if (!live()) return
            misses = 0
          }
          if (reply.status === 'deferred' && !item.retry) {
            const retry = {...item,retry:true}
            pending.push(retry)
            buffer.set(item.id,{item:retry})
            if (buffer.size >= 20 || now()-savedAt >= 20000) {
              await flush()
              savedAt=now()
            }
            report('reading')
            continue
          }
          buffer.set(item.id,{item:{...item,state:'unavailable',
            issue:reply.status==='unavailable' ? reply.issue ?? 'unknown' : 'peer'}})
          meter.unavailable++
        } else if (reply.status === 'ok') {
          if (reply.id !== c.tgId) throw new Error('Telegram открыл другой профиль. Данные не сохранены.')
          misses = 0
          const card = previews ? refreshPreviews(c,reply,run.packsOnly) : enrich(c,reply)
          const enriched = run.packsOnly ? card : await withStatusLogo(card)
          buffer.set(item.id,{card:enriched,item:{...item,
            state: card.bio || card.channel ? 'ready' : 'empty',
            linked:reply.channelState === 'available',
            posts:reply.channelPosts?.length ?? 0}})
          meter.loaded++
        } else throw new Error(failures[reply.status] ?? failures.unsupported)
      }
      meter.done++
      finished++
      const time = now()
      completed.push({time,loaded:meter.loaded})
      if (completed.length > 41) completed.shift()
      const elapsed = time - completed[0].time
      if (completed.length >= 11 && elapsed > 0 && meter.done < meter.total) {
        meter.etaMinutes = Math.ceil(elapsed / (completed.length - 1) * (meter.total - meter.done) / 60000)
        meter.perMinute = Math.round((meter.loaded-completed[0].loaded)*60000/elapsed)
      } else {
        delete meter.etaMinutes
        delete meter.perMinute
      }
      report('reading')
      // Checkpoint slow runs as well, even if a full block hasn't arrived.
      if (buffer.size >= 20 || time - savedAt >= 20000 || finished % batchSize === 0) {
        await flush()
        savedAt = now()
      }
    }
    success=true
  } finally {
    // Keep a partial checkpoint on errors, without starting a new upload.
    await flush(success)
  }
  if (live() && !run.previewOf) report('preparing')
}

// Prepare only the supplied snapshot. Mixing the whole active directory
// into a later batch would overwrite earlier answers and manual changes.
export async function prepareProfiles(data:Data, allowSkipped = false): Promise<Data> {
  const run = data.profileRun
  if (!run || run.previewOf || run.items.some(i => i.state === 'queued')) throw new Error('Проверка профилей не завершена.')
  const byId = new Map(data.contacts.map(c=>[c.id,c]))
  const keys = new Set<string>()
  const profiles: NonNullable<Run['profiles']> = {loaded:0,channels:0,posts:0,unavailable:[],changed:[]}
  for (const item of run.items) {
    const c = byId.get(item.id)
    if (!c || !active(data,c) || c.tgId !== item.tgId) continue
    keys.add(keyFor(c))
    if (item.state === 'changed' || !matches(item,c)) profiles.changed.push(c.id)
    else if (item.state === 'unavailable') profiles.unavailable.push(c.id)
    else if (item.state !== 'local') {
      profiles.loaded++
      if (item.linked) profiles.channels++
      profiles.posts += item.posts ?? 0
    }
  }
  if (!keys.size) {
    if (allowSkipped) return {...data, analysis:undefined, profileRun:undefined}
    throw new Error('В очереди не осталось активных контактов.')
  }
  const {effort,model,instruction} = run
  return begin({...data,profileRun:undefined}, keys, {cloud:true,profiles,effort,model,instruction})
}
