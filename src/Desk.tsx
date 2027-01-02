import { Button } from '@heroui/react'
import { CheckField } from './Kit'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import {
  ArrowDownCircle,
  Send,
  FileDown,
  FileUp,
  FolderOpen,
  Unplug,
  ArrowUpRight,
  Plug,
  Copy,
  Check,
  LockKeyhole,
  Eye,
} from 'lucide-react'
import {
  accepted,
  addMany,
  clock,
  empty,
  examples,
  fromProfile,
  keyFor,
  profileMissing,
  type ArchiveReason,
  type Contact,
  type Data,
  type Filters,
  type Group,
} from './model'
import { reason, tg, type Hit } from './api'
import { TransferDialog } from './TransferDialog'
import { Telegram } from './Telegram'
import { Directory, useDirectory } from './Directory'
import { Chats } from './Chats'
import { Option, PasswordForm, Editor, ProfilePane, FilterForm, filterText } from './parts'
import { portable, validateTransfer } from './transfer'
import { Updates, useUpdates, type UpdatesInfo } from './Updates'
import { Resizable, EmptyState } from '#contact-list'
import { Navigation, Pane } from './Workspace'
import { useDetailMotion } from './useMotion'
import { EmptyArt } from './EmptyArt'
import { CompanyLogos, type LogoChange } from './CompanyLogo'
import { companyKey, companyLogoKey } from './companies'
import { analyzeContact, indexContacts, matchesIndexed } from './insights'
import { companyBadge } from './evidence'
import { Analysis, Preferences, report } from './Analysis'
import { PreparingAnalysis } from './RunProgress'
import { hasCodexEvidence } from './evidence'
import { WebImport } from './WebImport'
import { connectWeb } from './webConnection'
import { hasPeer, startPreviews, startProfiles, type ProfileProgress } from './profileQueue'
import { watchRequest } from './debugResume'
import { activeCatchUp, applyDirectory, runCatchUp, startCatchUp, type DirectoryReply } from './catchUp'
import { codexPauseMessage, runProfilePipeline } from './profilePipeline'
import { LocalPhotos } from './parts'
import { collectPhotos, type Photo } from './photos'
import { chatPhotos, type WebChat } from './commonChats'
import { ArchiveList } from './Archive'
import { begin, processRun, remaining, type BatchRunner } from './batches'
import { scopeLabel, summarizeRun, type Scope } from './summary'
import type { Effort, RunProgress } from './batchTypes'
import { collections, moveCard, pruneReviews, status } from './review'
import { CodexChat, type Conversation } from './CodexChat'

const noImages: Record<string, string> = {}
const titles = {
  settings: 'Настройки',
  updates: 'Обновления',
  edit: 'Изменить контакт',
  add: 'Новый контакт',
  profile: 'Контакт',
  filters: 'Фильтры',
  import: 'Импорт картотеки',
  export: 'Перенести картотеку',
  mcp: 'Личный MCP',
  password: 'Пароль приложения',
  delete: 'Удалить контакт?',
  save: 'В картотеку',
  logout: 'Отключить Telegram?',
  json: 'Выгрузка JSON',
  approve: 'Запрос через MCP',
  analysis: 'Разбор контактов',
  processing: 'Анализ контактов',
  archive: 'Архив',
  assistant: 'Спросить Codex',
  shareSummary: 'Сводка для ассистента',
  refresh: 'Обновление профиля',
  loading: 'Профиль Telegram',
}
type Page = keyof typeof titles
type Request = { id: string; filters: Filters; tool?: 'analyze_contacts' }
const native = isTauri()

