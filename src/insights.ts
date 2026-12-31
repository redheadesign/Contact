import { canonicalCompany, companySearchTerms } from './companies'
import { analyzeContact, type Insight } from './evidence'
import { matches, normalize, profileMissing, type Contact, type Filters } from './model'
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
  const row = { ...c, role: insight.role, company: insight.company }
  if (Object.keys(raw).length && !matches(c, raw, row)) return false
  if (!query?.trim()) return true
  const terms = insight.company && companySearchTerms(insight.company)
  return matches(c, { query }, {...row, company: [insight.company, terms].join(' ') })
}