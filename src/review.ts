import { analyzeContact, type Insight } from './insights'
import { clock, findChannel, keyFor, profileMissing, type Contact, type Data, type ArchiveReason, type Review } from './model'

export const archiveLabels: Record<ArchiveReason, string> = {
  personal: 'Личное',
  manual: 'Скрыт вручную',
  empty: 'Пустой профиль',
  deleted: 'Аккаунт удалён в Telegram',
}

export function collections(data: Data) {
  const active: Contact[] = [], archived: Contact[] = []
  for (const c of data.contacts) {
    if (data.reviews?.[keyFor(c)]?.archived) archived.push(c)
    else active.push(c)
  }
  return { active, archived }
}

export function moveCard(data: Data, card: Contact, reason?: ArchiveReason): Data {
  const id = keyFor(card)
  const { analyzedAt, codexRevision } = data.reviews?.[id] ?? {}
  // A restored record is explicitly kept, even if a future batch finds it empty again.
  const mark = reason ? { analyzedAt, codexRevision, archived: reason, archivedAt: clock() }
    : { analyzedAt, codexRevision, keep: true }
  return { ...data, reviews: { ...data.reviews, [id]: mark } }
}

export function pruneReviews(data: Data) {
  if (!data.reviews) return data
  const valid = new Set(data.contacts.map(keyFor))
  const reviews = Object.fromEntries(Object.entries(data.reviews).filter(([id]) => valid.has(id)))
  return { ...data, reviews }
}

export function status(c: Contact, insight: Insight, review?: Review) {
  if (!review?.analyzedAt || !review.codexRevision) return 'Не проверен'
  if (insight.review) return 'Нужно проверить'
  if (insight.company || insight.role || c.channel.trim()) return 'Разобран'
  if (profileMissing(c)) return 'Неполный профиль'
  return 'Мало данных'
}

function automatic(c: Contact, row: Insight): ArchiveReason | undefined {
  if (!c.tgId || c.manual.length || row.review || row.company || row.role ||
      [c.company, c.role, c.bio, c.channel].some(s => s.trim())) return
  // Only a completed profile response proves absence. A member-list row, a
  // hidden channel or an unavailable profile is not a negative result.
  if (c.profileState !== 'checked' || c.channelState !== 'none' || profileMissing(c) ||
      c.intro || c.channelTitle || c.channelBio || c.channelPosts?.length) return
  if (!c.telegram && /^(?:deleted account|удал[её]нный аккаунт)$/i.test(c.name.trim())) return 'deleted'
  return 'empty'
}

export function analyzeAll(data: Data) {
  const reviews = { ...data.reviews }
  const time = clock()
  const counts = { processed: 0, missing: 0, roles: 0, companies: 0, channels: 0, archived: 0, updated: 0 }
  const contacts = data.contacts.map(c => {
    const id = keyFor(c)
    if (reviews[id]?.archived) return c
    counts.processed++
    const row = analyzeContact(c)
    const next = { ...c }
    // Replace both old parser output and expired evidence, including stale non-empty fields.
    if (!c.manual.includes('company')) next.company = row.company
    if (!c.manual.includes('role')) next.role = row.role
    if (!c.channel && !c.manual.includes('channel')) {
      const match = findChannel(c.bio)
      if (match.channel) Object.assign(next, match)
    }
    const archive = !reviews[id]?.keep && automatic(c, row)
    // Local hints are useful, but only a validated model response is a Codex review.
    reviews[id] = { ...reviews[id],
      ...(archive ? { archived: archive, archivedAt: time } : {}) }
    if (archive) counts.archived++
    else {
      if (row.company) counts.companies++
      if (next.role) counts.roles++
      if (next.channel) counts.channels++
      if (profileMissing(next)) counts.missing++
    }
    if (next.role === c.role && next.company === c.company && next.channel === c.channel) return c
    counts.updated++
    next.updatedAt = time
    return next
  })
  return { next: { ...data, contacts, reviews }, counts }
}

export type ReviewCounts = ReturnType<typeof analyzeAll>['counts']
