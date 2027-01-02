import { canonicalCompany, companySearchTerms } from './companies'
import { analyzeContact, companyBadge, type Insight } from './evidence'
import { handle, hasFilters, matches, normalize, profileMissing, searchText, type Contact, type Filters } from './model'
export { canonicalCompany, analyzeContact }
export type { Confidence, Insight } from './evidence'
export type Facet = { name: string; count: number }
export type ContactIndex = {
  byId: Map<string, Insight>
  companies: Facet[]
  groups: Facet[]
  roles: Facet[]
  unknown: number
  review: number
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
    companies.count(companyBadge(row))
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

export function lookupKey(c: Contact, insight: Insight) {
  if (insight.company || c.manual.includes('company')) return ''
  const name = c.name.trim()
  return handle(c.telegram) || (/^\p{Lu}[\p{L}-]{1,31}(?: \p{Lu}[\p{L}-]{1,31}){1,2}$/u.test(name) ? name : '')
}

export function matchesIndexed(c: Contact, f: Filters, insight: Insight) {
  const { company, role, insight: mode, query, ...raw } = f
  if (mode === 'lookup' && !lookupKey(c, insight)) return false
  if (mode === 'review' && !insight.review) return false
  if (mode === 'unknown' && insight.confidence !== 'unknown') return false
  if (mode === 'missing' && !profileMissing(c)) return false
  if (company && normalize(canonicalCompany(company)) !== normalize(companyBadge(insight))) return false
  if (role && normalize(role) !== normalize(insight.role)) return false
  if (hasFilters(raw) && !matches(c, raw, { ...c, role: insight.role, company: insight.company })) return false
  if (!query?.trim()) return true
  const text = indexedText(c, insight)
  return normalize(query).split(' ').every(word => text.includes(word))
}

function indexedText(c: Contact, insight: Insight) {
  const company = companyBadge(insight)
  const text = searchText(c, insight.role, company + ' ' + (company && companySearchTerms(company)))
  return c.statusPackTitle ? text + ' ' + normalize(c.statusPackTitle) : text
}

// Scope the cache to an immutable index. Editing a contact, switching vaults
// or locking the app releases it. Don't normalize every bio on every key.
export function directorySearch(index: ContactIndex) {
  const cache = new WeakMap<Contact, string>()
  return (list: Contact[], { query, ...filters }: Filters) => {
    const filtered = hasFilters(filters)
    const words = query?.trim() ? normalize(query).split(' ') : []
    if (!filtered && !words.length) return list
    return list.filter(c => {
      const insight = index.byId.get(c.id)!
      if (filtered && !matchesIndexed(c, filters, insight)) return false
      if (!words.length) return true
      let text = cache.get(c)
      if (text === undefined) {
        text = indexedText(c, insight)
        cache.set(c, text)
      }
      return words.every(word => text.includes(word))
    })
  }
}
