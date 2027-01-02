import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { watchResume } from './debugResume'
import { scopeLabel, type Scope, type Summary } from './summary'
import type { Effort, RunProgress } from './batchTypes'
import { batchSize, remaining } from './batches'
import { CodexOptions } from './CodexOptions'
import { FilterSelect } from './FilterSelect'
import { CatchUpMeter, ProfileMeter, ProgressCard } from './RunProgress'
import type { CatchUp } from './catchUp'
import { dialogMessage, type ProfileProgress, type ProfileRun } from './profileQueue'
import { Segment } from '#contact-list'
import { Button, CheckField } from './Kit'
import { Disclosure, TextArea } from '@heroui/react'
import { Clock, ListRestart, ChevronRight, UsersRound, BriefcaseBusiness, Building2, Camera, CircleHelp, Archive, ScanSearch, Sparkles, Monitor, FileQuestion, CircleCheck, X } from 'lucide-react'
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
type Shortcut = { kind: Key | 'insight'; value: string; label: string; count: number }
export function quickOptions(index: ContactIndex) {
  const result: Shortcut[] = index.companies.map(({ name, count }) =>
    ({ kind: 'company', value: name, label: name, count }))
  // Only the fallback suggestions are ranked and limited. A company with
  // a single contact is just as selectable here as in the summary.
  for (const [kind, items] of [['conference', index.groups], ['role', index.roles]] as const) {
    for (const { name, count } of items) {
      if (result.length >= 3) break
      if (count > 1 && count < index.byId.size)
        result.push({ kind, value: name, label: name, count })
    }
  }
  if (index.review) result.push({kind:'insight', value:'review', label:'Проверить', count:index.review})
  return result
}
function Icon({ kind, name }: { kind: Key; name: string }) {
  const Mark = symbols[kind]
  if (kind === 'company') return <CompanyLogo company={name} decorative />
  return <Mark size={16} aria-hidden />
}
export function QuickFilters({ items, selected, query, choose }: {
  items: Shortcut[]; selected?: Shortcut; query?: string; choose: FilterAction
}) {
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = bar.current
    if (!node || !selected) return
    const active = node.querySelector<HTMLElement>('[aria-pressed=true]')
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  }, [selected])
  if (!items.length) return null
  return (
    <div className="index-tools" role="group" aria-label="Быстрые фильтры">
      <div className="index-scroll" ref={bar}>
        {items.map(item => {
          const { kind, value, label, count } = item
          const active = selected === item
          return (
            <Button key={kind + value} size="sm" variant="ghost" className="index-pill" data-kind={kind}
              aria-pressed={active} aria-label={active ? 'Сбросить фильтры' : label + ' ' + count}
              aria-description={active ? label + ' ' + number(count) : undefined}
              title={(kind === 'insight' ? 'Нужно проверить' : label) + ' (' + number(count) + ')'}
              onPress={() => choose(active ? { query } : { query, [kind]: value })}>
              {kind === 'insight' ? <CircleHelp size={15}/> : <Icon kind={kind} name={label}/>}
              <span className="index-label">{label}</span>
              <b aria-hidden><span>{number(count)}</span>{active && <X size={14} />}</b>
            </Button>
          )
        })}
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
  </>
}

function Terms() {
  return <Button variant="ghost" className="link" onPress={() => void invoke('link',{target:'terms'}).catch(() => {})}>
    Правила Telegram
  </Button>
}

