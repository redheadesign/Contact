export type Contact = {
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
}
export interface Data {
  contacts: Contact[]
  deleted: Record<string, string>
  reviews?: Record<string, Review>
  companyLogos?: Record<string, string>
  // Kept only in this device's encrypted vault. Never part of a portable card.
  avatars?: Record<string, string>
  desktopPosts?: Record<string, string>
  exportDir?: string
  mcp?: boolean
}
export type ArchiveReason = 'manual' | 'personal' | 'empty' | 'deleted'
export type Review = {
  analyzedAt?: string
  archived?: ArchiveReason
  archivedAt?: string
  keep?: boolean
}
export type Filters = {
  insight?: 'review' | 'unknown' | 'missing'
  query?: string
  role?: string
  company?: string
  conference?: string
  hasChannel?: boolean
  minCompleteness?: number
}
export type Profile = {
  id: string
  name: string
  username: string
  bio?: string
  channel?: string
  channelTitle?: string
  snippet?: string
  messageId?: string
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
export const profileMissing = (c: Contact) => c.channelSource === 'Не проверен' ||
  (c.source === 'Telegram Web' && !c.bio.trim() && !c.channel.trim() && !c.channelSource)
export const clock = () => new Date().toISOString()
export const fields = {
  name: 'Имя',
  role: 'Должность',
  company: 'Компания',
  bio: 'Описание',
  channel: 'Личный канал',
} as const
export const completeness = (c: Contact) =>
  Object.keys(fields).filter((k) => String(c[k as keyof typeof fields]).trim()).length
export const normalize = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim().replace(/\s+/g, ' ')
const userRx = /^@?[A-Za-z][A-Za-z0-9_]{2,31}$/
export const handle = (s?: string) =>
  s && userRx.test(s.trim()) ? '@' + s.trim().replace(/^@/, '') : ''
export const uniq = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))]
export function matches(c: Contact, f: Filters) {
  if (f.role && normalize(c.role) !== normalize(f.role)) return false
  if (f.company && normalize(c.company) !== normalize(f.company)) return false
  if (f.conference && !c.conferences.some((v) => normalize(v) === normalize(f.conference!))) return false
  if (
    f.hasChannel != null &&
    ((!c.channel && c.channelSource === 'Не проверен') || Boolean(c.channel) !== f.hasChannel)
  )
    return false
  if (completeness(c) < (f.minCompleteness || 0)) return false
  if (!f.query?.trim()) return true
  const blob = normalize(
    [c.name, c.telegram, c.role, c.company, c.bio, c.channel, ...c.conferences].join(' '),
  )
  return normalize(f.query)
    .split(' ')
    .every((s) => blob.includes(s))
}
export function identify(text: string, fromMessage = false) {
  const prefix = fromMessage
    ? /^(?:привет[!. ,]+)?(?:я(?: работаю)?|i am|i'm)\s*[—,:-]?\s+/i
    : /^(?:(?:я(?: работаю)?|i am|i'm)\s*[—,:-]?\s+)?/i
  for (const phrase of text.split(/[\n;|!?]+|[.]\s+/)) {
    const line = phrase.trim()
    if (!prefix.test(line)) continue
    const parts = line
      .replace(prefix, '')
      .match(
        /^(CTO|CEO|CFO|CMO|COO|CPO|CIO|CISO|CDO|HRD?|PR|co-?founder|founder|head of (?:product|design|growth|marketing|sales|engineering)|(?:senior |lead |junior )?(?:(?:product|project|engineering|growth|marketing|sales|ux|ui|ui\/ux|frontend|backend|fullstack|software|data|devops|web|ios|android) )?(?:designer|manager|developer|engineer|scientist|analyst|lead)|tech lead|технический директор|генеральный директор|директор по маркетингу|основатель|сооснователь|продуктовый дизайнер|дизайнер|разработчик|инженер|аналитик|менеджер продукта|руководитель продукта|предприниматель|продакт|рекрутер)(?:\s+(?:в компании|в|at|из|@|—|·)\s+([^,;•\n!?]{1,90}))?$/i,
      )
    if (parts) return { role: parts[1], company: (parts[2] || '').trim().replace(/[.]$/, '') }
  }
  return { role: '', company: '' }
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
  const bio = p.bio?.trim() || ''
  const found = identify(bio),
    intro = identify(p.forwarded ? '' : p.snippet || '', true)
  const role = found.role ? found : intro
  const channel = findChannel(bio, p.channel, p.channelTitle)
  if (!channel.channel && (p.bio === undefined || ('channelState' in p && p.channelState === 'unknown')))
    channel.channelSource = 'Не проверен'
  const next = {
    ...c,
    tgId: p.id,
    name: p.name || c.name,
    telegram: handle(p.username),
    bio,
    ...role,
    ...channel,
    source: found.role ? 'Описание' : intro.role ? 'Сообщение' : 'Профиль',
    conferences: uniq([...c.conferences, conference]),
    updatedAt: clock(),
    exportable: existing?.exportable ?? false,
  }
  if (!found.role && !intro.role && c.source === 'Сообщение') {
    next.role = c.role
    next.company = c.company
    next.source = c.source
  }
  for (const field of c.manual) {
    if (['name', 'telegram', 'role', 'company', 'bio', 'channel'].includes(field))
      Object.assign(next, { [field]: c[field as keyof Contact] })
  }
  if (c.manual.includes('channel')) next.channelSource = c.channelSource
  return next
}
export function addMany(data: Data, incoming: Contact[]) {
  const contacts = new Map(data.contacts.map((c) => [keyFor(c), c]))
  const deleted = { ...data.deleted }
  for (const { avatar: _local, ...c } of incoming) {
    const key = keyFor(c)
    const old = contacts.get(key)
    contacts.set(key, old ? {
      ...old,
      telegram: c.source === 'Telegram Web' && !old.telegram && !old.manual.includes('telegram')
        ? c.telegram : old.telegram,
      conferences: uniq([...old.conferences, ...c.conferences]),
    } : c)
    delete deleted[key]
  }
  return { ...data, contacts: Array.from(contacts.values()), deleted }
}
export function jsonRows(contacts: Contact[], filters: Filters) {
  const nullable = (s: string) => s.trim() || null
  return contacts
    .filter((c) => c.exportable && matches(c, filters))
    .map((c) => ({
      id: c.id,
      name: nullable(c.name),
      telegram: nullable(c.telegram),
      role: nullable(c.role),
      company: nullable(c.company),
      bio: nullable(c.bio),
      channel: nullable(c.channel),
      conferences: c.conferences,
      completeness: completeness(c),
      updatedAt: c.updatedAt,
    }))
}
export function examples(): Contact[] {
  return [
    [
      'Анна Соколова',
      'CEO',
      'Forma',
      'Создаю продукты для дизайнеров. Мой канал — @forma_demo',
      '@forma_demo',
      'Product Day',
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
    channelSource: channel ? (i ? 'Профиль' : 'Описание') : '',
    conferences: [conf],
    telegram: '@contact_demo_' + i,
    source: 'Пример',
    avatar: 'demo-' + i,
  }))
}
