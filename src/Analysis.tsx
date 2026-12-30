import { Button } from '@heroui/react'
import { ChevronRight, UsersRound, BriefcaseBusiness, Building2, Camera, CircleHelp, Archive, ScanSearch, Sparkles } from 'lucide-react'
import type { ReviewCounts } from './review'
import { CompanyLogo } from './CompanyLogo'
import { type ContactIndex, type Facet } from './insights'
import { type Filters } from './model'
import './analysis.css'

type FilterAction = (filter: Filters) => void
type Key = 'company' | 'role' | 'conference'
const number = (count: number) => count.toLocaleString('ru-RU')
const symbols = {
  company: Building2,
  role: BriefcaseBusiness,
  conference: UsersRound,
}
function pills(index: ContactIndex) {
  const result: { kind: Key; row: Facet }[] = []
  function add(kind: Key, items: Facet[], limit: number) {
    for (const row of items) {
      if (result.length >= limit) break
      if (row.count > 1 && row.count < index.byId.size) result.push({ kind, row })
    }
  }
  add('company', index.companies, 3)
  add('conference', index.groups, 4)
  add('role', index.roles, 4)
  if (!result.length) for (const row of index.companies.slice(0, 3)) result.push({kind:'company',row})
  return result
}
function Icon({ kind, name }: { kind: Key; name: string }) {
  const Mark = symbols[kind]
  if (kind === 'company') return <CompanyLogo company={name} decorative />
  return <Mark size={16} aria-hidden />
}
export function QuickFilters({ index, filters, choose, inspect }: {
  index: ContactIndex; filters: Filters; choose: FilterAction; inspect: () => void
}) {
  const items = pills(index)
  return (
    <div className="index-tools">
      <Button variant="ghost" className="index-pill index-summary" onPress={inspect}
        aria-label="Разбор контактов">
        <span>Разбор</span> <b>{number(index.byId.size)}</b> <ChevronRight size={14} />
      </Button>
      {items.map(({ kind, row }) => {
        const active = filters[kind] === row.name
        return (
          <Button key={kind + row.name} variant="ghost" className="index-pill" aria-pressed={active}
            aria-label={row.name + ' · ' + row.count}
            onPress={() => choose({ ...filters, [kind]: active ? undefined : row.name,
              insight: kind === 'company' ? undefined : filters.insight })}>
            <Icon kind={kind} name={row.name} />
            <span>{row.name}</span> <b>{number(row.count)}</b>
          </Button>
        )
      })}
      {!!index.review && (
        <Button variant="ghost" className="index-pill" aria-pressed={filters.insight === 'review'}
          onPress={() => choose({ ...filters, company: undefined, insight: filters.insight === 'review' ? undefined : 'review' })}>
          <CircleHelp size={15} /> Проверить <b>{number(index.review)}</b>
        </Button>
      )}
    </div>
  )
}

export function Analysis({ index, choose, photos, total, refresh, summary, archive, missing, assistant }: {
  index: ContactIndex; choose: FilterAction; photos: number; total: number; refresh?: () => void
  summary?: ReviewCounts; archive: () => void; missing: number; assistant: () => void
}) {
  function block(kind: Key, title: string, rows: Facet[]) {
    return !!rows.length && (
      <section>
        <h3>{title}</h3>
        {rows.slice(0, 5).map(({name, count}) => (
          <Button key={name} variant="ghost" className="analysis-row" onPress={() => choose({[kind]: name})}>
            <Icon kind={kind} name={name} /><span>{name}</span><b>{number(count)}</b><ChevronRight size={15} />
          </Button>
        ))}
      </section>
    )
  }
  return (
    <div className="analysis-body">
      {summary && <div className="review-info" role="status">
        <ScanSearch size={19} />
        <div>
          <b>Проверено · {number(summary.processed)}. Обновлено · {number(summary.updated)}</b>
          <small>С компанией · {number(summary.companies)}. С должностью · {number(summary.roles)}. С каналом · {number(summary.channels)}.</small>
          {!!summary.archived && <Button variant="ghost" className="link review-action" onPress={archive}>
            <Archive size={15} /> Перенесено в архив · {number(summary.archived)} <ChevronRight size={14} />
          </Button>}
        </div>
      </div>}
      <div className="analysis-numbers">
        <span><strong>{number(index.byId.size)}</strong>Контактов</span>
        <span><strong>{number(index.companies.length)}</strong>Компаний</span>
        <span><strong>{number(index.groups.length)}</strong>Чатов</span>
      </div>
      {(!!index.review || !!index.unknown || !!missing) && <section>
        {!!missing && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'missing'})}>
          <ScanSearch size={18}/><span>Профиль загружен частично</span><b>{number(missing)}</b><ChevronRight size={15}/>
        </Button>}
        {!!index.review && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'review'})}>
          <CircleHelp size={18}/><span>Проверить компанию</span><b>{number(index.review)}</b><ChevronRight size={15}/>
        </Button>}
        {!!index.unknown && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'unknown'})}>
          <Building2 size={18}/><span>Без компании</span><b>{number(index.unknown)}</b><ChevronRight size={15}/>
        </Button>}
      </section>}
      {block('company', 'Компании', index.companies)}
      {block('conference', 'Чаты', index.groups)}
      {block('role', 'Должности', index.roles)}
      {!!index.byId.size && <Button variant="primary" className="primary" onPress={assistant}>
        <Sparkles size={16}/> Спросить Codex
      </Button>}
      {refresh && <Button variant="secondary" className="secondary analysis-photos" onPress={refresh}>
        <Camera size={17} /> Обновить фото <b>{number(photos)} из {number(total)}</b>
      </Button>}
      <small>Разбор по сохранённым полям на устройстве. В архив попадают проверенные пустые профили. Если Telegram не передал описание или канал, карточка остаётся в списке.</small>
    </div>
  )
}

// Only a small reviewed summary crosses the optional MCP boundary. The
// underlying contact list stays inside the unlocked application.
export function report(index: ContactIndex) {
  const top = (rows: Facet[]) => rows
    .filter(r => r.count >= 2 && Array.from(r.name).length <= 80 &&
      !/[@\/\\]|\d{7}|[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|www\.|t\.me|https?:|github[_]pat[_]|ghp[_]/i.test(r.name))
    .slice(0, 5).map(({name, count}) => ({name, count}))
  return {
    total: index.byId.size, review: index.review, unknown: index.unknown,
    companies: top(index.companies), groups: top(index.groups), roles: top(index.roles),
  }
}
