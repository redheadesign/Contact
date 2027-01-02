import { analyzeContact, identify, introduction, type Proof } from './evidence'
import { normalize } from './text'
export { identify, normalize }

type Metadata = {
  // Telegram can confirm membership of the address book. It does not say
  // whether the owner actually changed this particular display name.
  telegramContact?: boolean
  extendedEvidence?: true
  statusFinding?: import('./statusSheets').StatusFinding
  // Local Telegram previews. Never included in the portable or provider schema.
  statusIcon?: string
  statusBrand?: string
  statusDocId?: string
  statusPackTitle?: string
  statusGift?: true
  channelAvatar?: string
  channelPreview?: NonNullable<Metadata['channelPosts']>[number]
  channelPeerId?: string
  channelTitle?: string
  channelBio?: string
  channelPosts?: {
    text: string
    date: string
    forwarded?: boolean
    target?: string
    authored?: boolean
    thumbnail?: string
  }[]
  channelState?: 'available' | 'none' | 'unknown'
  profileState?: 'checked' | 'unavailable'
  chatRefs?: {title: string; id: string}[]
  // Artwork only. Never used as a membership record or navigation target.
  chatArt?: {title:string; id:string}[]
}

export type Contact = Metadata & {
  id: string
  tgId: string
  name: string
  telegram: string
  role: string
  company: string
  bio: string
  channel: string
  channelSource: string
  conferences: string[]
  updatedAt: string
  manual: string[]
  source: string
  exportable: boolean
  avatar?: string
  intro?: string
  introDate?: string
  proof?: Proof
}
export interface Data {
  catchUp?: import('./catchUp').CatchUp
  profileRun?: import('./profileQueue').ProfileRun
  analysis?: import('./batchTypes').Run
  analysisDraft?: { instruction: string; effort: import('./batchTypes').Effort }
  goal?: import('./batchTypes').Goal
  contacts: Contact[]
  deleted: Record<string, string>
  reviews?: Record<string, Review>
  companyLogos?: Record<string, string>
  // Kept only in this device's encrypted vault. Never part of a portable card.
  avatars?: Record<string, string>
  chatPhotos?: Record<string, string>
  desktopPosts?: Record<string, string>
  exportDir?: string
  mcp?: boolean
}
export type ArchiveReason = 'manual' | 'personal' | 'empty' | 'deleted'
export type Review = {
  analyzedAt?: string
  codexRevision?: string
  archived?: ArchiveReason
  archivedAt?: string
  keep?: boolean
}
export type Filters = {
  insight?: 'review' | 'unknown' | 'missing' | 'lookup'
  query?: string
  role?: string
  company?: string
  conference?: string
  hasChannel?: boolean
  minCompleteness?: number
}

export function hasFilters(f: Filters) {
  return !!(f.insight || f.company || f.conference || f.role ||
    f.hasChannel !== undefined || f.minCompleteness)
}
export type Profile = Metadata & {
  id: string
  name: string
  username: string
  bio?: string
  channel?: string
  snippet?: string
  messageId?: string
  messageDate?: string
  forwarded?: boolean
}
export type Group = { id: string; title: string }
export const empty = (): Contact => ({
  id: crypto.randomUUID(),
  tgId: '',
  name: '',
  telegram: '',
  role: '',
  company: '',
  bio: '',
  channel: '',
  channelSource: '',
  conferences: [],
  updatedAt: new Date().toISOString(),
  manual: [],
  source: 'Вручную',
  exportable: true,
})
export const keyFor = (c: Contact) => (c.tgId ? 'tg:' + c.tgId : c.id)
export const profileMissing = (c: Contact) => c.profileState === 'unavailable' ||
  c.channelState === 'unknown' || c.channelSource === 'Не проверен' ||
  (c.source === 'Telegram Web' && c.profileState !== 'checked' && !c.bio.trim() && !c.channel.trim() && !c.channelSource)
export const clock = () => new Date().toISOString()
export const fields = {
  name: 'Имя',
  role: 'Должность',
  company: 'Компания',
  bio: 'Описание',
  channel: 'Личный канал',
} as const
// A stale auto-filled field cannot be counted or exported as independent evidence.
export function accepted(c: Contact) {
  const {company, role} = analyzeContact(c)
  return {...c, company, role}
}
const filled = (c: Contact) => Object.keys(fields).filter(k => c[k as keyof typeof fields].trim()).length
export const completeness = (c: Contact) => filled(accepted(c))
const userRx = /^@?[A-Za-z][A-Za-z0-9_]{2,31}$/
export const handle = (s?: string) =>
  s && userRx.test(s.trim()) ? '@' + s.trim().replace(/^@/, '') : ''
