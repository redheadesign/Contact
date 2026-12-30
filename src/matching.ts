import { canonicalCompany, companyBrand, companyKey, companySearchTerms } from './companies'
import type { ContactIndex, Insight } from './insights'
import { completeness, handle, normalize, type Contact } from './model'

export type Intent = {
  company: string
  role: string
  group: string
  goal: 'job' | 'people'
  terms: string[]
  advice: string
}
export type Match = {
  contact: Contact
  reason: string
  tier: 'direct' | 'related' | 'review'
}

const words = (value: string) => normalize(value.replace(/[^\p{L}\d+#]+/gu, ' '))
const contains = (text: string, part: string) => !!part && (' ' + text + ' ').includes(' ' + part + ' ')
const companyId = (name: string) => companyKey(canonicalCompany(companyKey(name)
  .replace(/^т[- ‑–]?bank$/, 't-bank')))

// These expressions operate on whole tokens, both in questions and in job titles.
const roles = [
  ['Лид дизайна', /(?:^| )(?:head of (?:product )?design|design (?:team )?(?:lead|manager|director)|lead (?:product )?designer|дизайн лид\p{L}*|(?:лид|руководител)\p{L}* (?:продуктового )?дизайн\p{L}*)(?= |$)/u],
  ['Продуктовый дизайнер', /(?:^| )(?:product design(?:ers?)?|продуктов\p{L}* дизайн\p{L}*|дизайнер\p{L}* продукт\p{L}*)(?= |$)/u],
  ['Дизайнер', /(?:^| )(?:designers?|дизайнер\p{L}*|ux ui|ui ux)(?= |$)/u],
  ['Рекрутер', /(?:^| )(?:hr(?:bp|d)?|эйчар\p{L}*|рекрутер\p{L}*|рекрутин\p{L}*|подбор\p{L}* персонала|recruit(?:ers?|ing|ment)|talent acquisition|sourcer|human resources)(?= |$)/u],
  ['Продакт-менеджер', /(?:^| )(?:product (?:managers?|owner)|менеджер\p{L}* продукт\p{L}*|продакт\p{L}*|pm)(?= |$)/u],
  ['Аналитик', /(?:^| )(?:аналитик\p{L}*|analysts?)(?= |$)/u],
  ['Разработчик', /(?:^| )(?:разработчик\p{L}*|программист\p{L}*|developers?|software engineers?)(?= |$)/u],
  ['CTO', /(?:^| )(?:cto|техническ\p{L}* директор\p{L}*)(?= |$)/u],
  ['CEO', /(?:^| )(?:ceo|генеральн\p{L}* директор\p{L}*)(?= |$)/u],
] as const
const roleOf = (text: string) => roles.find(([, pattern]) => pattern.test(text))?.[0]
const design = (role: string) => ['Лид дизайна', 'Продуктовый дизайнер', 'Дизайнер'].includes(role)

function findCompany(text: string) {
  // Longest names first so e.g. Яндекс Маркет stays distinct from Яндекс.
  const tokens = text.replace(/[?!,;«»"()]/g, ' ').trim().split(/\s+/)
  for (let size = 3; size > 0; size--) {
    for (let i = 0; i + size <= tokens.length; i++) {
      const source = tokens.slice(i, i + size).join(' ').replace(/\.$/, '')
      if (source.length > 1 && (companySearchTerms(source) || companyBrand(source).icon))
        return canonicalCompany(source)
    }
  }
  if (/(?:^| )(?:в|из|для) альф[уые](?= |$)/u.test(words(text))) return 'Альфа-Банк'
  const named = text.match(/(?:^|\s)(?:в компании|из компании|из|в|at|from)\s+[«"]?([\p{Lu}\d][\p{L}\d&+.-]*(?: [\p{Lu}][\p{L}\d&+.-]*){0,2})/u)
  return named ? named[1].replace(/\.$/, '') : ''
}

// Offline fallback. Keep context for short refinements, but never turn an empty
// or unrecognized question into a request for the entire address book.
export function localIntent(text: string, previous?: Intent): Intent {
  const question = text.trim()
  const chat = question.match(/(?:^|\s)(?:из |в |с )?(?:чат[ае]?|групп[ыае]|конференци[ия])\s+(?:[«"]([^»"]+)[»"]|([^,?!]+))/i)
  const rest = chat ? question.replace(chat[0], ' ') : question
  const username = rest.match(/(?:^|\s)(@[a-z][a-z\d_]{2,31})(?=$|[\s,!?])/i)?.[1]
  const query = words(username ? rest.replace(username, '') : rest)
  const context = /^(?:а|и|тогда|теперь|только|еще|из|в|с|покажи только|оставь)(?: |$)/.test(words(question))
    ? previous : undefined
  const group = (chat?.[1] || chat?.[2] || context?.group || '').trim()
  const company = findCompany(rest) || context?.company || ''
  const requestedRole = roleOf(query)
  const role = requestedRole || context?.role || ''
  const job = /(?:^| )(?:устро\p{L}*|устраива\p{L}*|попасть|работ[уы]|ваканси\p{L}*|реферал\p{L}*|рекомендаци\p{L}*|job|referral)(?= |$)/u.test(query)
  const strict = /(?:^| )(?:только|исключительно|оставь)(?= |$)/.test(query)
  const goal = job || (context?.goal === 'job' && !strict && !requestedRole) ? 'job' : 'people'
  const terms = username ? [username] : company || role || group ? [] : query.split(' ').filter(token =>
    token.length > 1 && !/^(?:хочу|найти|найди|покажи|пожалуйста|мне|подбери|нужны?|все[х]?|людей|из|по|контакт[а-я]*|кто|есть|только)$/.test(token))
  return { company, role, group, goal, terms, advice: '' }
}

// Telegram Web sometimes only supplies a name with a title after a separator.
// Never infer a title from a group, or revive a manually cleared field.
function title(contact: Contact, insight: Insight) {
  if (insight.role || contact.manual.includes('role')) return insight.role
  const labels = contact.name.split(/[|·,;]|\s+[—–/-]\s+/).slice(1)
  // The index already recognizes unseparated bank names. Limit this extra
  // title check to those same current-employer labels.
  const bank = contact.name.match(/\s((?:альфа|alfa|[тt])[- ‑–]?(?:банк|bank))\s+(.+)$/i)
  if (bank && companyId(bank[1]) === companyId(insight.company)) labels.push(bank[2])
  const bio = contact.bio.split(/[|·,;\n]/)[0].split(/\s+(?:в|at|@)\s+/i)[0]
  for (const label of [...labels, bio]) {
    const text = words(label)
    if (/^(?:(?:senior|junior|lead|it|product|ux|ui|продуктовый|старший) )?(?:дизайнер|designer|design lead|дизайн лид|лид дизайна|head of (?:product )?design|рекрутер|recruiter|hr|hrbp|talent acquisition(?: manager)?)$/.test(text))
      return label.trim()
  }
  return ''
}

const confidence = { manual: 4, high: 3, medium: 2, low: 1, conflict: 0, unknown: 0 }

export function recommend(contacts: readonly Contact[], index: ContactIndex, intent: Intent): Match[] {
  const company = companyId(intent.company)
  const group = normalize(intent.group)
  const exactChat = group && index.groups.some(g => normalize(g.name) === group)
  const role = words(intent.role)
  const wanted = roleOf(role)
  const usernames = intent.terms.map(normalize).filter(term => term.startsWith('@'))
  const terms = [...new Set(intent.terms.filter(t => !t.trim().startsWith('@')).map(words).filter(Boolean))]
  if (!company && !group && !role && !terms.length && !usernames.length) return []
  const job = intent.goal === 'job'
  const ranked: { match: Match; order: number; trust: number; hits: number; filled: number }[] = []
  const seen = new Set<string>()
  for (const contact of contacts) {
    const insight = index.byId.get(contact.id)
    if (!insight || seen.has(contact.id)) continue
    seen.add(contact.id)
    const weak = !!company && !insight.company && companyId(insight.suggestion) === company
    if (company && !weak && companyId(insight.company) !== company) continue
    const chat = group && contact.conferences.find(name => exactChat
      ? normalize(name) === group : contains(normalize(name), group))
    if (group && !chat) continue
    if (usernames.length && !usernames.includes(normalize(handle(contact.telegram)))) continue

    const label = title(contact, insight)
    const position = words(label)
    const kind = roleOf(position)
    const direct = !!role && ((wanted ? kind === wanted : contains(position, role)) ||
      (wanted === 'Дизайнер' && !!kind && design(kind)))
    const team = !!wanted && design(wanted) && !!kind && design(kind)
    const hiring = kind === 'Рекрутер'
    if (role && !direct && !(job && (company || team || (group && hiring)))) continue

    const search = terms.length ? words([
      contact.name, contact.telegram, label, insight.company, contact.bio, contact.channel,
    ].join(' ')) : ''
    const hits = terms.filter(term => contains(search, term)).length
    if (!company && !role && !group && hits < terms.length) continue

    // Recruiting and other internal introductions are useful for a job search,
    // but they must not inflate a strict request for people in a specific role.
    const order = weak ? 5 : !job || direct ? 0 : team ? 1 : hiring ? (role ? 2 : 0) : 3
    const tier = weak ? 'review' : order > 0 ? 'related' : 'direct'
    const employer = weak ? 'Проверить ' + insight.suggestion :
      insight.confidence === 'medium' ? 'Возможно, ' + insight.company : insight.company
    const why = weak ? insight.reason : direct ? label : order === 1 ? 'Команда дизайна' :
      job && hiring ? 'Подбор персонала' : order === 3 && company ? 'Связь с компанией' : ''
    const reason = [why, employer, chat].filter(Boolean).join(' · ') || 'Совпадение в карточке'
    ranked.push({ match: { contact, reason, tier }, order, trust: confidence[insight.confidence],
      hits, filled: completeness(contact) })
  }
  return ranked.sort((a, b) => a.order - b.order || b.trust - a.trust || b.hits - a.hits ||
    b.filled - a.filled).map(row => row.match)
}
