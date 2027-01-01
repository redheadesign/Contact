import { Button } from './Kit'
import { Disclosure, Form, TextArea } from '@heroui/react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUp, ArrowUpLeft, ChevronRight, History, LockKeyhole, Pin, RotateCcw, Trash2 } from 'lucide-react'
import { EmptyArt } from './EmptyArt'
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Preferences } from './Analysis'
import { CodexOptions } from './CodexOptions'
import type { Goal } from './batchTypes'
import type { ContactIndex } from './insights'
import { localIntent, recommend, type Intent } from './matching'
import type { Contact } from './model'
import { ContactName, Portrait } from './parts'
import './codex-chat.css'

export type Conversation = { question: string; intent: Intent; offline?: string }[]
type Props = {
  contacts: Contact[]
  index: ContactIndex
  history: Conversation
  change: (v: Conversation) => void
  select: (c: Contact) => void
  goal?: Goal
  pin: (goal?: Goal) => void
}

const exampleGoal = 'Хочу устроиться продуктовым дизайнером'
const exampleTarget = 'в Т-Банк'
const example = exampleGoal + ' ' + exampleTarget
const groups = {
  related: 'Могут помочь',
  review: 'Стоит проверить',
}
const page = 12
// The parent keeps the conversation alive across profile views. Keep only the
// matching scroll position, page and draft for as long as that history exists.
const positions = new WeakMap<Conversation, { top: number; size: number; draft: string; expanded: boolean }>()