export const uniq = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))]
export function searchText(c: Contact, role = c.role, company = c.company) {
  return normalize([c.name, c.telegram, role, company, c.bio, c.channel, ...c.conferences].join(' '))
}
export function matches(card: Contact, f: Filters, c = accepted(card)) {
  if (f.role && normalize(c.role) !== normalize(f.role)) return false
  if (f.company && normalize(c.company) !== normalize(f.company)) return false
  if (f.conference && !c.conferences.some((v) => normalize(v) === normalize(f.conference!))) return false
  if (
    f.hasChannel != null &&
    ((!c.channel && profileMissing(c)) || Boolean(c.channel) !== f.hasChannel)
  )
    return false
  if (f.minCompleteness && filled(c) < f.minCompleteness) return false
  if (!f.query?.trim()) return true
  const blob = searchText(c)
  return normalize(f.query)
    .split(' ')
    .every((s) => blob.includes(s))
}
export function findChannel(bio: string, linked = '', title = '') {
  const personal = bio.match(
    /(?:^|[\n|,.;!]\s*|\s[—-]\s*)(?:мой (?:личный |телеграм[- ]?|tg[- ]?)?канал|веду (?:свой )?канал|my (?:telegram )?channel)\s*(?:[:—–\-→]\s*)?(?:@|(?:https?:\/\/)?t\.me\/)([a-z][a-z0-9_]{2,31})(?=$|[\s,.;!?/])/i,
  )
  const own = handle(personal?.[1]),
    official = handle(linked) || title.trim()
  const channel = official || own
  const channelSource = official
    ? normalize(official) === normalize(own)
      ? 'Профиль и описание'
      : 'Профиль'
    : own
      ? 'Описание'
      : ''
  return { channel, channelSource }
}
export function fromProfile(p: Profile, conference: string, existing?: Contact): Contact {
  const c = existing ?? empty()
  const bio = c.manual.includes('bio') ? c.bio : p.bio?.trim() ?? c.bio
  const channel = findChannel(bio, p.channel, p.channelTitle)
  const checked = p.bio !== undefined && p.profileState !== 'unavailable'
  const channelKnown = checked && p.channelState !== 'unknown'
  if (!channel.channel && !channelKnown) channel.channelSource = 'Не проверен'
  // Preserve only the explicit self-introduction. Never copy a chat message to a card.
  const own = !p.forwarded && p.snippet ? introduction(p.snippet) : undefined
  const same = channel.channel && channel.channel === c.channel
  const keepChannel = c.manual.includes('channel') || !channelKnown && !!c.channel
  const next: Contact = {
    ...c,
    tgId: p.id,
    name: p.name || c.name,
    telegramContact: p.telegramContact ?? c.telegramContact,
    telegram: handle(p.username),
    bio,
    intro: own || (!checked ? c.intro : undefined),
    introDate: own ? p.messageDate : !checked ? c.introDate : undefined,
    ...channel,
    channelState: p.channelState,
    channelTitle: keepChannel ? c.channelTitle : p.channelTitle,
    channelAvatar: keepChannel ? c.channelAvatar : p.channelAvatar,
    channelPreview: keepChannel ? c.channelPreview : p.channelPreview,
    statusIcon: checked ? p.statusIcon : c.statusIcon,
    statusBrand: checked ? p.statusBrand : c.statusBrand,
    statusDocId: checked ? p.statusDocId : c.statusDocId,
    statusPackTitle: checked ? p.statusPackTitle : c.statusPackTitle,
    statusGift: checked ? p.statusGift : c.statusGift,
    statusFinding: !checked || p.statusDocId && p.statusDocId === c.statusDocId &&
      p.statusPackTitle === c.statusPackTitle && !p.statusGift ? c.statusFinding : undefined,
    channelPeerId: keepChannel ? c.channelPeerId : p.channelPeerId,
    channelBio: keepChannel ? c.channelBio : p.channelBio ?? (same ? c.channelBio : undefined),
    channelPosts: keepChannel ? c.channelPosts : p.channelPosts ?? (same ? c.channelPosts : undefined),
    chatRefs: mergeChatRefs(c.chatRefs, p.chatRefs),
    profileState: checked ? 'checked' : 'unavailable',
    source: 'Профиль',
    conferences: uniq([...c.conferences, conference]),
    updatedAt: clock(),
    exportable: existing?.exportable ?? false,
  }
  if (keepChannel) {
    next.channel = c.channel
    next.channelSource = c.channelSource
    if (c.manual.includes('channel')) next.channelState = c.channelState
  }
  for (const field of c.manual) {
    if (['name', 'telegram', 'role', 'company', 'bio', 'channel'].includes(field))
      Object.assign(next, { [field]: c[field as keyof Contact] })
  }
  const row = analyzeContact(next)
  if (!c.manual.includes('company')) next.company = row.company
  if (!c.manual.includes('role')) next.role = row.role
  if (next.company || next.role) next.source = next.intro && !bio ? 'Сообщение' : 'Описание'
  return next
}
function mergeChatRefs(a?: Contact['chatRefs'], b?: Contact['chatRefs']) {
  if (!b?.length) return a
  return Array.from(new Map([...(a ?? []), ...b].map(ref => [ref.id, ref])).values())
}
export function addMany(data: Data, incoming: Contact[]) {
  const contacts = new Map(data.contacts.map((c) => [keyFor(c), c]))
  const deleted = { ...data.deleted }
  for (const { avatar: _local, ...c } of incoming) {
    const key = keyFor(c)
    const old = contacts.get(key)
    if (!old) contacts.set(key, c)
    else {
      let updated = old
      if (c.source === 'Telegram Web') {
        const freshBio = c.bio && !old.manual.includes('bio') && (!old.bio || old.profileState !== 'checked')
        updated = {
          ...old,
          telegram: !old.telegram && !old.manual.includes('telegram') ? c.telegram : old.telegram,
        }
        if (freshBio && c.bio !== old.bio) {
          updated.bio = c.bio
          if (!old.manual.includes('channel') && (!old.channel || old.channelSource === 'Описание')) {
            Object.assign(updated, findChannel(c.bio))
          }
          const row = analyzeContact(updated)
          if (!old.manual.includes('company')) updated.company = row.company
          if (!old.manual.includes('role')) updated.role = row.role
          updated.updatedAt = clock()
        }
      } else if (c.profileState === 'checked') {
        updated = fromProfile({
          ...c, id: c.tgId, username: c.telegram || old.telegram, name: c.name || old.name,
          channel: c.channelSource.startsWith('Профиль') ? c.channel : undefined,
          snippet: c.intro, messageDate: c.introDate,
        }, '', old)
      }
      contacts.set(key, {
        ...updated,
        ...(c.telegramContact !== undefined && { telegramContact: c.telegramContact }),
        conferences: uniq([...old.conferences, ...c.conferences]),
        chatRefs: mergeChatRefs(old.chatRefs, c.chatRefs),
      })
    }
    delete deleted[key]
  }
  return { ...data, contacts: Array.from(contacts.values()), deleted }
}
export function jsonRows(contacts: Contact[], filters: Filters) {
  const nullable = (s: string) => s.trim() || null
  return contacts
    .filter((c) => c.exportable)
    .map(accepted)
    .filter((c) => matches(c, filters, c))
    .map((c) => ({
      id: c.id,
      name: nullable(c.name),
      telegram: nullable(c.telegram),
      role: nullable(c.role),
      company: nullable(c.company),
      bio: nullable(c.bio),
      channel: nullable(c.channel),
      conferences: c.conferences,
      completeness: filled(c),
      updatedAt: c.updatedAt,
    }))
}
export function examples(): Contact[] {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(18, 20, 0, 0)
  return [
    [
      'Анна Соколова',
      'CEO',
      'Forma',
      'Создаю продукты для дизайнеров.',
      '@pixel_sreda',
      'Design Weekend',
    ],
    ['Илья Миронов', 'CTO', 'Flow', 'Отвечаю за разработку в Flow.', '', 'HighLoad Meetup'],
    [
      'Майя Ким',
      'Product Designer',
      '',
      'Про интерфейсы и исследования.',
      '@pixel_demo',
      'Design Weekend',
    ],
    ['Алексей Орлов', '', '', '', '', 'Design Weekend'],
    ['Софья Ли', 'Head of Product', 'Orbit', 'Развиваю команду продукта.', '', 'Product Day'],
  ].map(([name, role, company, bio, channel, conf], i) => ({
    ...empty(),
    id: 'demo-' + i,
    name,
    role,
    company,
    bio,
    channel,
    channelSource: channel ? 'Профиль' : '',
    ...(!i ? {
      channelTitle: 'Пиксель в среду',
      channelPosts: [{text: 'Как мы убрали два шага из перевода по номеру телефона', date: yesterday.toISOString()}],
    } : {}),
    conferences: [conf],
    telegram: '@contact_demo_' + i,
    source: 'Пример',
    avatar: 'demo-' + i,
  }))
}
