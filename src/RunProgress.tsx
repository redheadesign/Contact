import { Card, ProgressBar, Spinner } from '@heroui/react'
import { CircleAlert, CircleCheck, CirclePause, Pause } from 'lucide-react'
import type { RunProgress } from './batchTypes'
import { codexProgress, type Summary } from './summary'
import { Button } from './Kit'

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

type Props = {
  summary: Summary
  progress?: RunProgress
  running: boolean
  pause: () => void
  problem: string
}

export function ProgressCard({ summary, progress, running, pause, problem }: Props) {
  const { run, counts } = summary
  const queue = codexProgress(run)
  const live = progress?.runId === run.id && running ? progress : undefined
  const active = queue.pending > 0 && running
  const paused = queue.pending > 0 && !running
  const state = problem ? 'error' : paused ? 'paused' : active ? 'active' : 'complete'
  const batch = live?.batch ?? queue.next
  const answered = counts.codex - counts.reused
  const noInput = run.cloud && !queue.total && !counts.reused && !run.stopped
  const title = problem ? 'Разбор прерван' : paused ? 'На паузе' :
    active ? live?.retry && live.phase === 'waiting' ? 'Повторяем запрос в Codex' :
      phaseLabels[live?.phase ?? 'preparing'] :
    run.stopped ? 'Разбор остановлен' :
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
        <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
      </ProgressBar>
      <div className="run-caption">
        <span>Партия {number(batch)} из {number(queue.batches)}</span>
        {live && live.phase !== 'preparing' && live.size > 0 ?
          <span>В запросе {number(live.size)}</span> : <span>Осталось {number(queue.pending)}</span>}
      </div>
    </> : run.cloud || counts.codex ? <>
      <div className="run-result"><strong>{number(counts.codex)}</strong> из {number(run.items.length)}</div>
      <div className="run-caption">
        <span>Новых ответов {number(answered)}</span>
        {!!counts.reused && <span>Из кэша {number(counts.reused)}</span>}
      </div>
    </> : <div className="run-caption">
      <span>На устройстве {number(run.items.length)}</span>
    </div>}
    {problem && <p className="error" role="alert">{problem}</p>}
  </Card>
}
