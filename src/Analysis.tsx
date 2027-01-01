import { createContext, useContext, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { labels, type Scope, type Summary } from './summary'
import type { Effort, RunProgress } from './batchTypes'
import { batchSize, remaining } from './batches'
import { CodexOptions } from './CodexOptions'
import { FilterSelect } from './FilterSelect'
import { ProfileMeter, ProgressCard } from './RunProgress'
import { dialogMessage, type ProfileProgress, type ProfileRun } from './profileQueue'
import { Segment } from '#contact-list'
import { Button, CheckField } from './Kit'
import { Disclosure, TextArea } from '@heroui/react'
import { Play, Clock, ListRestart, ChevronRight, UsersRound, BriefcaseBusiness, Building2, Camera, CircleHelp, Archive, ScanSearch, Sparkles, Monitor, FileQuestion, CircleCheck } from 'lucide-react'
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
  model: string; changeModel: (id: string) => void
  instruction: string; setInstruction: (text: string) => void
}
export const Preferences = createContext<Tuning | null>(null)

function AnalysisOptions({prefs}: {prefs:Tuning}) {
  return <>
    <CodexOptions />
    <TextArea rows={2} maxLength={400} value={prefs.instruction} aria-label="Инструкция для Codex"
      placeholder="Что учесть? Например, различать продуктовый и графический дизайн"
      onChange={event => prefs.setInstruction(event.target.value)} />
    <small>Инструкция уточняет компанию и должность. Она не меняет состав очереди.</small>
  </>
}

function Terms() {
  return <Button variant="ghost" className="link" onPress={() => void invoke('link',{target:'terms'}).catch(() => {})}>
    Правила Telegram
  </Button>
}

export function AnalysisConsent({ cloud, change, resume }: {
  cloud: boolean; change: (value: boolean) => void; resume?: boolean
}) {
  const prefs = useContext(Preferences)
  return <div className="cloud-option">
    <CheckField isSelected={cloud} onChange={change}>
      Разрешаю разбор в Codex через OpenAI
    </CheckField>
    <small>Только с согласия авторов. В OpenAI уйдут фрагменты текста, даты и инструкция.{' '}
      <Terms />
    </small>
    {cloud && prefs && !resume && <Disclosure defaultExpanded={!!prefs.instruction}>
      <Disclosure.Heading><Disclosure.Trigger>Настроить разбор<Disclosure.Indicator /></Disclosure.Trigger></Disclosure.Heading>
      <Disclosure.Content><Disclosure.Body>
        <AnalysisOptions prefs={prefs}/>
      </Disclosure.Body></Disclosure.Content>
    </Disclosure>}
  </div>
}

type Readiness = { eligible: number; unchecked: number }
type ProfileAction = {queue?:ProfileRun; live?:ProfileProgress; start:()=>void; cancel:()=>void; count:number}
const plurals = new Intl.PluralRules('ru')
const peopleLabel = (n:number) => {
  const form = plurals.select(n)
  return form === 'one' ? 'контакт' : form === 'few' ? 'контакта' : 'контактов'
}

function Launch({size, readiness, run, profiles, repeat}: {
  size:number; readiness?:Readiness; run:(cloud:boolean)=>void; profiles?:ProfileAction; repeat:boolean
}) {
  const prefs = useContext(Preferences)
  const [mode, choose] = useState(profiles?.count ? 'web' : 'saved')
  const [cloud, grant] = useState(false)
  const source = mode === 'web' && !profiles?.count ? 'saved' : mode
  const local = source === 'local', deep = source === 'web'
  const modes:[string,string][] = [['saved','Только Codex'],['local','На устройстве']]
  if (profiles?.count) modes.unshift(['web','Telegram и Codex'])
  const start = () => {
    if (!local && !cloud) return
    grant(false)
    if (deep) profiles?.start()
    else run(!local)
  }
  return <section className="launch" aria-label="Запуск разбора">
    {!repeat && <div className="launch-total">
      <strong>{number(size)}</strong>
      <span>{peopleLabel(size)}</span>
    </div>}
    <div className="launch-settings">
      <div className="launch-mode">
        <FilterSelect label="Режим" options={modes} value={source}
          onChange={value => { if (value !== source) { grant(false); choose(value) } }} />
      </div>
      {!local && prefs && <Disclosure className="launch-config">
        <Disclosure.Heading>
          <Disclosure.Trigger aria-label="Настроить разбор">
            <span>Настройки Codex</span><span>{prefs.model || 'Авто'}</span><Disclosure.Indicator/>
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content><Disclosure.Body><AnalysisOptions prefs={prefs}/></Disclosure.Body></Disclosure.Content>
      </Disclosure>}
    </div>
    {local ? <small>Проверим сохранённые карточки без отправки в OpenAI.</small> :
      <div className="cloud-option launch-permission">
        <CheckField isSelected={cloud} onChange={grant}>Есть согласие каждого автора на разбор в OpenAI</CheckField>
        <small>
          {deep ? <>По мере сбора в Codex уйдут фрагменты профиля, канала и до трёх постов. Диалоги могут стать прочитанными. </> :
            <>В Codex уйдут сохранённые фрагменты и даты. </>}
          <Terms/>
        </small>
      </div>}
    {source === 'saved' && readiness && <small role="status">С данными для Codex {number(readiness.eligible)} из {number(size)}</small>}
    {deep && profiles && profiles.count !== size && <small>С профилем Telegram {number(profiles.count)} из {number(size)}</small>}
    <Button variant="primary" className="primary launch-go" isDisabled={!local && !cloud} onPress={start}>
      {deep ? 'Обновить и разобрать все' : 'Разобрать все'}
    </Button>
  </section>
}