export function Desk(props: {
  data: Data
  executable: string
  protected: boolean
  lock: () => void
  updates?: UpdatesInfo
  telegramConfigured?: boolean
}) {
  const updates = useUpdates(props.updates)
  const [configured, configure] = useState(!!props.telegramConfigured)
  const [db, write] = useState(props.data),
    [hasPass, protect] = useState(props.protected)
  const [demo, simulate] = useState(!native),
    [sample, simulateWrite] = useState<Data>(() => ({ contacts: examples(), deleted: {} }))
  const data = demo ? sample : db
  const { active, archived } = useMemo(() => collections(data), [data.contacts, data.reviews])
  const index = useMemo(() => indexContacts(active), [active])
  const [dialogue, setDialogue] = useState<Conversation>(() => db.goal ? [db.goal] : [])
  const [effort, changeEffort] = useState<Effort>(db.profileRun?.effort ?? db.analysisDraft?.effort ?? db.analysis?.effort ?? 'auto')
  const [model, changeModel] = useState(db.profileRun?.model ?? db.analysis?.model ?? '')
  const [instruction, setInstruction] = useState(db.profileRun?.instruction ?? db.analysisDraft?.instruction ?? db.analysis?.instruction ?? '')
  const [progress, showProgress] = useState<RunProgress>()
  const [profileMeter, setProfileMeter] = useState<ProfileProgress>()
  const [running, setRunning] = useState(false)
  const [problem, setProblem] = useState('')
  const controller = useRef<AbortController | null>(null)
  const latest = useRef(db)
  const folderPhotos = useRef<Photo[]>([])
  const rememberPhotos = (groups: WebChat[]) => {
    folderPhotos.current = groups.filter(row => row.avatar).map(({id, avatar}) => ({id, avatar}))
  }
  const summary = useMemo(() => summarizeRun(data), [data])
  const [scope, setScope] = useState<Scope>()
  const subset = scope && summary ? summary.groups[scope] : active
  const visibleIndex = useMemo(() => subset === active ? index :
    subset === summary?.groups.all ? summary.index : indexContacts(subset), [subset, active, index, summary])
  const backTo = useRef<'assistant' | 'archive' | undefined>(undefined)
  const counts = useMemo(() => report(index), [index])
  const [pictures, setPictures] = useState<{target?: string}>()
  const totalTg = active.filter(c => c.tgId).length
  const photoCount = active.filter(c => c.tgId && data.avatars?.[c.tgId]).length
  const search = (c: Contact, f: Filters) => matchesIndexed(c, f, index.byId.get(c.id)!)
  const [tab, go] = useState<'contacts' | 'tg'>('contacts'),
    [ready, online] = useState(false)
  const [page, open] = useState<Page | undefined>(() => native && (db.profileRun || remaining(db.analysis) || activeCatchUp(db)) ? 'analysis' : undefined),
    [pending, view] = useState<Contact>(empty),
    [warn, warning] = useState('')
  const readiness = useMemo(() => {
    if (page !== 'analysis' || data.profileRun || activeCatchUp(data) || remaining(data.analysis) || !active.length) return
    return {
      eligible: active.filter(hasCodexEvidence).length,
      unchecked: active.filter(c => !data.reviews?.[keyFor(c)]?.codexRevision).length,
    }
  }, [page, active, data])
  const [batch, prepare] = useState<Contact[]>([]),
    [{ existing, linked, refreshed }, summarize] = useState({ existing: 0, linked: 0, refreshed: 0 }),
    [permit, allow] = useState(false),
    [outbound, allowExport] = useState(false)
  const [filters, setFilters] = useState<Filters>({}),
    [note, notify] = useState(''),
    [msg, fail] = useState(''),
    [busy, wait] = useState(false)
  const [request, ask] = useState<Request>(),
    [changes, compare] = useState<Contact>()
  const directory = useDirectory(subset, filters, visibleIndex)
  const rowStatus = useCallback((c: Contact) =>
    status(c, visibleIndex.byId.get(c.id)!, data.reviews?.[keyFor(c)]), [visibleIndex, data.reviews])
  const fromSettings = useRef(false)
  const current = !page && tab === 'contacts' ? directory.focused ?? pending
    : data.contacts.find(c => c.id === pending.id) ?? pending
  const opening = useRef(0),
    working = useRef(false)
  const save = async (next: Data, backup = false, checkpoint = false) => {
    if (demo) {
      simulateWrite(next)
      return
    }
    if (!checkpoint && latest.current !== db)
      throw new Error('Картотека обновилась. Повторите действие.')
    validateTransfer({ version: 1, contacts: next.contacts.map(portable) })
    if (next.reviews && next.contacts !== data.contacts) next = pruneReviews(next)
    if (next.avatars && next.contacts !== data.contacts)
      next = { ...next, avatars: collectPhotos(next).avatars }
    if (folderPhotos.current.length || (next.chatPhotos && next.contacts !== data.contacts))
      next = {...next, chatPhotos: chatPhotos(next, folderPhotos.current)}
    if (next.desktopPosts && next.contacts !== data.contacts) {
      const active = new Set(next.contacts.map((c) => c.tgId))
      next = {
        ...next,
        desktopPosts: Object.fromEntries(
          Object.entries(next.desktopPosts).filter(([id]) => active.has(id)),
        ),
      }
    }
    // Editors can also save outside task(). Keep navigation from detaching
    // them while the native store is writing the active vault.
    const ownsLock = !working.current
    if (ownsLock) { working.current = true; wait(true) }
    try {
      await invoke('store_save', { data: next, backup })
      folderPhotos.current = []
      latest.current = next
      write(next)
    } finally {
      if (ownsLock) { working.current = false; wait(false) }
    }
  }
  const close = () => {
    if (working.current) return
    if (request) {
      void invoke('queue_cancel', { id: request.id }).catch(() => {})
      ask(undefined)
    }
    opening.current++
    open(page && ['profile', 'edit', 'refresh', 'delete'].includes(page) ? backTo.current : undefined)
    backTo.current = undefined
    fail('')
    prepare([])
    allow(false)
    allowExport(false)
    warning('')
    view(empty())
    compare(undefined)
  }
  const task = async (fn: () => Promise<void>, finish?: () => void) => {
    if (working.current) return
    working.current = true
    wait(true)
    fail('')
    try {
      await fn()
      working.current = false
      finish?.()
    } catch (e) {
      fail(reason(e))
    } finally {
      working.current = false
      wait(false)
    }
  }
  // A Debug build can install unattended only on a machine that has
  // explicitly opted in. Never interrupt an editor, MCP request or job.
  const triedUpdate = useRef({version:'',retryAt:0})
  useEffect(() => {
    const version = updates.next
    if (!native || demo || !version || !updates.debug || !updates.unattended || !updates.automatic || !updates.notice ||
        updates.checking || busy || running || request || changes || tab !== 'contacts' ||
        (page && page !== 'analysis')) return
    const waiting = () => triedUpdate.current.version === version && triedUpdate.current.retryAt > Date.now()
    const tryIdle = async () => {
      if (working.current || controller.current || waiting()) return
      const hidden = await invoke<boolean>('update_idle').catch(() => false)
      if (!hidden || working.current || controller.current || stopped || waiting()) return
      triedUpdate.current = {version,retryAt:Infinity}
      await task(async () => {
        await invoke('update_install', { version, background: true }).catch(() => {
          // A user returning during download cancels the last native idle
          // check. Leave the update available and avoid a tight retry loop.
          triedUpdate.current = {version,retryAt:Date.now()+300000}
        })
      })
    }
    let stopped=false
    const timer=setInterval(() => void tryIdle(), 15000)
    return () => { stopped=true; clearInterval(timer) }
  }, [native,demo,updates.next,updates.debug,updates.unattended,updates.automatic,updates.notice,
    updates.checking,busy,running,request,changes,tab,page])
  useEffect(() => {
    if (note) {
      const t = setTimeout(() => notify(''), 3400)
      return () => clearTimeout(t)
    }
  }, [note])
  useEffect(() => {
    fail('')
  }, [page])
  useEffect(() => {
    if (!ready || demo) return
    const timer = setInterval(async () => {
      try {
        const s = await tg<{ state: string }>('status')
        if (s.state === 'idle' || s.state === 'closing') {
          online(false)
          notify('Сессия Telegram завершена.')
        }
      } catch {}
    }, 12500)
    return () => clearInterval(timer)
  }, [ready, demo])
  useEffect(() => {
    if (!db.mcp || page || demo || request || !native || tab !== 'contacts') return
    let alive = true,
      checking = false
    const timer = setInterval(async () => {
      if (checking || working.current) return
      checking = true
      try {
        const r = await invoke<Request | null>('queue_poll')
        if (!r) return
        if (!alive) {
          await invoke('queue_cancel', { id: r.id })
          return
        }
        opening.current++
        ask(r)
        open(r.tool === 'analyze_contacts' ? 'shareSummary' : 'approve')
      } catch (e) {
        notify(reason(e))
      } finally {
        checking = false
      }
    }, 1000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [db, page, demo, request, tab])
  useEffect(() => {
    if (request) {
      const t = setTimeout(() => {
        close()
        notify('Время подтверждения истекло.')
      }, 94000)
      return () => clearTimeout(t)
    }
  }, [request])
  const jump = (t: typeof tab) => {
    if (working.current) return
    if (t === 'tg' && (latest.current.profileRun || activeCatchUp(latest.current)) && controller.current) {
      navigate('analysis')
      notify('Приостановите обновление профилей.')
      return
    }
    if (demo && t === 'tg' && !native) {
      notify('Подключение доступно в приложении Contact.')
      return
    }
    setScope(undefined)
    if (t === 'tg') simulate(false)
    setPictures(undefined)
    go(t)
    close()
    open(undefined)
  }
  const toggleDemo = (value: boolean) => {
    pauseAnalysis()
    setScope(undefined)
    setPictures(undefined)
    directory.sort('original')
    if (value) simulateWrite({ contacts: examples(), deleted: {} })
    simulate(value)
    go('contacts')
    filter({})
    close()
  }
  function localContact(c: Contact, origin?: 'assistant' | 'archive') {
    backTo.current = origin
    view(c)
    warning('')
    open('profile')
  }
  function move(c: Contact, reason?: ArchiveReason) {
    void task(() => save(moveCard(data, c, reason)), () => {
      if (page === 'profile') close()
      notify(reason ? 'Контакт в архиве' : 'Контакт возвращён в картотеку')
    })
  }
  function pauseAnalysis() {
    if (!controller.current) return
    controller.current.abort()
    if (activeCatchUp(latest.current)?.stage==='directory') {
      void invoke('telegram_web_cancel').catch(()=>{})
      return
    }
    if (latest.current.profileRun) {
      setProfileMeter(value => value && {...value, phase:'pausing'})
      void invoke('telegram_web_cancel').catch(() => {})
      return
    }
    controller.current = null
    showProgress(undefined)
    setRunning(false)
    void invoke('codex_cancel', {kind:'analyze'}).catch(() => {})
  }
  useEffect(() => () => {
    if (controller.current && (latest.current.profileRun || activeCatchUp(latest.current)?.stage==='directory'))
      void invoke('telegram_web_cancel').catch(() => {})
    controller.current?.abort()
    controller.current = null
  }, [])

  function collectPreviews(packsOnly=false) {
    if (working.current || controller.current || demo || latest.current !== db) return
    setProblem('')
    selectScope()
    open('analysis')
    void task(()=>save(startPreviews(db,packsOnly),true),()=>void resumeAnalysis())
  }
  async function readDirectory(runId:string,signal:AbortSignal) {
    await connectWeb(signal,()=>{throw Error('Для обновления чатов войдите в Telegram.')})
    signal.throwIfAborted()
    return invoke<DirectoryReply>('telegram_web_directory',{runId})
  }
  function completeAnalysis(directoryOnly=false) {
    if (working.current || controller.current || demo || latest.current!==db || !db.analysis) return
    setProblem('')
    selectScope()
    open('analysis')
    if (directoryOnly) {
      const handle=new AbortController()
      controller.current=handle
      setRunning(true)
      void task(async()=>{
        try {
          const result=await readDirectory(db.analysis!.id,handle.signal)
          if (handle.signal.aborted || controller.current!==handle) return
          if (latest.current===db) await save(applyDirectory(db,result))
        } finally {
          if (controller.current===handle) {controller.current=null;setRunning(false)}
        }
      })
    } else if (activeCatchUp(db)) void resumeAnalysis()
    else void task(()=>save(startCatchUp(db),true),()=>void resumeAnalysis())
  }
  useEffect(()=>{
    const previous=db.analysis
    if (!native || demo || !updates.debug || !updates.unattended || updates.next || hasPass || busy ||
        request || changes || running || tab!=='contacts' || page && page!=='analysis' ||
        db.profileRun || !previous?.profiles || remaining(previous) && !activeCatchUp(db) || previous.stopped) return
    let taskName=''
    return watchRequest(previous.id,previous.items.length,async (runId,pending)=>{
      const tasks=activeCatchUp(db) ? ['complete'] : ['complete','directory','packs','previews']
      for (const task of tasks) {
        if (task==='complete' && !previous.cloud) continue
        if (await invoke<boolean>('debug_resume_tick',{runId,pending,task})) {
          taskName=task
          return true
        }
      }
      return false
    },()=>taskName==='complete'||taskName==='directory' ? completeAnalysis(taskName==='directory') : collectPreviews(taskName==='packs'))
  },[db,native,demo,hasPass,updates.debug,updates.unattended,updates.next,busy,request,changes,running,tab,page])

  function startProfileAnalysis() {
    if (working.current || controller.current || demo) return
    setProblem('')
    selectScope()
    void task(() => save(startProfiles(data,{model,effort,instruction,includeStatuses:true})), () => void resumeAnalysis())
  }
  async function resumeAnalysis() {
    if (controller.current || demo || (!latest.current.profileRun && !remaining(latest.current.analysis) && !activeCatchUp(latest.current))) return
    const handle = new AbortController()
    controller.current = handle
    setProblem('')
    setRunning(true)
    try {
      const read = () => latest.current
      const onProgress = (event:RunProgress) => {
        if (handle === controller.current && !handle.signal.aborted) showProgress(event)
      }
      const analyze: BatchRunner['request'] = (batch, effort, selected) =>
        invoke('codex_analyze', { batch, effort, ...(selected && {model:selected}) })
      const commit: BatchRunner['commit'] = async apply => {
        // A paused profile reader still flushes its last local results.
        // Locking or unmounting revokes the whole coordinator instead.
        while (working.current && controller.current === handle) await new Promise(resolve => setTimeout(resolve,50))
        if (controller.current !== handle) return
        const base = latest.current
        const next = apply(base)
        if (next !== base) await save(next,false,true)
      }
      const complete=()=>runCatchUp({read,commit,signal:handle.signal,request:analyze,onProgress,
        readDirectory:id=>readDirectory(id,handle.signal),
        recognize:sheet=>invoke('codex_statuses',{sheet,effort:read().analysis?.effort,
          ...(read().analysis?.model && {model:read().analysis?.model})})})
      if (latest.current.profileRun) {
        const includeStatuses=latest.current.profileRun.includeStatuses && !latest.current.profileRun.previewOf
        await runProfilePipeline({
          read,commit,analyze,onProgress,signal:handle.signal,connect:connectWeb,
          progress:value=>{ if (controller.current === handle) setProfileMeter(value) },
          prepare:async(runId,group,focus)=>{
            const progress = new Channel<[number,number]>()
            progress.onmessage=group
            return invoke<{restored?:number[]}>('telegram_web_prepare',{runId,progress,...(focus && {focus})})
          },
          request:(runId,item,lane)=>invoke('telegram_web_profile',{runId,id:item.tgId,channel:item.channel,lane}),
          resize:(runId,workers)=>invoke('telegram_web_pool',{runId,workers}),
          capacity:()=>invoke('telegram_web_capacity'),
          cancelCodex:()=>{ void invoke('codex_cancel',{kind:'analyze'}).catch(()=>{}) },
          onCodexError:(error)=>{if (controller.current === handle) {
            showProgress(undefined)
            setProblem(codexPauseMessage(error))
          }},
        })
        if (includeStatuses && !handle.signal.aborted && !read().profileRun && read().analysis?.cloud &&
            !remaining(read().analysis) && !read().analysis?.stopped) {
          await commit(d=>startCatchUp(d))
          await complete()
        }
      } else if (activeCatchUp(read())) {
        await complete()
      } else {
        await processRun({read,commit,signal:handle.signal,request:analyze,onProgress})
      }
    } catch (e) {
      if (!handle.signal.aborted) setProblem(reason(e))
    } finally {
      if (handle === controller.current) {
        controller.current = null
        showProgress(undefined)
        setProfileMeter(undefined)
        setRunning(false)
      }
    }
  }
  function filter(f: Filters) {
    directory.select(undefined)
    setFilters(f)
  }
  function selectScope(value?: Scope, f: Filters = {}) {
    setScope(value)
    filter(f)
  }
  function runAnalysis(cloud: boolean, incoming?: Contact[], notices: string[] = []) {
    if (working.current || demo) return
    if (data.profileRun || remaining(data.analysis) || activeCatchUp(data)) {
      navigate('analysis')
      notify('Сначала завершите текущий разбор.')
      return
    }
    const cards = (incoming ?? active).filter(c => !data.deleted[keyFor(c)] && !data.reviews?.[keyFor(c)]?.archived)
    if (!cards.length) { notify('Нет новых или доступных контактов'); return }
    notify('')
    setProblem('')
    open('processing')
    let queued = false
    void task(async () => {
      const db = incoming ? addMany(data, cards.map(c => ({...c, exportable: false}))) : data
      if (incoming) {
        const photos = collectPhotos(db, cards.map(c => ({id:c.tgId, avatar:c.avatar})))
        if (photos.changed) db.avatars = photos.avatars
        if (photos.skipped) notices = [...notices, 'Пропущено фотографий ' + photos.skipped]
      }
      const groups = new Set(cards.flatMap(c => c.conferences))
      const title = incoming ? groups.size === 1 ? [...groups][0] : 'Чатов ' + groups.size : undefined
      const next = await begin(db, new Set(cards.map(keyFor)), { cloud, effort, model, instruction, title, notices })
      queued = !!remaining(next.analysis)
      await save(next)
    }, () => {
      setPictures(undefined)
      go('contacts')
      prepare([])
      selectScope('all')
      open('analysis')
      if (queued) void resumeAnalysis()
    })
  }
  function analyzeSelection(cards: Contact[], cloud: boolean, notices?: string[]) {
    runAnalysis(cloud, cards, notices)
  }
  function decide(field: 'company' | 'role', value: string) {
    const confirmed = { ...current, [field]: value, updatedAt:clock(),
      manual: [...new Set([...current.manual, field])] }
    void task(() => save({...data, contacts: data.contacts.map(c=>c.id === current.id ? confirmed : c)}),
      () => {
        view(confirmed)
        if (!value) notify(field === 'company' ? 'Компания отклонена' : 'Должность отклонена')
      })
  }
  async function edit(c: Contact, logo?: LogoChange) {
    const contacts = data.contacts.some((x) => x.id === c.id)
      ? data.contacts.map((x) => (x.id === c.id ? c : x))
      : [c, ...data.contacts]
    const next = { ...data, contacts }
    if (logo && companyKey(c.company) && logo.key === companyLogoKey(c.company, data.companyLogos)) {
      const library = { ...data.companyLogos }
      if (logo.image) library[logo.key] = logo.image
      else delete library[logo.key]
      next.companyLogos = library
    }
    await save(next)
    if (page === 'add') {
      go('contacts')
      selectScope()
      directory.select(c.id)
      directory.sort('original')
    }
    close()
    notify('Контакт сохранён')
  }
  const saveSelection = (cards: Contact[]) => {
    const selected = new Map(cards.map((c) => [keyFor(c), c]))
    let existing = 0, linked = 0, refreshed = 0
    for (const local of data.contacts) {
      const card = selected.get(keyFor(local))
      if (!card) continue
      existing++
      if (card.conferences.some((name) => !local.conferences.includes(name))) linked++
      if ((card.avatar && card.avatar !== data.avatars?.[local.tgId]) ||
          card.chatRefs?.some(r => !local.chatRefs?.some(old => r.id === old.id && r.title === old.title)) ||
          (card.bio && card.bio !== local.bio && !local.manual.includes('bio')) ||
          (card.channelPosts && JSON.stringify(card.channelPosts) !== JSON.stringify(local.channelPosts)) ||
          (card.profileState === 'checked' && local.profileState !== 'checked') ||
          (card.source === 'Telegram Web' && card.telegram && !local.telegram && !local.manual.includes('telegram'))) refreshed++
    }
    if (existing === cards.length && !linked && !refreshed) {
      if (folderPhotos.current.some(r => r.avatar !== data.chatPhotos?.[r.id] &&
          cards.some(c => c.chatRefs?.some(ref => ref.id === r.id)))) {
        void task(() => save({...data}), () => { close(); notify('Фото чатов обновлены') })
        return
      }
      close()
      notify('Выбранные контакты и чаты уже есть в картотеке')
      return
    }
    summarize({ existing, linked, refreshed })
    prepare(cards)
    allow(false)
    allowExport(false)
    open('save')
  }
  const multipleGroups = page === 'save' && batch.some(
    (card) => card.conferences.length > 1 || card.conferences[0] !== batch[0].conferences[0],
  )
  const selectedId = current.id
  const saved = data.contacts.some((c) => c.id === selectedId)
  // A paused run owns a fixed set of contacts. Manual saves may still be
  // made, but a second analysis cannot replace the saved checkpoint.
  const canAnalyzeSelection = !data.profileRun && !remaining(data.analysis) && !activeCatchUp(data)
  // Keep old local message links on saved cards only.
  const post = saved && data.desktopPosts?.[current.tgId]
  const fromChat = async (p: Hit, g: Group) => {
    const gen = ++opening.current
    open('loading')
    let profile = p,
      info = ''
    try {
      profile = { ...p, ...(await tg<Hit>('profile', { userId: p.id })) }
    } catch {
      info = 'Доступны только сведения из чата.'
    }
    if (gen !== opening.current) return
    if (profile.warning) info = 'У аккаунта есть предупреждение Telegram.'
    else if (profile.channelState === 'unknown') info = 'Канал профиля недоступен.'
    warning(info)
    view(fromProfile(profile, g.title))
    open('profile')
  }
  const refresh = async () => {
    if (current.source === 'Telegram Web' && !ready && !configured) {
      startPhotos(current.tgId)
      return
    }
    if (!ready && !configured) {
      jump('tg')
      notify('Подключите Telegram для обновления.')
      return
    }
    const ticket = ++opening.current
    try {
      if (!ready) {
        const s = await tg<{ state: string }>('start')
        if (ticket !== opening.current) return
        if (s.state !== 'ready') {
          jump('tg')
          return
        }
        online(true)
      }
      const p = await tg<Hit>('profile', { userId: current.tgId })
      if (ticket !== opening.current) return
      const after = fromProfile(p, '', current)
      if (p.channelState === 'unknown' && !after.channel) {
        after.channel = current.channel
        after.channelSource = current.channelSource
      }
      if (
        !['name', 'telegram', 'role', 'company', 'bio', 'channel', 'channelPosts', 'channelTitle',
          'channelBio', 'channelState', 'profileState', 'chatRefs'].some(
          (k) => JSON.stringify(current[k as keyof Contact]) !== JSON.stringify(after[k as keyof Contact]),
        )
      ) {
        fail('Профиль не изменился.')
        return
      }
      compare(after)
      open('refresh')
    } catch (e) {
      if (ticket === opening.current) fail(reason(e))
    }
  }
  const exportsFor = request ? active.filter((c) => search(c, request.filters)) : batch
  const allowed = exportsFor.filter((c) => c.exportable && !data.reviews?.[keyFor(c)]?.archived)
  async function folder() {
    const path = await invoke<string | null>('choose_folder')
    if (path) await save({ ...db, exportDir: path })
  }
  const next = async () => {
    // The Rust exporter reads only the unlocked vault. Reconcile pre-0.10
    // automatic fields before it projects the user's approved selection.
    const ids = new Set(allowed.map(c => c.id))
    const normalized = db.contacts.map(c => ids.has(c.id) ? accepted(c) : c)
    if (normalized.some((c,i) => c.role !== db.contacts[i].role || c.company !== db.contacts[i].company))
      await save({...db, contacts: normalized})
    const filename = await invoke<string>('export_json', {
      request: request?.id ?? null,
      ids: allowed.map((c) => c.id),
    })
    ask(undefined)
    notify('Сохранено в ' + filename)
  }
  const list = () => {
    setPictures(undefined)
    if (page === 'import') { selectScope(); setProblem('') }
    go('contacts')
    close()
  }
  function startPhotos(target?: string) {
    if (working.current) return
    if ((data.profileRun || activeCatchUp(data)) && controller.current) {
      navigate('analysis')
      notify('Приостановите обновление профилей.')
      return
    }
    navigate()
    setPictures({target})
    go('tg')
  }
  const focused = !page && tab === 'contacts' ? directory.focused : undefined
  const showDirectory = !!(active.length || scope || demo)
  const screen = page || (focused ? 'profile' : undefined)
  const detailPane = useDetailMotion(page || (tab === 'tg' ? 'tg' : 'directory'),
    screen === 'profile' ? current.id : undefined)
  const isSettings = page && ['settings', 'mcp', 'import', 'export', 'password', 'updates'].includes(page)
  const section = tab === 'tg' ? 'tg' : isSettings ? 'settings'
    : page === 'assistant' || page === 'archive' || page === 'analysis' ? page
    : backTo.current || 'contacts'

  function navigate(next?: Page) {
    if (working.current) return
    close()
    open(next)
    go('contacts')
    setPictures(undefined)
    notify('')
  }
  function back() {
    if (working.current) return
    if (!page && tab === 'tg') return jump('contacts')
    if (!page && scope) { open('analysis'); return }
    if (page === 'analysis') selectScope()
    if (page && ['edit', 'delete', 'refresh'].includes(page) && backTo.current) {
      open('profile')
      return
    }
    close()
    if (isSettings && page !== 'settings' && (page !== 'updates' || fromSettings.current))
      open('settings')
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        document.querySelector('[data-slot="popover"],[role="menu"],.filter-options')) return
      const nested = !page && tab === 'tg' && document.querySelector<HTMLButtonElement>('#telegram-toolbar .chat-heading > button')
      if (nested) nested.click()
      else if (page || scope || tab === 'tg') back()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  })

  return (
    <Preferences.Provider value={{effort, changeEffort, model, changeModel, instruction, setInstruction}}>
    <LocalPhotos.Provider value={data.avatars ?? noImages}>
    <CompanyLogos.Provider value={data.companyLogos ?? noImages}>
      <main className="shell">
        <Navigation
          selected={page === 'updates' && updates.notice ? 'updates' : section}
          count={archived.length} minimal={demo || (!data.contacts.length && !summary && !data.profileRun)}
          update={!demo && !!updates.notice}
          navigate={next => {
            if (working.current) return
            fromSettings.current = false
            if (next === 'contacts' || next === 'tg') {
              if (next !== tab || page || scope) jump(next)
              return
            }
            if (next !== 'analysis' && scope) selectScope()
            if (next === 'analysis' && summary && !data.profileRun && !scope && !remaining(summary.run)) selectScope('all')
            navigate(next)
          }}
          lock={hasPass && !demo ? () => {
            if (working.current) return
            pauseAnalysis()
            navigate()
            void task(async () => {
              if (ready) await tg('close')
              await invoke('store_lock')
            }, props.lock)
          } : undefined}
        />
        <Resizable orientation="horizontal" className="workspace">
          {showDirectory && <Resizable.Panel id="people" defaultSize="39%" minSize="278px" maxSize="490px">
            <div className="people-pane" inert={busy}>
              {demo && <div className="demo">
                <span>Вымышленные данные</span>
                {native && <Button variant="ghost" onPress={() => toggleDemo(false)}>
                  Выйти из примера <ArrowUpRight size={14} />
                </Button>}
              </div>}
              <Directory
                directory={directory}
                index={visibleIndex}
                scope={scope && (scope === 'all' ? 'Контакты' : scopeLabel(scope,summary))}
                resetScope={() => { selectScope(); navigate() }}
                status={rowStatus}
                fetchPhotos={!demo && !scope && totalTg && !photoCount ? () => startPhotos() : undefined}
                filters={filters}
                setFilters={f => {
                  if (working.current) return
                  if (!page && tab === 'contacts') opening.current++
                  filter(f)
                  if (page === 'filters' || page === 'json') navigate()
                }}
                active={!!focused}
                select={c => {
                  if (working.current) return
                  navigate()
                  directory.select(c.id)
                }}
                filter={() => navigate(page === 'filters' ? undefined : 'filters')}
                add={() => {
                  if (!native) { navigate('add'); view(empty()); return }
                  if (running) { navigate('analysis'); notify('Сначала приостановите разбор.'); return }
                  jump('tg')
                }}
                inDemo={demo}
                exportRows={cards => { navigate('json'); prepare(cards) }}
              />
            </div>
          </Resizable.Panel>}
          {showDirectory && <Resizable.Handle className="divider" aria-label="Ширина списка контактов" />}
          <Resizable.Panel id="details" minSize="338px">
            <div className="detail-pane" ref={detailPane}>
              {tab === 'tg' && (
                <Pane name="tg" title="Telegram" back={back} hidden={!!page}>
                  {pictures ? (
                    <WebImport
                      contacts={active}
                      onChats={rememberPhotos}
                      photoMode={{
                        ...pictures, avatars: data.avatars, close: list,
                        commit: async (avatars, count) => {
                          await save({...data, avatars})
                          list()
                          notify('Обновлено фото ' + count)
                        }
                      }}
                      add={() => { view({...empty(), exportable:false}); open('add') }} direct={list} save={saveSelection}
                    />
                  ) : ready ? (
                    <Chats
                      contacts={db.contacts} deleted={db.deleted} analyze={canAnalyzeSelection ? analyzeSelection : undefined}
                      add={() => { view({...empty(), exportable:false}); open('add') }}
                      open={(p, g) => void fromChat(p, g)}
                      save={saveSelection}
                      logout={() => open('logout')}
                    />
                  ) : (
                    <Telegram
                      contacts={db.contacts} deleted={db.deleted} analyze={canAnalyzeSelection ? analyzeSelection : undefined}
                      onChats={rememberPhotos}
                      save={saveSelection}
                      add={() => {
                        view({...empty(), exportable:false})
                        open('add')
                      }}
                      configured={configured}
                      configure={configure}
                      ready={online}
                      notify={notify}
                    />
                  )}
                </Pane>
              )}
              {tab === 'contacts' && !screen && !active.length && (
                <EmptyState className="start welcome">
                  <EmptyArt name="welcome" />
                  <h2>Добавьте контакты</h2>
                  <Button variant="primary" className="primary" onPress={() => jump('tg')}>
                    <Send size={16} /> Подключить Telegram
                  </Button>
                  {!demo && <Button variant="ghost" className="link" onPress={() => toggleDemo(true)}>
                    Посмотреть пример
                  </Button>}
                </EmptyState>
              )}
              {screen && (
                <Pane key={screen === 'profile' ? current.id : screen} name={screen}
                  title={screen === 'analysis' && summary && !data.profileRun && !activeCatchUp(data) ? 'Сводка' : !page && scope ? 'Сводка' : titles[screen]}
                  back={page || scope ? back : undefined}>
                  {page === 'processing' && !msg && <PreparingAnalysis />}
                  {page === 'assistant' && <CodexChat contacts={active} index={index} history={dialogue}
                    goal={data.goal} pin={goal => void task(() => save({...data, goal}))}
                    change={setDialogue} select={c => localContact(c, 'assistant')} />}
                  {page === 'archive' && <ArchiveList cards={archived} reviews={data.reviews || {}}
                    select={c => localContact(c, 'archive')} restore={c => move(c)} busy={busy} />}
                  {page === 'loading' && <p className="muted">Получаем сведения профиля…</p>}
                  {page === 'analysis' && <Analysis run={active.length ? runAnalysis : undefined} index={index} photos={photoCount} total={totalTg}
                    profiles={!demo ? {queue:data.profileRun, live:profileMeter, count:active.filter(hasPeer).length,
                      start:startProfileAnalysis,
                      extra:activeCatchUp(data),
                      report:data.catchUp,
                      complete:data.analysis?.profiles && data.analysis.cloud && !data.analysis.stopped ? ()=>completeAnalysis() : undefined,
                      previews:data.analysis?.profiles && !data.analysis.stopped ? ()=>collectPreviews() : undefined,
                      debugResume:!!updates.debug && !busy && !request && !changes && !hasPass && !updates.next
                    } : undefined}
                    summary={summary} scope={scope} select={selectScope} missing={active.filter(profileMissing).length}
                    progress={progress} readiness={readiness}
                    running={running} problem={problem} pause={pauseAnalysis}
                    resume={() => { if (!working.current) void resumeAnalysis() }}
                    assistant={() => open('assistant')}
                    refresh={!demo && totalTg ? () => startPhotos() : undefined}
                    choose={f => { if (summary) selectScope('all', f); else { filter(f); close() } }} />}
                  {screen === 'profile' && (
                    <ProfilePane
                      key={current.id}
                      c={current}
                      chatPhotos={data.chatPhotos}
                      collecting={running && !!data.profileRun}
                      demo={demo}
                      saved={saved}
                      insight={saved && !demo ? index.byId.get(current.id) ?? analyzeContact(current) : undefined}
                      review={data.reviews?.[keyFor(current)]}
                      move={saved && !demo ? reason => move(current, reason) : undefined}
                      confirmCompany={name => decide('company', name)}
                      rejectCompany={() => decide('company', '')}
                      confirmRole={name => decide('role', name)}
                      rejectRole={() => decide('role', '')}
                      warning={warn}
                      edit={() => { opening.current++; view(current); open('edit') }}
                      remove={() => { opening.current++; view(current); open('delete') }}
                      refresh={data.reviews?.[keyFor(current)]?.archived ? undefined : () => { view(current); return refresh() }}
                      photosOnly={current.source === 'Telegram Web' && !ready && !configured}
                      openPost={
                        post && /^post:[1-9]\d{0,15}:[1-9]\d{0,9}$/.test(post)
                          ? () =>
                              void invoke('link', { target: post }).catch(() =>
                                fail('Не удалось открыть сообщение в Telegram Desktop.'),
                              )
                          : undefined
                      }
                      save={() => saveSelection([current])}
                    />
                  )}
                  {(page === 'edit' || page === 'add') && <Editor contact={current} save={edit} />}
                  {page === 'filters' && (
                    <FilterForm
                      start={filters}
                      contacts={subset.map(c => {
                        const insight = visibleIndex.byId.get(c.id)!
                        return {...c, company: companyBadge(insight), role: insight.role}
                      })}
                      count={(f) => subset.filter(c => matchesIndexed(c, f, visibleIndex.byId.get(c.id)!)).length}
                      apply={(f) => {
                        filter({ ...f, query: filters.query })
                        close()
                      }}
                    />
                  )}
                  {page === 'delete' && (
                    <div className="stack">
                      <p>
                        {current.name} исчезнет из картотеки на этом компьютере. При объединении со старой
                        копией запись можно восстановить.
                      </p>
                      <Button
                        variant="primary"
                        className="primary red"
                        isDisabled={busy}
                        onPress={() =>
                          void task(
                            () =>
                              save({
                                ...data,
                                contacts: data.contacts.filter((c) => c.id !== current.id),
                                deleted: { ...data.deleted, [keyFor(current)]: clock() },
                              }),
                            () => {
                              close()
                              notify('Контакт удалён')
                            },
                          )
                        }
                      >
                        Удалить
                      </Button>
                      <Button variant="ghost" className="link" onPress={close}>
                        Отмена
                      </Button>
                    </div>
                  )}
                  {page === 'refresh' && changes && (
                    <div className="stack">
                      {(['name', 'telegram', 'role', 'company', 'bio', 'channel'] as const).map(
                        (field, i) =>
                          changes[field] !== current[field] && (
                            <div className="note" key={field}>
                              <small>
                                {['Имя', 'Telegram', 'Должность', 'Компания', 'Описание', 'Канал'][i]}
                              </small>
                              <s>{current[field] || '—'}</s>
                              <p>{changes[field] || '—'}</p>
                            </div>
                          ),
                      )}
                      <p className="muted">Ручные правки сохранятся.</p>
                      <Button
                        variant="primary"
                        className="primary"
                        onPress={() => void edit(changes).catch((e) => fail(reason(e)))}
                      >
                        Применить изменения
                      </Button>
                    </div>
                  )}
                  {page === 'save' && (
                    <div className="stack">
                      <p>{batch.length === 1 ? batch[0].name : 'Выбрано контактов ' + batch.length}</p>
                      {existing < batch.length && (
                        <p className="muted">
                          Сохранятся видимые поля и {multipleGroups ? 'названия групп' : 'название группы'}.
                          Переписка останется в Telegram.
                        </p>
                      )}
                      {existing > 0 && (
                        <p className="muted">
                          {refreshed ? 'Обновим доступные фото и недостающие ники. Сохраним ручные правки и добавим новые чаты.' : linked
                            ? multipleGroups
                              ? 'К сохранённым контактам добавим только недостающие группы.'
                              : 'К сохранённым контактам добавим только группу «' + batch[0].conferences[0] + '».'
                            : 'У сохранённых контактов все группы уже указаны.'}
                        </p>
                      )}
                      {batch.some((c) => data.deleted[keyFor(c)]) && (
                        <p className="muted">
                          Среди выбранных есть удалённые контакты. При сохранении они вернутся в картотеку.
                        </p>
                      )}
                      <CheckField isSelected={permit} onChange={(selected) => allow(selected)}>
                        У меня есть разрешение сохранить эти сведения.
                      </CheckField>
                      {existing < batch.length && (
                        <CheckField isSelected={outbound} onChange={allowExport}>
                          Разрешена выгрузка в JSON для новых контактов.
                        </CheckField>
                      )}
                      <Button
                        variant="ghost"
                        className="link"
                        onPress={() => void invoke('link', { target: 'terms' })}
                      >
                        Правила Telegram
                        <ArrowUpRight size={14} />
                      </Button>
                      <Button
                        variant="primary"
                        className="primary"
                        isDisabled={!permit || busy}
                        onPress={() => {
                          const next = addMany(
                            data,
                            batch.map((c) => ({ ...c, exportable: outbound })),
                          )
                          const added = next.contacts.length - data.contacts.length
                          const photos = collectPhotos(next, batch.map(c=>({id:c.tgId,avatar:c.avatar})))
                          if (photos.changed) next.avatars = photos.avatars
                          const web = batch.some(c => c.source === 'Telegram Web')
                          void task(
                            () => save(next),
                            () => {
                              if (web) list()
                              else close()
                              notify(
                                [
                                  added && 'Добавлено контактов ' + added,
                                  linked && 'Обновлено карточек ' + linked,
                                  photos.changed && 'Фото ' + photos.changed,
                                  photos.skipped && 'Лимит фото. Пропущено ' + photos.skipped,
                                  refreshed && !photos.changed && !linked && 'Карточки обновлены',
                                ]
                                  .filter(Boolean)
                                  .join('   '),
                              )
                            },
                          )
                        }}
                      >
                        Сохранить
                      </Button>
                    </div>
                  )}
                  {page === 'updates' && <Updates app={updates} task={task} busy={busy} close={close} />}
                  {page === 'settings' &&
                    (demo ? (
                      <div className="stack">
                        <p>Изменения в примере не сохраняются.</p>
                        <Button
                          variant="primary"
                          className="primary"
                          onPress={() => {
                            if (native) toggleDemo(false)
                            else toggleDemo(true)
                          }}
                        >
                          {native ? 'Вернуться к картотеке' : 'Сбросить пример'}
                        </Button>
                      </div>
                    ) : (
                      <div className="options">
                        <div className="settings-group">
                          <Option
                            icon={<FileUp />}
                            title="Перенести картотеку"
                            sub="Зашифрованный файл"
                            click={() => open('export')}
                          />
                          <Option
                            icon={<FileDown />}
                            title="Импортировать файл"
                            click={() => { pauseAnalysis(); open('import') }}
                          />
                        </div>
                        <div className="settings-group">
                          <Option
                            icon={<Plug />}
                            title="Личный MCP"
                            sub={db.mcp ? 'Включён' : 'Codex и Claude'}
                            click={() => open('mcp')}
                          />
                          <Option
                            icon={<LockKeyhole />}
                            title="Пароль приложения"
                            sub={hasPass ? 'Включён' : 'Не задан'}
                            click={() => open('password')}
                          />
                          {ready && (
                            <Option icon={<Unplug />} title="Отключить Telegram" click={() => open('logout')} />
                          )}
                        </div>
                        <div className="settings-group">
                          {updates.version && (
                            <Option
                              icon={<ArrowDownCircle />}
                              title="Обновления"
                              sub={updates.next ? 'Доступна ' + updates.next : 'Contact ' + updates.version}
                              click={() => { fromSettings.current = true; open('updates') }}
                            />
                          )}
                          <Option icon={<Eye />} title="Посмотреть пример" click={() => toggleDemo(true)} />
                        </div>
                      </div>
                    ))}
                  {page === 'password' && (
                    <PasswordForm
                      enabled={hasPass}
                      submit={async (old, next) => {
                        await invoke('store_password', { old, new: next })
                        protect(!!next)
                        close()
                        notify(next ? 'Пароль сохранён' : 'Пароль отключён')
                      }}
                    />
                  )}
                  {page === 'logout' && (
                    <div className="stack">
                      <p>Сеанс на этом компьютере завершится. Сохранённые контакты останутся в картотеке.</p>
                      <Button
                        variant="primary"
                        className="primary red"
                        isDisabled={busy}
                        onPress={() =>
                          void task(
                            async () => {
                              await tg('logout')
                              go('contacts')
                              online(false)
                            },
                            () => {
                              jump('contacts')
                              notify('Telegram отключён')
                            },
                          )
                        }
                      >
                        Отключить
                      </Button>
                      <Button variant="ghost" className="link" onPress={close}>
                        Отмена
                      </Button>
                    </div>
                  )}
                  {(page === 'import' || page === 'export') && (
                    <TransferDialog mode={page} data={db} save={save} close={list} notify={notify} />
                  )}
                  {page === 'mcp' && (
                    <div className="stack">
                      <CheckField
                        isSelected={!!db.mcp}
                        isDisabled={busy}
                        onChange={(selected) => {
                          const mcp = selected
                          void task(() => save({ ...db, mcp }))
                        }}
                      >
                        Принимать запросы MCP
                      </CheckField>
                      <p className="muted">Каждый запрос требует подтверждения в Contact.</p>
                      <div className="note mcp-config">
                        <b>Подключение к Codex или Claude</b>
                        <small>Команда</small>
                        <code>{props.executable}</code>
                        <small>Аргумент</small>
                        <code>--mcp</code>
                        <Button variant="ghost" className="link" onPress={() =>
                          void navigator.clipboard.writeText(props.executable)
                            .then(() => notify('Путь скопирован'))
                            .catch(() => fail('Скопируйте путь из поля выше.'))}>
                          <Copy size={14} /> Скопировать путь
                        </Button>
                      </div>
                      <Option
                        icon={<FolderOpen />}
                        title="Папка JSON"
                        sub={db.exportDir || 'Выберите локальную папку'}
                        click={() => void task(folder)}
                      />
                      <p className="muted">
                        JSON без пароля. Исключите папку из синхронизации и закройте к ней доступ ассистента.
                      </p>
                      <p className="muted">Для сводки <code>analyze_contacts</code> папка не нужна.</p>
                    </div>
                  )}
                  {page === 'shareSummary' && request && (
                    <div className="stack">
                      <p>Ассистент может обработать сводку в облаке. Карточки, фото и ники останутся на компьютере.</p>
                      <div className="note share-report">
                        <p>Контактов <b>{counts.total.toLocaleString('ru-RU')}</b></p>
                        <p>Без компании <b>{counts.unknown.toLocaleString('ru-RU')}</b></p>
                        <p>Проверить <b>{counts.review.toLocaleString('ru-RU')}</b></p>
                        {(['companies','groups','roles'] as const).map((field,i) => !!counts[field].length &&
                          <p key={field}><b>{['Компании','Чаты','Должности'][i]}</b><br/>
                          {counts[field].map(x => x.name + ' (' + x.count + ')').join(', ')}</p>)}
                      </div>
                      <Button variant="primary" className="primary" isDisabled={busy} onPress={() =>
                        void task(() => invoke('approve_analysis',{id:request.id,report:counts}),
                          () => {ask(undefined); open(undefined); notify('Сводка передана')})}>Передать сводку</Button>
                      <Button variant="ghost" className="link" onPress={close}>Отмена</Button>
                    </div>
                  )}
                  {(page === 'approve' || page === 'json') && (
                    <div className="stack">
                      <p>
                        <b>{filterText(request?.filters || filters)}</b>
                      </p>
                      <div className="note">
                        Выгрузить {allowed.length}
                        {exportsFor.length > allowed.length && (
                          <small>Без разрешения на экспорт {exportsFor.length - allowed.length}</small>
                        )}
                      </div>
                      <Option
                        icon={<FolderOpen />}
                        title="Папка JSON"
                        sub={db.exportDir || 'Выберите папку на этом устройстве'}
                        click={() => void task(folder)}
                      />
                      <p className="muted">
                        Файл содержит полные карточки без шифрования.
                        {request ? ' Ассистент получит только статус.' : ''}
                      </p>
                      <Button
                        variant="primary"
                        className="primary"
                        isDisabled={busy || !db.exportDir}
                        onPress={() =>
                          void task(next, () => {
                            open(undefined)
                            prepare([])
                          })
                        }
                      >
                        <Check size={17} />
                        Сохранить JSON
                      </Button>
                      <Button variant="ghost" className="link" onPress={close}>
                        Отмена
                      </Button>
                    </div>
                  )}
                </Pane>
              )}
              {msg && <p className="error pane-error" role="alert">{msg}</p>}
              {note && <div role="status" className="toast">{note}</div>}
            </div>
          </Resizable.Panel>
        </Resizable>
      </main>
    </CompanyLogos.Provider>
    </LocalPhotos.Provider>
    </Preferences.Provider>
  )
}