export function AnalysisConsent({ cloud, change, resume, collection = false }: {
  cloud: boolean; change: (value: boolean) => void; resume?: boolean; collection?: boolean
}) {
  const prefs = useContext(Preferences)
  return <div className="cloud-option">
    <CheckField isSelected={cloud} onChange={change}>
      {collection ? 'Разрешаю отправить данные в Codex через OpenAI' : 'Разрешаю разбор в Codex через OpenAI'}
    </CheckField>
    <small>{collection
      ? 'В OpenAI уйдут значки и названия наборов, фрагменты профиля, канала и до трёх постов, даты и инструкция. Только с разрешения Telegram и авторов. Чаты могут стать прочитанными. '
      : 'Только с согласия авторов. В OpenAI уйдут фрагменты текста, даты и инструкция. '}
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
type ProfileAction = {queue?:ProfileRun; live?:ProfileProgress; start:()=>void; count:number; debugResume?:boolean;previews?:()=>void;complete?:()=>void;extra?:CatchUp;report?:CatchUp}
const plurals = new Intl.PluralRules('ru')
const peopleLabel = (n:number) => {
  const form = plurals.select(n)
  return form === 'one' ? 'контакт' : form === 'few' ? 'контакта' : 'контактов'
}

function Launch({size, readiness, run, profiles, repeat}: {
  size:number; readiness?:Readiness; run:(cloud:boolean)=>void; profiles?:ProfileAction; repeat:boolean
}) {
  const prefs = useContext(Preferences)
  const [mode, choose] = useState(profiles?.complete ? 'complete' : profiles?.count ? 'web' : 'saved')
  const source = mode === 'web' && !profiles?.count ? 'saved' : mode
  const previews = source === 'previews' && !!profiles?.previews
  const complete = source === 'complete' && !!profiles?.complete
  const local = source === 'local' || previews, deep = source === 'web'
  // A collection is still started only by its explicit primary action. Never
  // carry this default over to an unrelated analysis of saved cards.
  const [collect, allowCollection] = useState(true)
  const [saved, allowSaved] = useState(false)
  const cloud = deep ? collect : saved
  const modes:[string,string][] = [['saved','Только Codex'],['local','На устройстве']]
  if (profiles?.count) modes.unshift(['web','Telegram и Codex'])
  if (profiles?.complete) modes.unshift(['complete','Статусы и оставшиеся контакты'])
  if (profiles?.previews) modes.push(['previews','Статусы и превью Telegram'])
  const start = () => {
    if (previews) return profiles.previews?.()
    if (!local && !cloud) return
    if (complete) { allowSaved(false); return profiles.complete?.() }
    if (!deep) allowSaved(false)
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
          onChange={value => { if (value !== source) { allowSaved(false); choose(value) } }} />
      </div>
      {!local && !complete && prefs && <Disclosure className="launch-config">
        <Disclosure.Heading>
          <Disclosure.Trigger aria-label="Настроить разбор">
            <span>Настройки Codex</span><span>{prefs.model || 'Авто'}</span><Disclosure.Indicator/>
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content><Disclosure.Body><AnalysisOptions prefs={prefs}/></Disclosure.Body></Disclosure.Content>
      </Disclosure>}
    </div>
    {previews ? <small>Ответы Codex сохранятся. Чаты могут стать прочитанными.</small> :
      local ? <small>Проверим сохранённые карточки без отправки в OpenAI.</small> : deep ?
      <AnalysisConsent cloud={collect} change={allowCollection} collection resume /> :
      <div className="cloud-option">
        <CheckField isSelected={saved} onChange={allowSaved}>Есть согласие каждого автора на разбор в OpenAI</CheckField>
        <small>{complete ? 'В Codex уйдут значки, названия наборов и фрагменты непроверенных профилей. Настройки прошлого разбора сохранятся. Чаты могут стать прочитанными. ' :
          'В Codex уйдут сохранённые фрагменты, даты и инструкция. '}<Terms/></small>
      </div>}
    {source === 'saved' && readiness && <small role="status">С данными для Codex {number(readiness.eligible)} из {number(size)}</small>}
    {deep && profiles && profiles.count !== size && <small>С профилем Telegram {number(profiles.count)} из {number(size)}</small>}
    <Button variant="primary" className="primary launch-go" isDisabled={!local && !cloud} onPress={start}>
      {complete ? 'Разобрать оставшиеся' : previews ? 'Обновить превью' : deep ? 'Обновить и разобрать все' : 'Разобрать все'}
    </Button>
  </section>
}

function Results({ summary, choose, scope, select, report }: {
  report?: CatchUp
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
              {report?.runId===run.id && report.stage==='done' && <>
                <div><dt>Наборов у проверенных значков</dt><dd>{number(report.titleCount)}</dd></div>
                <div><dt>Разных значков</dt><dd>{number(report.checked)}</dd></div>
                <div><dt>Значков с брендом</dt><dd>{number(report.hits)}</dd></div>
                <div><dt>Партий значков</dt><dd>{number(report.calls)}</dd></div>
              </>}
              {([
                ['Новые ответы Codex', counts.codex - counts.reused], ['Сохранённые ответы', counts.reused],
                ['Только на устройстве', counts.local], [summary.statusOnly ? 'Без сведений о работе' : 'Нет данных для Codex', counts.empty],
                ['Ожидают ответа',groups.pending.length],['Изменились',groups.changed.length],['Удалены',counts.missing],
                ['Партий до 500 человек',Math.ceil(run.items.length/batchSize)],['Запросов по профилям',run.calls],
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
          <span>{scopeLabel(key,summary)}</span><b>{number(groups[key].length)}</b><ChevronRight size={15}/>
        </Button>)}
    </section>
    {!!groups.empty.length && !remaining(run) && <small className="run-explainer">
      В этих карточках нет сведений о работе для отдельного разбора профиля.
    </small>}
    {(['company','role'] as const).map(field => {
      const facets = field === 'company' ? index.companies : index.roles
      if (!facets.length) return null
      return <section className="run-chips" key={field}>
        <h3>{field === 'company' ? 'Компании' : 'Профессии'}</h3>
        <div className="index-tools">
          {(field === 'company' ? facets : facets.slice(0,5)).map(row => <Button variant="ghost" key={row.name} className="index-pill"
            onPress={() => choose({ [field]: row.name })}>
            {field === 'company' && <CompanyLogo company={row.name} decorative />}
            <span>{row.name}</span><b>{number(row.count)}</b>
          </Button>)}
        </div>
      </section>
    })}
  </>
}

function Resume({collection, dialog, resume, debugQueue, previews}: {
  collection: boolean; dialog: boolean; resume: () => void; debugQueue?: ProfileRun; previews?:boolean
}) {
  const [cloud, grant] = useState(collection)
  const action = useRef(resume)
  useLayoutEffect(()=>{action.current=resume},[resume])
  useLayoutEffect(()=>{
    if (!debugQueue || !cloud || dialog) return
    return watchResume(debugQueue,(runId,pending)=>invoke<boolean>('debug_resume_tick',{runId,pending}),
      ()=>action.current())
  },[debugQueue,cloud,dialog])
  return <div className="analysis-run">
    {dialog && <Button variant="ghost" className="link"
      onPress={()=>void invoke('telegram_web').catch(()=>{})}>Открыть Telegram Web</Button>}
    {!previews && <AnalysisConsent cloud={cloud} change={grant} collection={collection} resume />}
    <Button variant="primary" className="primary resume-go" isDisabled={!cloud}
      onPress={() => { if (cloud) resume() }}>
      Продолжить
    </Button>
  </div>
}

export function Analysis({ index, choose, photos, total, refresh, summary, missing, assistant, run, profiles,
  scope, select, running, resume, pause, problem, progress, readiness }: {
  index: ContactIndex; choose: FilterAction; photos: number; total: number; refresh?: () => void
  summary?: Summary; missing: number; assistant: () => void; run?: (cloud: boolean) => void
  scope?: Scope; select: (key: Scope) => void; running: boolean; resume: () => void
  pause: () => void; problem: string
  progress?: RunProgress; readiness?: Readiness
  profiles?: ProfileAction
}) {
  const pending = remaining(summary?.run)
  if (profiles?.extra) return <div className="analysis-body">
    <CatchUpMeter state={profiles.extra} pending={pending} running={running} pause={pause} problem={problem}>
      {!running && <Resume collection dialog={false} resume={resume} />}
    </CatchUpMeter>
  </div>
  if (profiles?.queue) return <div className="analysis-body">
    <ProfileMeter queue={profiles.queue} live={profiles.live} running={running} pause={pause} problem={problem}
      summary={summary} progress={progress}>
      {!running && <Resume collection dialog={problem === dialogMessage} resume={resume} previews={!!profiles.queue.previewOf}
        debugQueue={profiles.debugResume && !problem ? profiles.queue : undefined} />}
    </ProfileMeter>
  </div>
  const actions = run && <Launch size={index.byId.size} readiness={readiness} run={run} profiles={profiles} repeat={!!summary} />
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
        <ProgressCard summary={summary} running={running} pause={pause} progress={progress} problem={problem}>
          {!!pending && !running && <Resume collection={!!summary.run.profiles} dialog={false} resume={resume} />}
        </ProgressCard>
        {summary.run.notices.map((text,i) => <small key={i}>{text}</small>)}
        <Results summary={summary} select={select} scope={scope} choose={choose} report={profiles?.report} />
        {!pending && tools}
        {!pending && run && <Disclosure className="run-again">
          <Disclosure.Heading>
            <Disclosure.Trigger>
              <ListRestart size={18} /> Повторить разбор <Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content><Disclosure.Body>{actions}</Disclosure.Body></Disclosure.Content>
        </Disclosure>}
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
