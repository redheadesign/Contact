import type { Data, Contact } from './model'
import { keyFor } from './model'
import { indexContacts } from './insights'
import { needsReview } from './evidence'
import { recommend } from './matching'
import type { Run } from './batchTypes'
import { batchSize } from './batches'
import { currentFinding } from './statusSheets'

export const labels = {
  checked: 'Разобрано в Codex', review: 'Нужно проверить', archived: 'В архиве',
  direct: 'По твоей цели', related: 'Могут помочь', pending: 'Ждут ответа Codex',
  local: 'Только на устройстве',
  unavailable: 'Профиль недоступен',
  changed: 'Изменились', all: 'Весь разбор', empty: 'Без данных для Codex',
}
export type Scope = keyof typeof labels
export function scopeLabel(scope:Scope, summary?:Summary) {
  return scope==='empty' && summary?.statusOnly ? 'Без сведений о работе' : labels[scope]
}
export function summarizeRun(data: Data) {
  if (!data.analysis) return
  const byId = new Map(data.contacts.map(c => [c.id, c]))
  const groups: Record<Scope, Contact[]> = {
    checked: [], review: [], archived: [], direct: [], related: [], pending: [], changed: [], all: [], empty: [], local: [], unavailable: [],
  }
  const counts = { codex: 0, local: 0, empty: 0, reused: 0, missing: 0, review: 0 }
  const unavailable = new Set(data.analysis.profiles?.unavailable)
  const withIcons = data.catchUp?.runId === data.analysis.id && data.catchUp.stage === 'done'
  let statusOnly = 0
  for (const item of data.analysis.items) {
    const c = byId.get(item.id)
    if (!c) { counts.missing++; continue }
    // Separate accepted profile answers from status-only checks. One
    // shared icon may cover many contacts, without reviewing their bios.
    if (withIcons && item.state !== 'codex' && currentFinding(c)) statusOnly++
    const archived = data.reviews?.[keyFor(c)]?.archived
    if (item.state === 'waiting') groups.pending.push(c)
    else if (item.state === 'changed') groups.changed.push(c)
    else {
      counts[item.state]++
      if (item.reused) counts.reused++
      if (archived) groups.archived.push(c)
      else {
        if (unavailable.has(c.id)) groups.unavailable.push(c)
        else if (item.state === 'review' || needsReview(c)) groups.review.push(c)
        else if (item.state === 'empty') groups.empty.push(c)
        else groups[item.state === 'local' ? 'local' : 'checked'].push(c)
        groups.all.push(c)
      }
    }
  }
  const index = indexContacts(groups.all)
  if (data.goal) {
    for (const hit of recommend(groups.all, index, data.goal.intent))
      if (hit.tier !== 'review') groups[hit.tier].push(hit.contact)
  }
  return { groups, index, counts, statusOnly, run: data.analysis }
}
export type Summary = NonNullable<ReturnType<typeof summarizeRun>>

// The batch position refers to the source selection, not to the number of
// requests. Only accepted new responses advance the live Codex bar.
export function codexProgress(run: Run) {
  let answered = 0, pending = 0, next = 0
  run.items.forEach((item, i) => {
    if (item.state === 'codex' && !item.reused) answered++
    if (item.state === 'waiting') {
      pending++
      if (!next) next = Math.floor(i / batchSize) + 1
    }
  })
  const total = answered + pending
  const percent = total ? Math.min(pending ? 99.9 : 100, Math.round(answered * 1000 / total) / 10) : 0
  return { answered, pending, total, next, percent, batches: Math.ceil(run.items.length / batchSize) }
}
