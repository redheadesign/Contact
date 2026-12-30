import { canonicalCompany, companyBrand, companySearchTerms } from './companies'
import { identify, matches, normalize, profileMissing, type Contact, type Filters } from './model'

export { canonicalCompany }

export type Confidence = 'manual' | 'high' | 'medium' | 'low' | 'conflict' | 'unknown'
export type Insight = {
  company: string
  role: string
  confidence: Confidence
  reason: string
  suggestion: string
  review: boolean
}
export type Facet = { name: string; count: number }
export type ContactIndex = {
  byId: Map<string, Insight>
  companies: Facet[]
  groups: Facet[]
  roles: Facet[]
  unknown: number
  review: number
}

type Claim = Pick<Insight, 'company' | 'reason'> & { confidence: 'medium' | 'high' }

// A standalone company label after a separator in a display name is useful.
// Tools and platforms ("Figma", "Telegram", …) need an actual job statement.
const employers = new Set([
  'alfa', 'tbank', 'sber', 'yandex', 'ozon', 'wb', 'avito', 'mts', 'kaspersky',
  'vk', 'headhunter', 'google', 'microsoft', 'jetbrains', 'revolut', 'amazon',
])
function labelCompany(text: string) {
  const name = canonicalCompany(text)
  return employers.has(companyBrand(name).slug) && !/^(?:alfa|alpha|альфа)$/i.test(name) ? name : ''
}

const notCurrent = /(?:^|[^\p{L}])(?:ex|former(?:ly)?|previously|looking|hiring|vacancy|internships?|customer|client|бывш\p{L}*|экс|уш[её]л\p{L}*|был[аи]?|работал[аи]?|раньше|ранее|ищу|ищем|ваканси\p{L}*|нанима\p{L}*|клиент\p{L}*|не)(?!\p{L})/iu
const extraRole = /^(?:PM|PO|QA|HRBP|HR BP|UX researcher|product owner|team lead|тимлид|техлид|проджект|продуктовый аналитик|(?:frontend|backend|ios|android|web|java|python)[ -]разработчик)$/i
const asRole = (s: string) => extraRole.test(s) ? s : identify(s).role

// Accept unknown company names only after an explicit declaration. Avoid
// interpreting common locations, handles and ordinary sentence tails as firms.
function employer(raw: string) {
  if (!raw || raw.length > 90 || notCurrent.test(raw)) return ''
  const text = raw.replace(/[.]+$/, '').trim()
  const name = canonicalCompany(text)
  const brand = companyBrand(name)
  if (brand.mark || brand.icon) return name
  if (/^(?:москв[аые]|спб|санкт-петербург\p{L}*|росси[ия]|moscow|london|remote|alfa|alpha|альф[аеы]|IT|ИТ|fintech|банке|финтехе)$/iu.test(text)) return ''
  return /^[«“"]?[\p{Lu}\d][\p{L}\d&.'’+-]*(?:\s+[\p{Lu}\d][\p{L}\d&.'’+-]*){0,3}[»”"]?$/u.test(text)
    ? name : ''
}

