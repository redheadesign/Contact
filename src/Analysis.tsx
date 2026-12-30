import { useState } from 'react'
import { Segment } from '#contact-list'
import { Button } from './Kit'
import { Disclosure } from '@heroui/react'
import { Check, ChevronRight, UsersRound, BriefcaseBusiness, Building2, Camera, CircleHelp, Archive, ScanSearch, Sparkles } from 'lucide-react'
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
  add('conference', index.groups, 3)
  add('role', index.roles, 3)
  if (!result.length && index.companies.length > 1)
    for (const row of index.companies.slice(0, 3)) result.push({kind:'company',row})
  return result
}
function Icon({ kind, name }: { kind: Key; name: string }) {
  const Mark = symbols[kind]
  if (kind === 'company') return <CompanyLogo company={name} decorative />
  return <Mark size={16} aria-hidden />
}
export function QuickFilters({ index, filters, choose }: {
  index: ContactIndex; filters: Filters; choose: FilterAction
}) {
  const items = pills(index)
  if (!items.length && !index.review) return null
  return (
    <div className="index-tools" role="group" aria-label="Быстрые фильтры">
      <div className="index-scroll" onWheel={event => {
        const bar = event.currentTarget
        if (!event.ctrlKey && !event.deltaX && bar.scrollWidth > bar.clientWidth)
          bar.scrollLeft += event.deltaY
      }}>
        {items.map(({ kind, row }) => {
          const active = filters[kind] === row.name
          return (
            <Button key={kind + row.name} size="sm" variant="ghost" className="index-pill"
              aria-pressed={active} aria-label={row.name + ' ' + row.count} title={row.name}
              onPress={() => choose({ ...filters, [kind]: active ? undefined : row.name,
                insight: kind === 'company' ? undefined : filters.insight })}>
              <Icon kind={kind} name={row.name} />
              <span>{row.name}</span><b>{number(row.count)}</b>
            </Button>
          )
        })}
        {!!index.review && (
          <Button size="sm" variant="ghost" className="index-pill" title="Проверить компанию"
            aria-label={'Проверить ' + index.review} aria-pressed={filters.insight === 'review'}
            onPress={() => choose({ ...filters, company: undefined, insight: filters.insight === 'review' ? undefined : 'review' })}>
            <CircleHelp size={15} /> <span>Проверить</span><b>{number(index.review)}</b>
          </Button>
        )}
      </div>

    </div>
  )
}

function Breakdown({ index, choose }: { index: ContactIndex; choose: FilterAction }) {
  const [kind, setKind] = useState<Key>('company')
  const [limit, setLimit] = useState(5)
  const tabs: { id: Key; title: string; rows: Facet[] }[] = [
    { id: 'company', title: 'Компании', rows: index.companies },
    { id: 'role', title: 'Должности', rows: index.roles },
    { id: 'conference', title: 'Чаты', rows: index.groups },
  ]
  const visible = tabs.filter(t => t.rows.length)
  const active = visible.find(t => t.id === kind) || visible[0]
  if (!active) return null
  return (
    <section className="analysis-breakdown">
      {visible.length > 1 ? (
        <Segment className="contact-segment" aria-label="Группировать по" selectedKey={active.id}
          onSelectionChange={id => { setKind(id as Key); setLimit(5) }}>
          {visible.map(t => <Segment.Item id={t.id} key={t.id}>{t.title}</Segment.Item>)}
        </Segment>
      ) : <h3>{active.title}</h3>}
      {active.rows.slice(0, limit).map(({ name, count }) => (
        <Button key={name} variant="ghost" className="analysis-row" title={name}
          onPress={() => choose({ [active.id]: name })}>
          <Icon kind={active.id} name={name} />
          <span>{name}</span><b>{number(count)}</b><ChevronRight size={15} />
        </Button>
      ))}
      {active.rows.length > limit && (
        <Button variant="ghost" className="link" onPress={() => setLimit(limit + 20)}>
          Показать ещё
        </Button>
      )}
    </section>
  )
}

export function Analysis({ index, choose, photos, total, refresh, summary, archive, missing, assistant, run }: {
  index: ContactIndex; choose: FilterAction; photos: number; total: number; refresh?: () => void
  summary?: ReviewCounts; archive: () => void; missing: number; assistant: () => void; run?: () => void
}) {
  return (
    <div className="analysis-body">
      <dl className="analysis-numbers">
        <div><dt>Контактов</dt><dd>{number(index.byId.size)}</dd></div>
        <div><dt>Компаний</dt><dd>{number(index.companies.length)}</dd></div>
        <div><dt>Чатов</dt><dd>{number(index.groups.length)}</dd></div>
      </dl>
      {run && !!index.byId.size && <div className="analysis-run">
        <Button variant={summary ? 'secondary' : 'primary'} className={summary ? 'secondary' : 'primary'} onPress={run}>
          <ScanSearch size={17} /> Проанализировать всё
        </Button>
        {!summary && <small>Разбор на устройстве. Пустые профили уйдут в архив только после полной проверки.</small>}
      </div>}
      {summary && <section className="analysis-summary">
        <Disclosure>
          <Disclosure.Heading>
            <Disclosure.Trigger>
              <Check size={17} />
              <span role="status">Проверено {number(summary.processed)}</span>
              <span>Обновлено {number(summary.updated)}</span>
              <Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body>
              <dl className="analysis-details">
                <div><dt>С компанией</dt><dd>{number(summary.companies)}</dd></div>
                <div><dt>С должностью</dt><dd>{number(summary.roles)}</dd></div>
                <div><dt>С каналом</dt><dd>{number(summary.channels)}</dd></div>
              </dl>
              <small>Contact проверяет сохранённые данные на устройстве. В архив попадают только пустые профили, которые Telegram передал целиком.</small>
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
        {!!summary.archived && <Button variant="ghost" className="analysis-row" onPress={archive}>
          <Archive size={16} /><span>Перенесено в архив</span><b>{number(summary.archived)}</b><ChevronRight size={15} />
        </Button>}
      </section>}
      <Breakdown index={index} choose={choose} />
      {(!!index.review || !!index.unknown || !!missing || refresh) && <section className="analysis-checks">
        {!!index.review && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'review'})}>
          <CircleHelp size={18}/><span>Проверить компанию</span><b>{number(index.review)}</b><ChevronRight size={15}/>
        </Button>}
        {!!index.unknown && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'unknown'})}>
          <Building2 size={18}/><span>Без компании</span><b>{number(index.unknown)}</b><ChevronRight size={15}/>
        </Button>}
        {!!missing && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'missing'})}>
          <ScanSearch size={18}/><span>Неполные профили</span><b>{number(missing)}</b><ChevronRight size={15}/>
        </Button>}
        {refresh && <Button variant="ghost" className="analysis-row analysis-photos" onPress={refresh}>
          <Camera size={18} /><span>Обновить фото</span><b>{number(photos)} из {number(total)}</b><ChevronRight size={15}/>
        </Button>}
      </section>}
      {!!index.byId.size && <Button variant="secondary" className="secondary analysis-ask" onPress={assistant}>
        <Sparkles size={16}/> Спросить Codex
      </Button>}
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
