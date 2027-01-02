import { Card, ProgressBar, Spinner } from '@heroui/react'
import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, CirclePause, Pause } from 'lucide-react'
import type { RunProgress } from './batchTypes'
import type { CatchUp } from './catchUp'
import { sheetSize } from './statusSheets'
import { codexProgress, type Summary } from './summary'
import { Button } from './Kit'
import { profileProgress, type ProfileProgress, type ProfileRun } from './profileQueue'
import { batchSize } from './batches'
import { parallelThreshold } from './profileReaders'

const number = (value: number) => value.toLocaleString('ru-RU')
const phaseLabels = {
  preparing: 'Готовим запрос для Codex',
  waiting: 'Codex анализирует контакты',
  checking: 'Проверяем ответ Codex',
  saving: 'Сохраняем результаты',
}

export function PreparingAnalysis() {
  return <Card className="run-card">
    <div className="run-status" role="status"><Spinner size="sm" /> Проверяем карточки на устройстве</div>
    <ProgressBar className="run-meter" aria-label="Подготовка карточек" isIndeterminate>
      <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
    </ProgressBar>
  </Card>
}

const profilePhases = {
  connecting: 'Подключаем Telegram',
  sources: 'Готовим чаты',
  login: 'Заверши вход в Telegram',
  reading: 'Проверяем профили и каналы',
  preparing: 'Профили проверены',
  pausing: 'Сохраняем очередь',
}

export function ProfileMeter({queue, live, running, problem, pause, summary, progress, children}: {
  queue: ProfileRun; live?: ProfileProgress; running:boolean; problem:string; pause:()=>void
  summary?: Summary; progress?: RunProgress; children?: ReactNode
}) {
  const {done, total, loaded, unavailable, phase, etaMinutes} = live ?? profileProgress(queue)
  const title = phase==='sources' && live?.group
    ? 'Читаем участников чата ' + live.group[0] + ' из ' + live.group[1]
    : queue.packsOnly && phase==='reading' ? 'Проверяем наборы эмодзи'
    : queue.previewOf && phase==='reading' ? 'Обновляем статусы и превью' : profilePhases[phase]
  const eta = running && phase === 'reading' && etaMinutes
    ? [etaMinutes >= 60 && Math.floor(etaMinutes / 60) + ' ч', etaMinutes % 60 && etaMinutes % 60 + ' мин']
      .filter(Boolean).join(' ')
    : ''
  const percent = total ? Math.min(done < total ? 99.9 : 100, Math.round(done * 1000 / total) / 10) : 0
  const ratio = number(done) + ' из ' + number(total)
  const batches = Math.ceil(queue.items.length / batchSize)
  const answered = summary?.counts.codex ?? 0
  const batch = Math.ceil((queue.prepared ?? 0) / batchSize)
  const pending = summary?.groups.pending.length ?? 0
  const stage = !queue.previewOf && running && !problem && pending && progress?.runId === queue.id ? progress : undefined
  const status = !running ? 'Ответы Codex' :
    stage ? phaseLabels[stage.phase] : pending ? 'Готовим запрос для Codex' :
    batch === batches ? 'Codex' : 'Codex ждёт партию ' + number(batch + 1)
  const deferred = queue.items.reduce((n,i) => n + (i.state==='queued' && i.retry ? 1 : 0), 0)
  const showModel = !queue.previewOf && ((running && !problem && (!!stage || !!pending || batches > 1)) || !!answered)
  return <Card className="run-card" data-state={running ? 'active' : problem ? 'error' : 'paused'}>
    <div className="run-heading">
      <div className="run-status" role="status">
        {running ? <Spinner size="sm" aria-hidden /> : problem ? <CircleAlert /> : <CirclePause />}
        <span>{running ? title : 'Обновление на паузе'}</span>
      </div>
      {running && phase !== 'pausing' && <Button className="run-pause" variant="secondary" size="sm" onPress={pause}>
        <Pause size={15}/> Пауза
      </Button>}
    </div>
    <ProgressBar className="run-meter" aria-label="Профили Telegram" aria-valuetext={ratio}
      value={done} maxValue={total || 1}>
      <div className="run-amount">
        <ProgressBar.Output>{done && !percent ? '<0,1' : number(percent)}%</ProgressBar.Output>
        <span className="profile-count" title={running && live?.workers ? 'Потоков Telegram ' + live.workers : undefined}>{ratio}
          {eta && <small title="До завершения проверки Telegram">≈ {eta}</small>}
        </span>
      </div>
      <MeterTrack done={done} total={total} />
    </ProgressBar>
    <div className="run-caption">
      <span>Получено {number(loaded)}</span>
      {running && phase==='reading' && total>=parallelThreshold && !!live?.perMinute && <span>{number(live.perMinute)} проф./мин</span>}
      {!!deferred && <span>На повтор {number(deferred)}</span>}
      {!!unavailable && <span>Недоступно {number(unavailable)}</span>}
    </div>
    {showModel && <div className="run-caption pipeline-model" role="status">
      <span>{problem ? 'Ответы Codex' : status}</span>
      {stage ? <span>Партия {number(stage.batch)} из {number(batches)}</span> :
        !!answered && <span>{running && !problem ? 'Ответов ' : ''}{number(answered)}</span>}
    </div>}
    {stage && <ProgressBar className="pipeline-progress" aria-label="Разбор в Codex"
      aria-valuetext={number(answered)+' ответов'} isIndeterminate>
      <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
    </ProgressBar>}
    {stage && <div className="run-caption"><span>Ответов {number(answered)}</span>
      <span>В запросе {number(stage.size)}</span></div>}
    {problem && <p className="error" role="alert">{problem}</p>}
    {children}
  </Card>
}

