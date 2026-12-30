import { Button, Form, TextArea } from '@heroui/react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUp, ArrowUpLeft, ChevronRight, History, LockKeyhole, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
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
}

const example = 'Хочу устроиться продуктовым дизайнером в Т-Банк'
const groups = {
  direct: 'По вашему запросу',
  related: 'Могут помочь',
  review: 'Стоит проверить',
}
const page = 12
// The parent keeps the conversation alive across profile views. Keep only the
// matching scroll position, page and draft for as long as that history exists.
const positions = new WeakMap<Conversation, { top: number; size: number; draft: string }>()

export function CodexChat({ contacts, index, history, change, select }: Props) {
  const [draft, setDraft] = useState(() => positions.get(history)?.draft || '')
  const [size, setSize] = useState(() => positions.get(history)?.size || page)
  const [pending, setPending] = useState(false)
  const [found, setFound] = useState<boolean>()
  const [expanded, setExpanded] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const active = useRef<symbol | null>(null)
  const latest = history.at(-1)
  const rows = useMemo(() => latest ? recommend(contacts, index, latest.intent) : [],
    [contacts, index, latest])

  function stop() {
    if (!active.current) return
    active.current = null
    void invoke('codex_cancel').catch(() => {})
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
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = positions.get(history)?.top || 0
    positions.delete(history)
  }, [history])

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
      intent = await invoke<Intent>('codex_ask', { question, previous })
    } catch {
      if (ticket !== active.current) return
      offline = found === false ? 'Codex не найден. Поиск на устройстве.' :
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
    <div className="codex-chat">
      {latest && (
        <div className="codex-toolbar">
          <small className="codex-intent">{[latest.intent.company, latest.intent.role, latest.intent.group].filter(Boolean).join(' · ')}</small>
          {history.length > 1 && (
            <Button className="link" variant="ghost" aria-expanded={expanded}
              onPress={() => setExpanded(!expanded)}>
              <History size={15} /> Ранее · {history.length - 1}
            </Button>
          )}
          <Button className="icon pale" variant="ghost" isIconOnly aria-label="Очистить историю"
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
          <Button variant="ghost" className="codex-example" isDisabled={pending}
            onPress={() => { setDraft(example); input.current?.focus() }}>
            <span>{example}</span><ArrowUpLeft size={17} />
          </Button>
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
              {rows.length ? 'Найдено · ' + rows.length : 'Никого не нашли'}
            </div>
            {!rows.length && <small>Попробуйте указать только компанию или должность.</small>}
            {rows.slice(0, size).map(({ contact, reason, tier }, i) => (
              <div key={contact.id}>
                {rows[i - 1]?.tier !== tier && (tier !== 'direct' || rows.at(-1)?.tier !== tier) &&
                  <h3>{groups[tier]}</h3>}
                <Button className="codex-result" variant="ghost" aria-label={'Открыть ' + contact.name}
                  isDisabled={pending} onPress={() => {
                    positions.set(history, { top: scroll.current?.scrollTop || 0, size, draft })
                    select(contact)
                  }}>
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
      {found === false && !latest?.offline && <small>Codex не найден. Доступен локальный поиск.</small>}
      {pending && <small role="status">Codex разбирает запрос…</small>}
      <Form className="codex-composer" onSubmit={event => {
        event.preventDefault()
        void send()
      }}>
        <TextArea ref={input} aria-label="Вопрос для Codex" aria-describedby="codex-privacy"
          rows={2} maxLength={1000} value={draft} readOnly={pending}
          placeholder={latest ? 'Уточните запрос' : 'Кого хотите найти?'}
          onChange={event => setDraft(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send()
            }
          }} />
        {pending ? (
          <Button variant="ghost" className="link" onPress={() => { stop(); setPending(false) }}>
            Отмена
          </Button>
        ) : (
          <Button type="submit" variant="primary" isIconOnly className="icon active"
            isDisabled={!draft.trim()} aria-label="Отправить">
            <ArrowUp size={19} />
          </Button>
        )}
      </Form>
      <small id="codex-privacy">
        <LockKeyhole size={13} /> В Codex уходят только текущий и предыдущий вопросы. Карточки остаются на устройстве.
      </small>
    </div>
  )
}
