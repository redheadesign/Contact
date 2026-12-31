import type { Data, Contact } from './model'
import { keyFor } from './model'
import { indexContacts } from './insights'
import { needsReview } from './evidence'
import { recommend } from './matching'

export const labels = {
  checked: 'В картотеке', review: 'Нужно проверить', archived: 'В архиве',
  direct: 'По твоей цели', related: 'Могут помочь', pending: 'Ждут ответа',
  changed: 'Изменились', all: 'Весь разбор', empty: 'Без данных для Codex',
}
export type Scope = keyof typeof labels
export function summarizeRun(data: Data) {
  if (!data.analysis) return
  const byId = new Map(data.contacts.map(c => [c.id, c]))
  const groups: Record<Scope, Contact[]> = {
    checked: [], review: [], archived: [], direct: [], related: [], pending: [], changed: [], all: [], empty: [],
  }
  const counts = { codex: 0, local: 0, empty: 0, reused: 0, missing: 0 }
  for (const item of data.analysis.items) {
    const c = byId.get(item.id)
    if (!c) { counts.missing++; continue }
    const archived = data.reviews?.[keyFor(c)]?.archived
    if (item.state === 'waiting') groups.pending.push(c)
    else if (item.state === 'changed') groups.changed.push(c)
    else {
      counts[item.state]++
      if (item.reused) counts.reused++
      if (archived) groups.archived.push(c)
      else {
        if (item.state === 'empty') groups.empty.push(c)
        groups[needsReview(c) ? 'review' : 'checked'].push(c)
        groups.all.push(c)
      }
    }
  }
  const index = indexContacts(groups.all)
  if (data.goal) {
    for (const hit of recommend(groups.all, index, data.goal.intent))
      if (hit.tier !== 'review') groups[hit.tier].push(hit.contact)
  }
  return { groups, index, counts, run: data.analysis }
}
export type Summary = NonNullable<ReturnType<typeof summarizeRun>>