export function CodexChat({ contacts, index, history, change, select, goal, pin }: Props) {
  const { effort = 'auto', model } = useContext(Preferences) ?? {}
  const [draft, setDraft] = useState(() => positions.get(history)?.draft || '')
  const [size, setSize] = useState(() => positions.get(history)?.size || page)
  const [pending, setPending] = useState(false)
  const [found, setFound] = useState<boolean>()
  const [expanded, setExpanded] = useState(() => positions.get(history)?.expanded || false)
  const input = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const active = useRef<symbol | null>(null)
  const latest = history.at(-1)
  const pinned = !!latest && goal?.question === latest.question
  const criteria = latest && (latest.intent.company || latest.intent.role || latest.intent.group || latest.intent.terms.length)
  const intentLabel = latest && [latest.intent.company, latest.intent.role, latest.intent.group].filter(Boolean).join(', ')
  const rows = useMemo(() => latest ? recommend(contacts, index, latest.intent) : [],
    [contacts, index, latest])

  function stop() {
    if (!active.current) return
    active.current = null
    void invoke('codex_cancel',{kind:'ask'}).catch(() => {})
  }
  useEffect(() => {
    let mounted = true
    void invoke<boolean>('codex_status').then(value => {
      if (mounted) setFound(value)
    }).catch(() => {})
    return () => {
      mounted = false
      stop()
    }
  }, [])
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = positions.get(history)?.top || 0
  }, [history])
  useLayoutEffect(() => {
    const node = scroll.current
    return () => {
      positions.set(history, { top: node?.scrollTop || 0, size, draft, expanded })
    }
  }, [history, size, draft, expanded])

  async function send(retry = false) {
    const question = retry ? latest?.question : draft.trim()
    if (!question || active.current) return
    const ticket = Symbol()
    active.current = ticket
    setPending(true)
    const prior = retry ? history.slice(0, -1) : history
    const previous = prior.at(-1)?.question || null
    let intent: Intent
    let offline: string | undefined
    try {
      if (found === false && !retry) throw new Error()
      // The local contact index, previous answers and search results never leave this view.
      intent = await invoke<Intent>('codex_ask', { question, previous, effort, ...(model && { model }) })
    } catch {
      if (ticket !== active.current) return
      offline = found === false ? 'Codex не найден. Поиск на устройстве.' :
        model ? 'Выбранная модель не ответила. Поиск на устройстве.' :
        'Codex недоступен. Поиск на устройстве.'
      intent = localIntent(question, prior.at(-1)?.intent)
    }
    if (ticket !== active.current) return
    active.current = null
    if (!offline) setFound(true)
    setPending(false)
    setExpanded(false)
    if (!retry) setDraft('')
    setSize(page)
    change([...prior, { question, intent, offline }])
    input.current?.focus()
  }

  return (
    <div className="codex-chat" data-empty={!latest}>
      {latest && (
        <div className="codex-toolbar">
          <small className="codex-intent" title={intentLabel}>{intentLabel}</small>
          {!!criteria && <Button className="icon" variant="ghost" isIconOnly aria-pressed={pinned}
            title={pinned ? 'Открепить цель' : 'Закрепить цель для новых разборов'}
            aria-label={pinned ? 'Открепить цель' : 'Закрепить цель'}
            onPress={() => pin(pinned ? undefined : { question: latest.question, intent: latest.intent })}>
            <Pin size={16} fill={pinned ? 'currentColor' : 'none'} />
          </Button>}
          {history.length > 1 && (
            <Button className="icon" variant="ghost" isIconOnly aria-expanded={expanded}
              aria-label="История запросов" title="История запросов"
              onPress={() => {
                if (scroll.current) scroll.current.scrollTop = 0
                setExpanded(!expanded)
              }}>
              <History size={17} />
            </Button>
          )}
          <Button className="icon" variant="ghost" isIconOnly aria-label="Очистить историю" title="Очистить историю"
            isDisabled={pending} onPress={() => {
              change([])
              setDraft('')
              setSize(page)
              setExpanded(false)
              input.current?.focus()
            }}>
            <Trash2 size={16} />
          </Button>
        </div>
      )}
      <div className="codex-results" ref={scroll}>
        {!latest ? (
          <div className="codex-intro">
            <EmptyArt name="ask" />
            <h2>Кого найти?</h2>
            {goal && <Button variant="ghost" className="codex-example" onPress={() => change([goal])}>
              <Pin size={16}/><span>{goal.question}</span>
            </Button>}
            {goal?.question !== example && <Button variant="ghost" className="codex-example" isDisabled={pending}
              onPress={() => { setDraft(example); input.current?.focus() }}>
              <span>{exampleGoal} <span className="codex-target">{exampleTarget}</span></span><ArrowUpLeft size={17} />
            </Button>}
          </div>
        ) : (
          <>
            {expanded && history.slice(0, -1).map(({ question, intent }, i) => (
              <div key={i} className="codex-turn">
                <p className="codex-question">{question}</p>
                {intent.advice && <p>{intent.advice}</p>}
              </div>
            ))}
            <div className="codex-turn">
              <p className="codex-question">{latest.question}</p>
              {latest.intent.advice && <p>{latest.intent.advice}</p>}
            </div>
            {latest.offline && (
              <div className="codex-fallback">
                <small>{latest.offline}</small>
                <Button className="link" variant="ghost" isDisabled={pending} onPress={() => void send(true)}>
                  <RotateCcw size={14} /> Повторить
                </Button>
              </div>
            )}
            <div className="codex-count" role="status">
              {rows.length ? 'Найдено ' + rows.length.toLocaleString('ru-RU') : criteria ? 'Никого не нашли' : 'Уточни, кого искать'}
            </div>
            {!rows.length && <small>Попробуйте указать только компанию или должность.</small>}
            {rows.slice(0, size).map(({ contact, reason, tier }, i) => (
              <div key={contact.id}>
                {rows[i - 1]?.tier !== tier && tier !== 'direct' &&
                  <h3>{groups[tier]}</h3>}
                <Button className="codex-result" variant="ghost" aria-label={'Открыть ' + contact.name}
                  isDisabled={pending} onPress={() => select(contact)}>
                  <Portrait c={contact} />
                  <span className="brief">
                    <ContactName c={{ ...contact, company: index.byId.get(contact.id)?.company || '' }} />
                    <small title={reason}>{reason}</small>
                  </span>
                  <ChevronRight size={16} />
                </Button>
              </div>
            ))}
            {size < rows.length && (
              <Button variant="ghost" className="link" onPress={() => setSize(size + page)}>
                Показать ещё
              </Button>
            )}
          </>
        )}
      </div>
      {pending && <small role="status">Codex разбирает запрос…</small>}
      <div className="codex-effort" hidden={found === false} inert={pending}>
        <Disclosure>
          <Disclosure.Heading>
            <Disclosure.Trigger aria-label="Настройки Codex">
              <span>{model || 'Модель по умолчанию'}</span><Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content><Disclosure.Body><CodexOptions /></Disclosure.Body></Disclosure.Content>
        </Disclosure>
      </div>
      <Form className="codex-composer" onSubmit={event => {
        event.preventDefault()
        void send()
      }}>
        <TextArea autoFocus ref={input} aria-label="Вопрос для Codex" aria-describedby="codex-privacy"
          rows={1} maxLength={1000} value={draft} readOnly={pending}
          placeholder={latest ? 'Уточните запрос' : 'Компания, должность или цель'}
          onChange={event => setDraft(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send()
            }
          }} />
        {pending ? (
          <Button key="cancel" type="button" variant="ghost" className="link" onPress={() => { stop(); setPending(false) }}>
            Отмена
          </Button>
        ) : (
          <Button key="submit" type="submit" variant="primary" isIconOnly className="icon active"
            isDisabled={!draft.trim()} aria-label="Отправить">
            <ArrowUp size={19} />
          </Button>
        )}
      </Form>
      <small id="codex-privacy">
        <LockKeyhole size={13} /> {found === false ? 'Codex не найден. Доступен локальный поиск.'
          : 'Codex получит только два последних вопроса'}
      </small>
    </div>
  )
}