function Results({ summary, choose, scope, select }: {
  summary: Summary; choose: FilterAction; scope?: Scope; select: (value: Scope) => void
}) {
  const {groups, counts, run, index} = summary
  const diagnostics = run.profiles?.diagnostics
  const rows = [
    ['checked', CircleCheck], ['review', CircleHelp], ['pending',Clock],
    ['local', Monitor], ['unavailable', FileQuestion], ['empty', FileQuestion], ['archived', Archive],
    ['changed',ListRestart], ['direct',Sparkles], ['related', Sparkles],
  ] as const
  return <>
    <section className="analysis-summary">
      <Disclosure>
        <Disclosure.Heading>
          <Disclosure.Trigger>
            <span>{run.title}</span>
            <span>{number(run.items.length)}</span>
            <Disclosure.Indicator />
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body>
            <dl className="analysis-details">
              {run.profiles && <>
                <div><dt>Получено профилей</dt><dd>{number(run.profiles.loaded)}</dd></div>
                <div><dt>Каналов</dt><dd>{number(run.profiles.channels)}</dd></div>
                <div><dt>Публикаций</dt><dd>{number(run.profiles.posts)}</dd></div>
                {run.profiles.throughput && <>
                  <div><dt>Потоков Telegram</dt><dd>{run.profiles.throughput.workers}</dd></div>
                  {run.profiles.throughput.trials.map(t=><div key={t.workers}>
                    <dt>Потоков в замере {t.workers}</dt>
                    <dd>{number(Math.round(60000*t.received/t.ms))} проф./мин</dd>
                  </div>)}
                </>}
                {diagnostics && ([
                  ['Проверок подключения', diagnostics.probes], ['Повторных попыток', diagnostics.retries],
                  ['Профиль не открылся', diagnostics.peer], ['Карточка не загрузилась', diagnostics.panel],
                  ['Открытый профиль сменился', diagnostics.changed], ['Другие пропуски', diagnostics.unknown],
                ] as const).map(([name,value]) => value > 0 && <div key={name}><dt>{name}</dt><dd>{number(value)}</dd></div>)}
              </>}
              {([
                ['Новые ответы Codex', counts.codex - counts.reused], ['Сохранённые ответы', counts.reused],
                ['Только на устройстве', counts.local], ['Нет данных для Codex', counts.empty],
                ['Ожидают ответа',groups.pending.length],['Изменились',groups.changed.length],['Удалены',counts.missing],
                ['Партий до 500 человек',Math.ceil(run.items.length/batchSize)],['Вызовов Codex',run.calls],
              ] as const).map(([name,value]) => <div key={name}><dt>{name}</dt><dd>{number(value)}</dd></div>)}
              {!!run.tokens && <div><dt>Токенов по отчётам Codex</dt><dd>{number(run.tokens)}</dd></div>}
              {!!run.cloud && <div><dt>Модель</dt><dd>{run.model || 'Авто'}</dd></div>}
            </dl>
            {run.instruction && <small className="run-instruction"><b>Инструкция</b>{'\n'}{run.instruction}</small>}
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </section>
    <section className="run-groups">
      {rows.map(([key, Mark]) => !groups[key].length ? null :
        <Button key={key} variant="ghost" className="analysis-row" aria-pressed={scope === key}
          onPress={() => select(key)}>
          <span className="group-icon"><Mark size={17} /></span>
          <span>{labels[key]}</span><b>{number(groups[key].length)}</b><ChevronRight size={15}/>
        </Button>)}
    </section>
    {!!groups.empty.length && !remaining(run) && <small className="run-explainer">
      В этих карточках пока нет сведений о работе. Codex их не проверял.
    </small>}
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

export function Analysis({ index, choose, photos, total, refresh, summary, missing, assistant, run, profiles,
  scope, select, running, resume, pause, cancel, problem, progress, readiness }: {
  index: ContactIndex; choose: FilterAction; photos: number; total: number; refresh?: () => void
  summary?: Summary; missing: number; assistant: () => void; run?: (cloud: boolean) => void
  scope?: Scope; select: (key: Scope) => void; running: boolean; resume: () => void
  pause: () => void; cancel: () => void; problem: string
  progress?: RunProgress; readiness?: Readiness
  profiles?: ProfileAction
}) {
  const [cloud, grant] = useState(false)
  const pending = remaining(summary?.run)
  const profileNotice = <small className="profile-notice">
    Запускай только с разрешением Telegram и отдельным согласием каждого автора на обработку профиля, связанного канала и трёх последних публикаций в OpenAI. Диалоги могут стать прочитанными.
  </small>
  if (profiles?.queue) return <div className="analysis-body">
    <ProfileMeter queue={profiles.queue} live={profiles.live} running={running} pause={pause} problem={problem}
      summary={summary} progress={progress}/>
    {!running && <div className="analysis-run">
      {problem === dialogMessage && <Button variant="ghost" className="link"
        onPress={()=>void invoke('telegram_web').catch(()=>{})}>Открыть Telegram Web</Button>}
      <AnalysisConsent cloud={cloud} change={grant} resume />
      {cloud && profileNotice}
      <Button variant="primary" className="primary" isDisabled={!cloud} onPress={() => {grant(false); resume()}}>
        <Play size={16}/> Продолжить
      </Button>
      <Button variant="ghost" className="link" onPress={() => { grant(false); profiles.cancel() }}>
        {summary ? 'Завершить разбор' : 'Остановить без отправки'}
      </Button>
    </div>}
  </div>
  const actions = pending ? <div className="analysis-run">
    <AnalysisConsent cloud={cloud} change={grant} resume />
    <Button variant="primary" className="primary" isDisabled={!cloud} onPress={() => { grant(false); resume() }}>
      <Play size={16}/> Продолжить
    </Button>
    <Button variant="ghost" className="link" onPress={() => { grant(false); cancel() }}>Завершить без Codex</Button>
  </div> : run && <Launch size={index.byId.size} readiness={readiness} run={run} profiles={profiles} repeat={!!summary} />
  const tools = <>
    {!!index.byId.size && <Button variant="secondary" className="secondary analysis-ask" onPress={assistant}>
      <Sparkles size={16}/> Спросить Codex
    </Button>}
    {refresh && <Button variant="ghost" className="analysis-row analysis-photos" onPress={refresh}>
      <Camera size={18} /><span>Обновить фото</span><b>{number(photos)} из {number(total)}</b><ChevronRight size={15}/>
    </Button>}
  </>
  return (
    <div className="analysis-body">
      {summary ? <>
        <ProgressCard summary={summary} running={running} pause={pause} progress={progress} problem={problem}/>
        {summary.run.notices.map((text,i) => <small key={i}>{text}</small>)}
        {!!pending && !running && actions}
        <Results summary={summary} select={select} scope={scope} choose={choose} />
        {tools}
        {!pending && run && <div className="run-again">{actions}</div>}
      </> : <>
        {run ? actions : <div className="launch-total"><strong>0</strong><span>контактов</span></div>}
        {!!index.byId.size && <Disclosure className="launch-details">
          <Disclosure.Heading><Disclosure.Trigger>Состав картотеки<Disclosure.Indicator/></Disclosure.Trigger></Disclosure.Heading>
          <Disclosure.Content><Disclosure.Body>
            <dl className="analysis-numbers">
              <div><dt>Без проверки Codex</dt><dd>{number(readiness?.unchecked ?? 0)}</dd></div>
              <div><dt>Компаний</dt><dd>{number(index.companies.length)}</dd></div>
              <div><dt>Чатов</dt><dd>{number(index.groups.length)}</dd></div>
            </dl>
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
            {tools}
          </Disclosure.Body></Disclosure.Content>
        </Disclosure>}
      </>}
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
