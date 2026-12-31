import { createContext, useContext, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { labels, type Scope, type Summary } from './summary'
import type { Effort } from './batchTypes'
import { batchSize, remaining } from './batches'
import { FilterSelect } from './FilterSelect'
import { Segment } from '#contact-list'
import { Button, CheckField } from './Kit'
import { Disclosure, TextArea } from '@heroui/react'
import { Pause, Play, Clock, ListRestart, ChevronRight, UsersRound, BriefcaseBusiness, Building2, Camera, CircleHelp, Archive, ScanSearch, Sparkles } from 'lucide-react'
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
          <Button size="sm" variant="ghost" className="index-pill" title="Нужно проверить"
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

export type Tuning = {
  effort: Effort; changeEffort: (effort: Effort) => void
  instruction: string; setInstruction: (text: string) => void
}
export const Preferences = createContext<Tuning | null>(null)
export function EffortSelect() {
  const prefs = useContext(Preferences)
  if (!prefs) return null
  return <FilterSelect label="Рассуждения" value={prefs.effort}
    options={[['auto','Авто'],['low','Низкие'],['medium','Средние'],['high','Высокие'],['xhigh','Максимальные']]}
    onChange={value => prefs.changeEffort(value as Effort)} />
}

export function AnalysisConsent({ cloud, change, resume }: {
  cloud: boolean; change: (value: boolean) => void; resume?: boolean
}) {
  const prefs = useContext(Preferences)
  return <div className="cloud-option">
    <CheckField isSelected={cloud} onChange={change}>
      Разрешаю разбор в Codex через OpenAI
    </CheckField>
    <small>Только для разрешённых материалов с согласием авторов. В запрос попадут фрагменты текста и даты.{' '}
      <Button variant="ghost" className="link" onPress={() => void invoke('link',{target:'terms'}).catch(() => {})}>
        Правила Telegram
      </Button>
    </small>
    {cloud && prefs && !resume && <Disclosure>
      <Disclosure.Heading><Disclosure.Trigger>Настроить разбор<Disclosure.Indicator /></Disclosure.Trigger></Disclosure.Heading>
      <Disclosure.Content><Disclosure.Body>
        <EffortSelect />
        <TextArea rows={2} maxLength={400} value={prefs.instruction} aria-label="Инструкция для Codex"
          placeholder="Что учесть? Например, различать продуктовый и графический дизайн"
          onChange={event => prefs.setInstruction(event.target.value)} />
        <small>Инструкция тоже попадёт в OpenAI. Не указывай личные данные.</small>
      </Disclosure.Body></Disclosure.Content>
    </Disclosure>}
  </div>
}

function Results({ summary, choose, scope, select }: {
  summary: Summary; choose: FilterAction; scope?: Scope; select: (value: Scope) => void
}) {
  const {groups, counts, run, index} = summary
  const rows = [
    ['checked', UsersRound], ['review', CircleHelp], ['archived', Archive],
    ['pending',Clock], ['changed',ListRestart], ['direct',Sparkles], ['related', Sparkles],
  ] as const
  const complete = counts.codex + counts.local + counts.empty
  return <>
    <section className="analysis-summary">
      <Disclosure>
        <Disclosure.Heading>
          <Disclosure.Trigger>
            <span role="status">Проверено {number(complete)} из {number(run.items.length)}</span>
            <span>{counts.codex || run.calls ? 'Codex ' + number(counts.codex) : 'На устройстве'}</span>
            <Disclosure.Indicator />
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body>
            <dl className="analysis-details">
              {([
                ['Разобрано Codex', counts.codex], ['Из них повторно использовано', counts.reused],
                ['Только на устройстве', counts.local], ['Нет данных для Codex', counts.empty],
                ['Ожидают ответа',groups.pending.length],['Изменились',groups.changed.length],['Удалены',counts.missing],
                ['Партий до 500 человек',Math.ceil(run.items.length/batchSize)],['Вызовов Codex',run.calls],
              ] as const).map(([name,value]) => <div key={name}><dt>{name}</dt><dd>{number(value)}</dd></div>)}
              {!!run.tokens && <div><dt>Токенов по отчётам Codex</dt><dd>{number(run.tokens)}</dd></div>}
            </dl>
            {!!groups.empty.length && <Button variant="ghost" className="link" onPress={() => select('empty')}>
              Без данных для Codex {number(groups.empty.length)}
            </Button>}
            {run.instruction && <small>{run.instruction}</small>}
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
      {!!remaining(run) && <div className="run-track" aria-hidden><div style={{width: (100 * complete / run.items.length) + '%'}} /></div>}
    </section>
    {!counts.local && !counts.codex && !remaining(run) && !!counts.empty && <small>
      В карточках нет сведений о работе. Проверьте доступные описания профилей или добавьте данные вручную.
    </small>}
    <section className="run-groups">
      {rows.map(([key, Mark]) => !groups[key].length && !['checked','review','archived'].includes(key) ? null :
        <Button key={key} variant="ghost" className="analysis-row" aria-pressed={scope === key}
          isDisabled={!groups[key].length} onPress={() => select(key)}>
          <Mark size={17} /><span>{labels[key]}</span><b>{number(groups[key].length)}</b>
        </Button>)}
    </section>
    {(['company','role'] as const).map(field => {
      const facets = field === 'company' ? index.companies : index.roles
      if (!facets.length) return null
      return <section className="run-chips" key={field}>
        <h3>{field === 'company' ? 'Компании' : 'Профессии'}</h3>
        <div className="index-tools">
          {facets.slice(0,5).map(row => <Button variant="ghost" key={row.name} className="index-pill"
            onPress={() => choose({ [field]: row.name })}>
            {field === 'company' && <CompanyLogo company={row.name} decorative />}
            <span>{row.name}</span><b>{number(row.count)}</b>
          </Button>)}
        </div>
      </section>
    })}
  </>
}

export function Analysis({ index, choose, photos, total, refresh, summary, missing, assistant, run,
  scope, select, running, resume, pause, cancel, problem }: {
  index: ContactIndex; choose: FilterAction; photos: number; total: number; refresh?: () => void
  summary?: Summary; missing: number; assistant: () => void; run?: (cloud: boolean) => void
  scope?: Scope; select: (key: Scope) => void; running: boolean; resume: () => void
  pause: () => void; cancel: () => void; problem: string
}) {
  const [cloud, grant] = useState(false)
  const pending = remaining(summary?.run)
  const next = summary?.run.items.findIndex(item => item.state === 'waiting') ?? -1
  const actions = <div className="analysis-run">
    <AnalysisConsent cloud={cloud} change={grant} resume={!!pending} />
    {pending ? <>
      <Button variant="primary" className="primary" isDisabled={!cloud} onPress={() => { grant(false); resume() }}>
        <Play size={16}/> Продолжить
      </Button>
      <Button variant="ghost" className="link" onPress={() => { grant(false); cancel() }}>Завершить без Codex</Button>
    </> : run && <Button variant="primary" className="primary" onPress={() => { run(cloud); grant(false) }}>
      <ScanSearch size={17} /> Разобрать все
    </Button>}
    {!cloud && !pending && <small>Без разрешения проверим только на устройстве.</small>}
  </div>
  return (
    <div className="analysis-body">
      {summary ? <>
        <div className="run-context">{summary.run.title}</div>
        {summary.run.notices.map((text,i) => <small key={i}>{text}</small>)}
        {!!pending && <div className="run-progress">
          <span>{running ? 'Codex' : 'На паузе'}, партия {Math.floor(next / batchSize) + 1} из {Math.ceil(summary.run.items.length / batchSize)}</span>
          {running && <Button size="sm" variant="secondary" onPress={pause}><Pause size={14}/> Пауза</Button>}
        </div>}
        {problem && <p className="error" role="alert">{problem}</p>}
        {!!pending && !running && actions}
        <Results summary={summary} select={select} scope={scope} choose={choose} />
      </> : <>
        <dl className="analysis-numbers">
          <div><dt>Контактов</dt><dd>{number(index.byId.size)}</dd></div>
          <div><dt>Компаний</dt><dd>{number(index.companies.length)}</dd></div>
          <div><dt>Чатов</dt><dd>{number(index.groups.length)}</dd></div>
        </dl>
        {run && actions}
        <Breakdown index={index} choose={choose} />
        {!!index.review && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'review'})}>
          <CircleHelp size={18}/><span>Нужно проверить</span><b>{number(index.review)}</b><ChevronRight size={15}/>
        </Button>}
        {!!index.unknown && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'unknown'})}>
          <Building2 size={18}/><span>Без компании</span><b>{number(index.unknown)}</b><ChevronRight size={15}/>
        </Button>}
        {!!missing && <Button variant="ghost" className="analysis-row" onPress={() => choose({insight:'missing'})}>
          <ScanSearch size={18}/><span>Неполные профили</span><b>{number(missing)}</b><ChevronRight size={15}/>
        </Button>}
      </>}
      {!!index.byId.size && <Button variant="secondary" className="secondary analysis-ask" onPress={assistant}>
        <Sparkles size={16}/> Спросить Codex
      </Button>}
      {summary && !pending && run && <div className="run-again">{actions}</div>}
      {refresh && <Button variant="ghost" className="analysis-row analysis-photos" onPress={refresh}>
        <Camera size={18} /><span>Обновить фото</span><b>{number(photos)} из {number(total)}</b><ChevronRight size={15}/>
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