function readClaims(text: string, bio: boolean, claims: Claim[], roles: string[]) {
  if (!text.trim()) return
  let blocked = false
  const field = text.trim().replace(/[^\S\n]+/g, ' ')
  for (const raw of field.split(/[\n;|!?•·,]+|\.\s+| [—–/-] /)) {
    const part = raw.trim()
    if (!part || part.length > 200) continue
    // "Ищем CTO | Т-Банк" and "ex CEO | Company" are not affiliations.
    if (notCurrent.test(part)) {
      blocked = true
      continue
    }
    const phrase = part
      .replace(/^(?:сейчас|теперь|now)\s+/i, '')
      .replace(/^(?:я|i am|i'm)\s*[—,:-]?\s+/i, '')
    const statement = phrase.match(/^(?:работаю (?:в (?:компании )?|на )|(?:i )?work(?:ing)? (?:at|for) |(?:компания|employer|company)\s*[:=]\s*)(.+)$/i)
    const pair = phrase.match(/^(.{1,70}?)(\s+(?:в компании|в|из|at|from)\s+|\s*@\s*)(.{1,90})$/i)
    const role = asRole(pair ? pair[1] : phrase.replace(/\s*\([^()]+\)$/, ''))
    if (role) roles.push(role)
    // "Из Казани" is a location, even when preceded by a job title.
    const origin = pair && /из|from/i.test(pair[2])
    const explicit = statement?.[1] || (role && pair?.[3])
    const company = explicit ? (origin ? labelCompany(explicit) : employer(explicit)) : ''
    if (company) {
      claims.push({
        company,
        confidence: bio ? 'high' : 'medium',
        reason: bio ? 'Место работы указано в описании.' : 'Место работы указано в имени.',
      })
      blocked = false
      continue
    }
    if (role) blocked = false
    if (blocked) continue
    // A person's entire display name, or a surname by itself, is not a label.
    const suffix = part.match(/^.+?(?:\s+@\s*|\s+\()([^()@]+?)\)?$/)?.[1]
    // Conference display names also put the employer between the given
    // name and a team/title. Only complete bank names count as labels.
    if (!bio && !/(?:партн[её]р|подрядчик|фанат|карт[аы]|проект для|contractor|partner|support|спикер|митап|встреча|конференци)/i.test(part)) {
      const banks = [...part.matchAll(/\s((?:альфа|alfa|[тt])[- ‑–]?(?:банк|bank))(?=\s|$)/gi)]
      for (const match of banks) {
        const bank = labelCompany(match[1])
        if (!bank) continue
        const tail = part.slice(match.index! + match[0].length).trim()
        const title = asRole(tail)
        if (title) roles.push(title)
        claims.push({company:bank, confidence:'medium', reason:'Название банка есть в имени. Проверьте место работы.'})
      }
      if (banks.length) continue
    }
    const label = suffix || (!bio && origin && pair[3]) || (field !== part || bio ? part : '')
    const tag = label && labelCompany(label)
    if (tag) {
      claims.push({
        company: tag, confidence: 'medium',
        reason: bio ? 'Компания упомянута в описании.' : 'Название компании есть в имени.',
      })
    }
  }
}

// Only distinctive, complete tokens. Never use a group, username substring
// or a person's name to guess that they work somewhere.
function fromUsername(telegram: string) {
  const token = telegram.match(/(?:^@?|_)(alfa_?bank|t_?bank|tinkoff|sberbank|sbertech|yandex|ozon|avito|wildberries|jetbrains)(?=_|$)/i)
  return token ? labelCompany(token[1].replace('_', ' ')) : ''
}

export function analyzeContact(c: Contact): Insight {
  const claims: Claim[] = []
  const roles: string[] = []
  readClaims(c.bio, true, claims, roles)
  readClaims(c.name, false, claims, roles)
  const role = c.role.trim() || (c.manual.includes('role') ? '' : roles[0] || '')
  const answer = (confidence: Confidence, reason: string, company = '', suggestion = ''): Insight => ({
    company, role, confidence, reason, suggestion,
    review: confidence === 'low' || confidence === 'conflict',
  })
  const saved = canonicalCompany(c.company)
  if (c.manual.includes('company')) return saved
    ? answer('manual', 'Компания указана вручную.', saved)
    : answer('unknown', 'Поле компании очищено вручную.')

  // The old bio parser may already have copied a job title and its trailing
  // text into the card. Do not count the same source twice as corroboration.
  if (saved && !notCurrent.test(saved) && c.source !== 'Описание') {
    claims.push({
      company: saved,
      confidence: c.source === 'Сообщение' ? 'medium' : 'high',
      reason: c.source === 'Сообщение' ? 'Компания указана в представлении.' : 'Компания указана в карточке.',
    })
  }
  if (claims.length > 1) {
    const distinct = new Map(claims.map(({ company }) => [normalize(company), company]))
    if (distinct.size > 1) {
      const options = [...distinct.values()].slice(0, 3).join(', ')
      return answer('conflict', 'Встречаются разные компании. Проверьте ' + options + '.')
    }
  }
  const best = claims.find((claim) => claim.confidence === 'high') || claims[0]
  if (best) return answer(best.confidence, best.reason, best.company)
  if (saved && employer(saved) && !notCurrent.test(c.bio))
    return answer('low', 'Проверьте компанию, ранее найденную в описании.', '', saved)
  const hint = fromUsername(c.telegram)
  if (hint) return answer('low', 'Сходство с ником требует проверки.', '', hint)
  // A channel is a weak lead only. Publishing about a bank is not a job claim.
  const channelHint = c.channel.startsWith('@') ? '' : labelCompany(c.channel.trim())
  if (channelHint) return answer('low', 'Компания упомянута в названии канала. Место работы не подтверждено.', '', channelHint)
  return answer('unknown', c.conferences.length
    ? 'Участие в чате не подтверждает место работы.'
    : 'В карточке нет сведений о компании.')
}

function facets() {
  const counts = new Map<string, Facet>()
  return {
    count(value: string) {
      const key = normalize(value)
      if (!key) return
      const item = counts.get(key)
      if (item) item.count++
      else counts.set(key, { name: value.trim(), count: 1 })
    },
    sorted() {
      return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'))
    },
  }
}

export function indexContacts(contacts: readonly Contact[]): ContactIndex {
  const byId = new Map<string, Insight>()
  const companies = facets(), groups = facets(), roles = facets()
  let unknown = 0, review = 0
  for (const c of contacts) {
    if (byId.has(c.id)) continue
    const row = analyzeContact(c)
    byId.set(c.id, row)
    if (row.review) review++
    if (row.confidence === 'unknown') unknown++
    companies.count(row.company)
    roles.count(row.role)
    const seen = new Set<string>()
    for (const name of c.conferences) {
      const key = normalize(name)
      if (!seen.has(key)) groups.count(name)
      seen.add(key)
    }
  }
  return { byId, companies: companies.sorted(), groups: groups.sorted(), roles: roles.sorted(), unknown, review }
}

export function matchesIndexed(c: Contact, f: Filters, insight: Insight) {
  const { company, role, insight: mode, query, ...raw } = f
  if (mode === 'review' && !insight.review) return false
  if (mode === 'unknown' && insight.confidence !== 'unknown') return false
  if (mode === 'missing' && !profileMissing(c)) return false
  if (company && normalize(canonicalCompany(company)) !== normalize(insight.company)) return false
  if (role && normalize(role) !== normalize(insight.role)) return false
  // The battery and channel flags describe only the original saved fields.
  if (Object.keys(raw).length && !matches(c, raw)) return false
  if (!query?.trim()) return true
  const terms = insight.company && companySearchTerms(insight.company)
  const row = { ...c, role: insight.role, company: [c.company, insight.company, terms].join(' ') }
  return matches(row, { query })
}
