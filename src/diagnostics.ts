// Loaded only by the sealed diagnostic WebView in a Windows Debug build.
// A dry run executes production rules and batching, never a provider call.
import { invoke } from '@tauri-apps/api/core'
import { begin } from './batches'
import { canonicalCompany, companyKey } from './companies'
import { analyzeContact, companyBadge, hasCodexEvidence, identify, recentOriginalPost, makeBatch, roleKey, employmentCue } from './evidence'
import { keyFor, type Contact, type Data } from './model'
import { enrich, type ProfileReply } from './profileQueue'
import { readQueue, type Throughput } from './profileReaders'

type Counts = Record<string, number>
type Snapshot = { data: Data; selected: string[]; network: boolean; source: boolean }
const ms = (start: number) => Math.round(performance.now() - start)
const count = (n: unknown) => Number(Boolean(n))
const check = (v: string) => {
  const hints = identify(v)
  return Boolean(hints.company || hints.role)
}

// Flag candidates for inspection, not labelling. A name, a company
// mention, or an inaccessible/missing profile never proves a job.
export async function inspect(data: Data): Promise<Counts> {
  const t = performance.now()
  const m: Counts = {
    contacts: data.contacts.length,
    active: 0,
    archived: 0,
    deleted: 0,
    protectedArchive: 0,
    checked: 0,
    empty: 0,
    withBio: 0,
    withChannel: 0,
    linked: 0,
    withChannelBio: 0,
    posts: 0,
    authored: 0,
    eligiblePosts: 0,
    previewOnly: 0,
    company: 0,
    role: 0,
    manual: 0,
    autoCompany: 0,
    companyBadges: 0,
    companyFilters: 0,
    probableBadges: 0,
    badgesWithStatus: 0,
    badgesFromPack: 0,
    statusPacks: 0,
    statusIcons: 0,
    channelAvatars: 0,
    postThumbnails: 0,
    directWithoutBadge: 0,
    directConflicting: 0,
    directExcluded: 0,
    directUnclassified: 0,
    unclear: 0,
    reviewed: 0,
    withSignals: 0,
    prepared: 0,
    suppressed: 0,
    lostBio: 0,
    lostChannel: 0,
    ambiguous: 0,
    rejectedAuto: 0,
    archivedWithSignals: 0,
    wouldArchive: 0,
    modelCalls: data.analysis?.calls ?? 0,
    modelAnswers: data.analysis?.items.filter((row) => row.state === 'codex' && !row.reused).length ?? 0,
    ready: 0,
    pending: 0,
    deferred: 0,
    unavailable: 0,
    healthChecks: data.profileRun?.probes ?? 0,
    workers: data.profileRun?.throughput?.workers ?? 0,
    trials: data.profileRun?.throughput?.trials.length ?? 0,
  }
  for (const item of data.profileRun?.items ?? []) {
    if (item.state === 'queued') {
      m.pending++
      m.deferred += count(item.retry)
    }
    if (item.state === 'ready' || item.state === 'empty') m.ready++
    if (item.state === 'unavailable') m.unavailable++
  }
  const sourceChats = new Set<string>()
  const brands = new Set<string>()
  const active: Contact[] = []
  Object.assign(m, {
    usernames: 0,
    refs: 0,
    sourceChats: 0,
    reportedCompany: 0,
    reportedRole: 0,
    nameOnly: 0,
    bioSignals: 0,
    channelSignals: 0,
    postSignals: 0,
    readySignals: 0,
    workMentions: 0,
    workExcluded: 0,
    workUnresolved: 0,
    companyMentions: 0,
    roleMentions: 0,
    anonymousMentions: 0,
    anonymousWork: 0,
    missingProfile: 0,
    withSources: 0,
    exactPosts: 0,
    desktopChannels: 0,
    employerNameOnly: 0,
    withoutEvidence: 0,
    unconfirmedEmpty: 0,
    unknownChannel: 0,
    weakAccepted: 0,
    potentialMisses: 0,
    flaggedClaims: 0,
    unflaggedClaims: 0,
    unsupportedUnflagged: 0,
    unflaggedHistory: 0,
    unflaggedExclusion: 0,
    unflaggedContext: 0,
    unflaggedPhrase: 0,
    unflaggedDecision: 0,
    companyMatches: 0,
    companyConflicts: 0,
    companyAbstentions: 0,
    roleMatches: 0,
    roleConflicts: 0,
    roleAbstentions: 0,
    historicalOrClient: 0,
    unsupportedClaims: 0,
    directBio: 0,
    unassignedDirect: 0,
    directRole: 0,
    evidenceCards: 0,
    unresolvedBrand: 0,
    unresolvedHandle: 0,
    unresolvedContext: 0,
    unresolvedLine: 0,
  })
  // Compare local decisions with nonblank corrections on Telegram cards.
  // Never score a decision against itself, or count an empty field as "no".
  // Drop both saved outcomes and the model vote only on the in-memory copy.
  function compareWithEdits(c: Contact) {
    if (!c.tgId || c.source === 'Пример' || c.source === 'Вручную') return
    const company = c.manual.includes('company') && c.company.trim()
    const role = c.manual.includes('role') && c.role.trim()
    if (!company && !role) return
    const predicted = analyzeContact({
      ...c, proof: undefined, company: '', role: '',
      manual: c.manual.filter(k => k !== 'company' && k !== 'role'),
    })
    const key = (v: string) => companyKey(canonicalCompany(v))
    if (company) {
      if (!predicted.company) m.companyAbstentions++
      else if (key(company) === key(predicted.company)) m.companyMatches++
      else m.companyConflicts++
    }
    if (role) {
      if (!predicted.role) m.roleAbstentions++
      else if (roleKey(role) === roleKey(predicted.role)) m.roleMatches++
      else m.roleConflicts++
    }
  }
  for (const c of data.contacts) {
    const key = keyFor(c)
    const review = data.reviews?.[key]
    if (Object.hasOwn(data.deleted, key)) {
      m.deleted++
      continue
    }
    const hints = hasCodexEvidence(c)
    if (review?.archived) {
      m.archived++
      const personal = review.archived === 'manual' || review.archived === 'personal'
      m.protectedArchive += count(personal)
      m.archivedWithSignals += count(
        !personal && (hints || c.bio.trim() || c.channel.trim() || c.manual.length),
      )
      continue
    }
    active.push(c)
    compareWithEdits(c)
    const row = analyzeContact(c)
    m.active++
    for (const source of c.conferences) sourceChats.add(source)
    m.reportedCompany += count(c.company)
    m.reportedRole += count(c.role)
    m.usernames += count(c.telegram)
    m.refs += count(c.chatRefs?.length)
    m.missingProfile += count(c.profileState !== 'checked')
    m.withSources += count(c.bio.trim() || c.channelBio || c.channelTitle || c.channel)
    const batch = makeBatch([c])
    const parts = new Set(batch.people[0]?.fragments.map((f) => f.source))
    const nameOnly = parts.size === 1 && parts.has('name')
    const checked = c.profileState === 'checked'
    const direct = identify(c.bio)
    const badge = companyBadge(row)
    if (badge) brands.add(companyKey(badge))
    m.companyBadges += count(badge)
    m.probableBadges += count(row.confidence === 'medium')
    m.badgesWithStatus += count(badge && badge === c.statusBrand)
    m.badgesFromPack += count(row.badgeSource === 'pack')
    m.statusPacks += count(c.statusPackTitle)
    m.statusIcons += count(c.statusIcon)
    m.channelAvatars += count(c.channelAvatar)
    m.postThumbnails += count((c.channelPreview ?? c.channelPosts?.[0])?.thumbnail)
    if (direct.company && !badge && !c.manual.includes('company')) {
      m.directWithoutBadge++
      if (row.confidence === 'conflict') m.directConflicting++
      else if ([2,3,4].includes(c.proof?.relation ?? 0)) m.directExcluded++
      else m.directUnclassified++
    }
    m.nameOnly += count(nameOnly)
    m.employerNameOnly += count(nameOnly && batch.companies.length)
    m.weakAccepted += count(nameOnly && !c.manual.length && !!(row.company || row.role))
    m.evidenceCards += count(checked && hints && !nameOnly)
    m.withoutEvidence += count(checked && !hints)
    m.unknownChannel += count(checked && c.channelState === 'unknown')
    m.unconfirmedEmpty += count(
      checked && c.channelState === 'unknown' && !c.bio.trim() && !c.channel.trim() && !c.channelTitle,
    )
    m.directBio += count(direct.company)
    m.directRole += count(direct.role)
    m.unassignedDirect += count(direct.company && !row.company && !c.manual.includes('company'))
    // Independent, deliberately broad warning counters. Never use them
    // to assign jobs, change evidence or mark a person as reviewed.
    const excluded =
      /(?:^|[^\p{L}])(?:экс|бывш\p{L}*|ранее|работа[лв]\p{L}*|ищ[уeе]\p{L}*|клиент\p{L}*|ваканс\p{L}*|нанима\p{L}*|ex|former|hiring|job|client|looking|vacancy|contract)(?!\p{L})/iu.test(
        c.bio,
      )
    const claims =
      /(?:^|[^\p{L}])(?:работаю в|работаю на|i work (?:at|for)|(?:designer|engineer|manager|аналитик|дизайнер|разработчик)\s*(?:@| at | в ))/iu.test(
        c.bio,
      )
    m.historicalOrClient += count(excluded)
    m.potentialMisses += count(!excluded && claims && !row.company && !c.manual.includes('company'))
    if (!excluded && claims && !row.company && !c.manual.includes('company')) {
      if (row.review) m.flaggedClaims++
      else {
        m.unflaggedClaims++
        m.unsupportedUnflagged += count(!parts.has('bio'))
        const cue = employmentCue(c.bio)
        if (cue === 'past') m.unflaggedHistory++
        else if (cue === 'other') m.unflaggedExclusion++
        else if (cue === 'context') m.unflaggedContext++
        else if (cue === 'absent') m.unflaggedPhrase++
        else m.unflaggedDecision++
      }
      m.unresolvedBrand += count(batch.companies.length && parts.has('bio'))
      m.unresolvedHandle += count(/@[a-z]/i.test(c.bio))
      m.unresolvedContext += count(/[|•·,;\n]/.test(c.bio))
      m.unresolvedLine += count(c.bio.length > 64)
    }
    m.unsupportedClaims += count(!excluded && claims && !parts.has('bio'))
    m.bioSignals += count(parts.has('bio'))
    m.channelSignals += count(parts.has('channel'))
    m.postSignals += count(parts.has('post'))
    m.readySignals += count(c.profileState === 'checked' && hints)
    m.companyMentions += count(batch.companies.length)
    m.roleMentions += count(batch.roles.length)
    const work =
      /дизайн|designer|менеджер|про[дт][ау]кт|product|разработ|engineer|frontend|аналитик|analyst|работаю|работал|ваканс|тинькофф|яндекс|alfa|сбер|альф[аы]|т[-\s]?банк|t[-\s]?bank|авито|ozon|yandex|revolut|fintech/iu
    if (work.test([c.bio, c.channelBio, c.channelTitle].join(' '))) {
      m.workMentions++
      m.workExcluded += count(!hints)
      m.workUnresolved += count(!row.company && !row.role)
    }
    m.checked += count(c.profileState === 'checked')
    m.empty += count(c.profileState === 'checked' && !c.bio.trim() && !c.channel.trim() && !c.channelTitle)
    m.withBio += count(c.bio.trim())
    m.withChannel += count(c.channel)
    m.linked += count(c.channelState === 'available' && c.channelSource.startsWith('Профиль'))
    m.withChannelBio += count(c.channelBio)
    m.desktopChannels += count(
      c.channelState === 'available' && c.channelPeerId && c.channelSource.startsWith('Профиль'),
    )
    for (const post of c.channelPosts ?? []) {
      m.posts++
      m.exactPosts += count(post.target?.startsWith('post:'))
      m.authored += count(post.authored)
      if (!post.authored) {
        m.anonymousMentions += count(work.test(post.text))
        m.anonymousWork += count(check(post.text))
      }
      if (recentOriginalPost(post)) m.eligiblePosts++
      else m.previewOnly++
    }
    m.company += count(row.company)
    m.role += count(row.role)
    m.manual += count(c.manual.length)
    m.autoCompany += count(row.company && row.confidence === 'high' && !c.manual.includes('company'))
    m.unclear += count(row.review)
    m.reviewed += count(review?.analyzedAt && review.codexRevision)
    m.withSignals += count(hints)
    m.ambiguous += count(row.suggestion || row.roleSuggestion || row.confidence === 'conflict')
    m.rejectedAuto += count(!c.manual.includes('company') && c.company && !row.company)
  }
  m.sourceChats = sourceChats.size
  m.companyFilters = brands.size
  m.analysisMs = ms(t)
  if (!active.length) return m
  const p = performance.now()
  // Do not call processRun, persist the preview, or send an instruction.
  const rehearsal = await begin(
    { contacts: active, reviews: data.reviews, deleted: data.deleted },
    new Set(active.map(keyFor)),
    {
      cloud: true,
      effort: 'auto',
      profiles: { loaded: 0, channels: 0, posts: 0, unavailable: [], changed: [] },
    },
  )
  const prepared = new Set(rehearsal.analysis?.items.filter((i) => i.state === 'waiting').map((i) => i.id))
  m.prepared = prepared.size
  for (const c of active) {
    const archived = rehearsal.reviews?.[keyFor(c)]?.archived
    if (archived) m.wouldArchive++
    if (prepared.has(c.id)) continue
    if (hasCodexEvidence(c)) m.suppressed++
    m.lostBio += count(c.bio && check(c.bio))
    m.lostChannel += count(c.channelBio && check(c.channelBio) && c.channelState === 'available')
  }
  m.prepMs = ms(p)
  return m
}