export function CatchUpMeter({state,running,problem,pause,pending,children}:{
  state:CatchUp;running:boolean;problem:string;pause:()=>void;pending:number;children:ReactNode
}) {
  const book=state.stage==='directory'
  const icons=state.stage==='icons'
  const total=icons ? state.total : state.pendingCards??0
  const done=icons ? state.checked : Math.max(0,total-pending)
  const title=book ? 'Сверяем чаты и контакты' : icons ? 'Codex проверяет статусы' : 'Codex разбирает оставшиеся профили'
  const ratio=number(done)+' из '+number(total)
  const step=icons ? sheetSize : 64
  return <Card className="run-card" data-state={running ? 'active' : problem?'error':'paused'}>
    <div className="run-heading">
      <div className="run-status" role="status">
        {running?<Spinner size="sm" aria-hidden/>:problem?<CircleAlert/>:<CirclePause/>}
        <span>{running ? title : 'Разбор на паузе'}</span>
      </div>
      {running && <Button className="run-pause" variant="secondary" size="sm" onPress={pause}>
        <Pause size={15}/> Пауза
      </Button>}
    </div>
    {!book && !!total && <>
      <ProgressBar className="run-meter" aria-label={title} aria-valuetext={ratio} value={done} maxValue={total}>
        <div className="run-amount"><ProgressBar.Output>{number(Math.floor(done*100/total))}%</ProgressBar.Output>
          <span>{ratio}</span></div>
        <MeterTrack done={done} total={total} />
      </ProgressBar>
      <div className="run-caption">
        <span>Партия {Math.min(Math.ceil(total/step),Math.floor(done/step)+1)} из {Math.ceil(total/step)}</span>
        {icons && <span>Значков с брендом {number(state.hits)}</span>}
      </div>
    </>}
    {problem && <p className="error" role="alert">{problem}</p>}
    {children}
  </Card>
}

function MeterTrack({ done, total }: { done: number; total: number }) {
  const ratio = total ? Math.max(0, Math.min(1, done / total)) : 0
  return <ProgressBar.Track>
    <ProgressBar.Fill className="run-fill" style={{ transform: 'translateX(' + (ratio - 1) * 100 + '%)' }} />
  </ProgressBar.Track>
}

type Props = {
  children?: ReactNode
  summary: Summary
  progress?: RunProgress
  running: boolean
  pause: () => void
  problem: string
}

export function ProgressCard({ summary, progress, running, pause, problem, children }: Props) {
  const { run, counts, statusOnly } = summary
  const queue = codexProgress(run)
  const live = progress?.runId === run.id && running ? progress : undefined
  const active = queue.pending > 0 && running
  const paused = queue.pending > 0 && !running
  const state = problem ? 'error' : paused ? 'paused' : active ? 'active' : 'complete'
  const batch = live?.batch ?? queue.next
  const answered = counts.codex - counts.reused
  const noInput = run.cloud && !queue.total && !counts.reused && !run.stopped && !statusOnly
  const title = problem ? 'Разбор прерван' : paused ? 'На паузе' :
    active ? live?.retry && live.phase === 'waiting' ? 'Повторяем запрос в Codex' :
      phaseLabels[live?.phase ?? 'preparing'] :
    run.stopped ? 'Разбор остановлен' :
    statusOnly ? 'Ответы по профилям' :
    queue.total ? 'Ответы Codex получены' :
    counts.reused ? 'Использованы сохранённые ответы' :
    noInput ? 'Нет данных для Codex' : 'Локальный разбор завершён'
  const ratio = number(queue.answered) + ' из ' + number(queue.total)
  return <Card className="run-card" data-state={state}>
    <div className="run-heading">
      <div className="run-status" role="status" aria-atomic="true">
        {active ? <Spinner size="sm" aria-hidden /> : problem ? <CircleAlert /> :
          paused || run.stopped ? <CirclePause /> : noInput ? <CircleAlert /> : <CircleCheck />}
        <span>{title}</span>
      </div>
      {active && <Button className="run-pause" variant="secondary" size="sm" onPress={pause}>
        <Pause size={15} /> Пауза
      </Button>}
    </div>
    {queue.pending > 0 ? <>
      <ProgressBar className="run-meter" aria-label="Ответы Codex" aria-valuetext={ratio}
        value={queue.answered} maxValue={queue.total}>
        <div className="run-amount">
          <ProgressBar.Output>{queue.answered && !queue.percent ? '<0,1' : number(queue.percent)}%</ProgressBar.Output>
          <span>Ответов {ratio}</span>
        </div>
        <MeterTrack done={queue.answered} total={queue.total} />
      </ProgressBar>
      <div className="run-caption">
        <span>Партия {number(batch)} из {number(queue.batches)}</span>
        {live && live.phase !== 'preparing' && live.size > 0 ?
          <span>В запросе {number(live.size)}</span> : <span>Осталось {number(queue.pending)}</span>}
      </div>
    </> : run.cloud || counts.codex ? <>
      <div className="run-result"><strong>{number(counts.codex)}</strong> из {number(run.items.length)}</div>
      {statusOnly > 0 ? <div className="run-caption">
        <span>Проверен только значок</span><span>{number(statusOnly)}</span>
      </div> : !!counts.reused && <div className="run-caption">
        <span>Новых ответов {number(answered)}</span>
        <span>Из кэша {number(counts.reused)}</span>
      </div>}
    </> : <div className="run-caption">
      <span>На устройстве {number(run.items.length)}</span>
    </div>}
    {problem && <p className="error" role="alert">{problem}</p>}
    {children}
  </Card>
}