const outcomes = [
  'locked',
  'no_data',
  'no_queue',
  'login',
  'offline',
  'dialog',
  'limited',
  'unsupported',
  'cancelled',
  'timeout',
  'vault',
  'session',
  'inconsistent',
]
const delay = (duration: number) => new Promise((resolve) => setTimeout(resolve, duration))
export function timingSummary(times: number[]) {
  const sorted = [...times].sort((a, b) => a - b)
  const q = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? 0
  return { p50Ms: q(0.5), p95Ms: q(0.95), maxMs: q(1) }
}

async function probe({ data, selected, source }: Snapshot, report: Counts) {
  const run = data.profileRun
  if (!run || !selected.length) throw 'no_queue'
  const ids = new Set(selected)
  const pending = run.items.filter((item) => item.state === 'queued' && ids.has(item.tgId))
  if (pending.length !== ids.size) throw 'inconsistent'
  const byId = new Map(data.contacts.map((c) => [c.id, c]))
  const picked: Contact[] = []
  const times: number[] = []
  const control = new AbortController()
  const stats: Throughput = { workers: 1, trials: [] }
  const began = performance.now()
  let phase = began
  Object.assign(report, {
    selected: ids.size,
    attempted: 0,
    received: 0,
    postponed: 0,
    missed: 0,
    peer: 0,
    panel: 0,
    changed: 0,
    mismatch: 0,
    successMs: 0,
    failureMs: 0,
    busyMs: 0,
  })
  try {
    await invoke('debug_connect')
    while (true) {
      const session = await invoke<string>('telegram_web_status')
      if (session === 'ready') break
      if (session === 'login') throw 'login'
      if (ms(began) > 30000) throw 'timeout'
      await delay(350)
    }
    report.connectMs = ms(began)
    if (source) {
      try {
        Object.assign(report, await invoke<Counts>('debug_source', { runId: run.id }))
      } catch (e) {
        if (typeof e === 'string') {
          if (e.startsWith('Telegram ограничил')) throw 'limited'
          if (e.startsWith('Telegram ждёт')) throw 'dialog'
          if (e.startsWith('Нет подключения')) throw 'offline'
          if (e.startsWith('Откройте Telegram')) throw 'login'
          if (e.startsWith('Загрузка отменена')) throw 'cancelled'
        }
        throw 'session'
      }
    }
    phase = performance.now()
    const stream = readQueue({
      runId: run.id,
      pending,
      stats,
      live: () => !control.signal.aborted,
      now: () => performance.now(),
      before: async () => {},
      change: () => {},
      capacity: () => invoke('telegram_web_capacity'),
      resize: (runId, workers) => invoke('telegram_web_pool', { runId, workers }),
      read: async (item, lane) => {
        const card = byId.get(item.id)
        if (!card || card.tgId !== item.tgId || item.updatedAt !== card.updatedAt) throw 'inconsistent'
        const at = performance.now()
        report.attempted++
        const reply = await invoke<ProfileReply>('debug_profile', {
          runId: run.id,
          id: item.tgId,
          channel: item.channel,
          lane,
        })
        const duration = ms(at)
        times.push(duration)
        report.busyMs += duration
        if (reply.status === 'ok') report.successMs += duration
        else report.failureMs += duration
        return { card, reply }
      },
    })
    for await (const { card, reply } of stream) {
      if (!card || !reply) throw 'inconsistent'
      if (reply.status === 'ok') {
        if (reply.id !== card.tgId) {
          report.mismatch++
          throw 'inconsistent'
        }
        picked.push(enrich(card, reply))
        report.received++
      } else if (reply.status === 'unavailable') {
        report.missed++
        if (reply.issue === 'peer' || reply.issue === 'panel' || reply.issue === 'changed')
          report[reply.issue]++
      } else if (reply.status === 'deferred') report.postponed++
      else throw reply.status
    }
  } finally {
    control.abort()
    report.queueMs = ms(phase)
    await invoke('telegram_web_cancel').catch(() => {})
    Object.assign(
      report,
      await inspect({ contacts: picked, deleted: {}, reviews: data.reviews }),
      timingSummary(times),
      { workers: stats.workers, trials: stats.trials.length, sampleMs: ms(began) },
    )
  }
}
export async function diagnose() {
  let outcome = 'ok',
    totals: Counts = {}
  const sample: Counts = {}
  try {
    const snapshot = await invoke<Snapshot>('debug_snapshot')
    totals = await inspect(snapshot.data)
    if (snapshot.network) await probe(snapshot, sample)
  } catch (e) {
    outcome = typeof e === 'string' && outcomes.includes(e) ? e : 'error'
  }
  await invoke('debug_finish', { outcome, totals, sample })
}
