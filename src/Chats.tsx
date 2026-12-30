import { Button, Checkbox, Form, Input, Spinner } from '@heroui/react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  LockKeyhole,
  MessagesSquare,
  Search,
  UsersRound,
  UserRoundPlus,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState, ListView, Segment } from '#contact-list'
import { ContactName, Portrait } from './parts'
import { fromProfile, normalize, type Contact, type Group } from './model'
import { tg, reason, type Hit, type Page } from './api'
import './chats.css'

type ChatProps = {
  contacts: Contact[]
  open: (p: Hit, group: Group) => void
  save: (batch: Contact[]) => void
  logout: () => void
}

function Loading() {
  return (
    <div role="status" className="chat-loading muted">
      <Spinner size="sm" /> Загрузка…
    </div>
  )
}

export function Chats(props: ChatProps) {
  const [groups, setGroups] = useState<Group[]>()
  const [picked, choose] = useState<Group>()
  const [term, setTerm] = useState('')
  const [revision, reload] = useState(0)
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    fail('')
    setGroups(undefined)
    tg<Group[]>('groups').then(
      (items) => {
        if (active) setGroups(items)
      },
      (e) => {
        if (active) fail(reason(e))
      },
    )
    return () => {
      active = false
    }
  }, [revision])

  if (picked) return <ChatResults {...props} group={picked} back={() => choose(undefined)} />
  const filter = normalize(term)
  const shown = groups?.filter((g) => normalize(g.title).includes(filter))
  return (
    <>
      <header className="line">
        <h1>Telegram</h1>
        <Button variant="ghost" className="link" onPress={props.logout}>
          Отключить
        </Button>
      </header>
      <div className="search">
        <Search size={18} />
        <Input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Найти чат конференции"
          aria-label="Найти чат конференции"
        />
        {term && (
          <Button
            isIconOnly
            variant="ghost"
            aria-label="Очистить поиск"
            onPress={() => setTerm('')}
          >
            <X size={15} />
          </Button>
        )}
      </div>
      {shown?.length ? (
        <section className="roster chat-groups">
          <ListView
            aria-label="Группы Telegram"
            variant="secondary"
            onAction={(id) => choose(shown.find((g) => g.id === id))}
          >
            {shown.map((g) => (
              <ListView.Item id={g.id} key={g.id} textValue={g.title}>
                <ListView.ItemContent>
                  <span className="group-avatar">
                    <UsersRound size={20} />
                  </span>
                  <div className="brief">
                    <ListView.Title>{g.title}</ListView.Title>
                  </div>
                </ListView.ItemContent>
                <ListView.ItemAction>
                  <ChevronRight size={17} />
                </ListView.ItemAction>
              </ListView.Item>
            ))}
          </ListView>
        </section>
      ) : !error && !groups ? (
        <Loading />
      ) : (
        <EmptyState className="start">
          <UsersRound size={30} />
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : (
            <h2>{groups?.length ? 'Чат не найден' : 'Нет доступных групп'}</h2>
          )}
          {groups?.length ? (
            <Button variant="ghost" className="link" onPress={() => setTerm('')}>
              Сбросить поиск
            </Button>
          ) : (
            <Button variant="ghost" className="link" onPress={() => reload(revision + 1)}>
              Обновить список
            </Button>
          )}
        </EmptyState>
      )}
    </>
  )
}

type Mode = 'members' | 'messages'
type ResultPage = Omit<Page, 'items'> & { rows: { hit: Hit; card: Contact }[] }

function ChatResults({
  group,
  contacts,
  open,
  save,
  back,
}: ChatProps & { group: Group; back: () => void }) {
  const [mode, setMode] = useState<Mode>('members')
  const [query, setQuery] = useState('')
  const [page, show] = useState<ResultPage>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [selected, select] = useState<Set<string>>()
  // The Pro beta's implicit selection checkbox can drift from the row.
  // Use one controlled HeroUI checkbox whose state is also read by the row.
  function toggle(id: string, value: boolean) {
    select((current) => {
      if (!current) return current
      const next = new Set(current)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const request = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const members = mode === 'members'
  const placeholder = members ? 'Имя или @username' : 'Например, ищем дизайнера'

  // Drop the previous response even if navigation or a mode change races TDLib.
  const clear = () => {
    ++request.current
    show(undefined)
    select(undefined)
    fail('')
    wait(false)
  }
  async function search(where: Mode, text: string, previous?: ResultPage) {
    if (!previous) clear()
    const ticket = ++request.current
    wait(true)
    fail('')
    try {
      const cursor = previous?.next ?? ''
      const result = await tg<Page>('search', {
        chatId: group.id,
        query: text.trim(),
        mode: where,
        cursor,
      })
      if (ticket !== request.current) return
      // An access change supersedes the older page and any selection made there.
      const retain = previous && previous.access === result.access && result.access !== 'denied'
      if (!retain) select(undefined)
      const { items, ...info } = result
      const unique = new Map((retain ? previous.rows : []).map((row) => [row.hit.id, row]))
      for (const hit of items) {
        if (!unique.has(hit.id)) unique.set(hit.id, { hit, card: fromProfile(hit, group.title) })
      }
      show({
        ...info,
        rows: [...unique.values()],
        next: result.next === cursor ? '' : result.next,
      })
    } catch (e) {
      if (ticket === request.current) fail(reason(e))
    } finally {
      if (ticket === request.current) wait(false)
    }
  }
  useEffect(() => {
    void search('members', '')
    return () => {
      ++request.current
    }
  }, [group.id])
  useEffect(() => {
    select(undefined)
  }, [contacts])
  const known = useMemo(
    () => new Map(contacts.filter((c) => c.tgId).map((c) => [c.tgId, c])),
    [contacts],
  )
  const rows = page?.rows ?? []

  const changeQuery = (text: string) => {
    setQuery(text)
    clear()
    if (members && !text.trim()) void search('members', '')
  }
  const denied = page?.access === 'denied'
  const hidden = page?.access === 'hidden'
  const selectable = !!rows.length && !denied
  return (
    <>
      <header className="line chat-heading">
        <Button
          isIconOnly
          variant="ghost"
          className="icon white"
          aria-label="К списку групп"
          onPress={back}
        >
          <ArrowLeft size={19} />
        </Button>
        <h1 title={group.title}>{group.title}</h1>
        {selectable && (
          <Button
            variant="ghost"
            className="link"
            onPress={() => select(selected ? undefined : new Set())}
          >
            {selected ? 'Отмена' : 'Выбрать'}
          </Button>
        )}
      </header>
      <Segment
        className="view-tabs"
        aria-label="Где искать"
        selectedKey={mode}
        onSelectionChange={(id) => {
          if (id === mode) return
          clear()
          setQuery('')
          setMode(id === 'messages' ? 'messages' : 'members')
          if (id === 'members') void search('members', '')
        }}
      >
        <Segment.Item id="members">Участники</Segment.Item>
        <Segment.Item id="messages">Сообщения</Segment.Item>
      </Segment>
      {!denied && (
        <Form
          className="bar"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && query.trim()) void search(mode, query)
          }}
        >
          <div className="search">
            <Search size={18} />
            <Input
              ref={input}
              value={query}
              maxLength={128}
              placeholder={placeholder}
              aria-label={placeholder}
              onChange={(e) => changeQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) changeQuery('')
              }}
            />
            {query && (
              <Button
                type="button"
                isIconOnly
                variant="ghost"
                aria-label="Очистить поиск"
                onPress={() => {
                  changeQuery('')
                  input.current?.focus()
                }}
              >
                <X size={15} />
              </Button>
            )}
          </div>
          {query.trim() && (
            <Button
              type="submit"
              variant="ghost"
              isIconOnly
              className="icon active"
              aria-label="Искать"
              isDisabled={busy}
            >
              <ArrowRight size={18} />
            </Button>
          )}
        </Form>
      )}
      {denied ? (
        <EmptyState className="start">
          <LockKeyhole size={28} />
          <h2>Список участников недоступен</h2>
          <p>Telegram не разрешает вашему аккаунту просматривать участников этой группы.</p>
          <Button variant="ghost" className="link" onPress={() => changeQuery('')}>
            Проверить снова
          </Button>
        </EmptyState>
      ) : (
        <>
          {!page && !busy && !error && (
            <EmptyState className="start">
              {members ? <UsersRound /> : <MessagesSquare />}
              <p>
                {query.trim()
                  ? 'Нажмите Enter для поиска.'
                  : 'Введите фразу, чтобы увидеть сообщения и их авторов.'}
              </p>
            </EmptyState>
          )}
          {page && (
            <div className="chat-count muted" role="status">
              {selectable && (
                <span>
                  {members ? 'Показано' : 'Авторов'} · {rows.length}
                </span>
              )}
              {hidden ? (
                <span>Telegram скрывает часть участников</span>
              ) : page.limited && !page.next ? (
                <span>Telegram ограничил выдачу</span>
              ) : null}
              {!selectable && !hidden && !page.next && !page.limited && (
                <span>{query.trim() ? 'Совпадений нет' : 'Нет доступных участников'}</span>
              )}
              {!selectable && page.next && <span>На этой странице нет доступных контактов</span>}
            </div>
          )}
          {selectable && (
            <section className="roster chat-results">
              <ListView
                aria-label={members ? 'Участники группы' : 'Авторы сообщений'}
                variant="secondary"
                onAction={(id) => {
                  const row = rows.find(({ hit }) => hit.id === id)
                  if (!row) return
                  if (selected) toggle(row.hit.id, !selected.has(row.hit.id))
                  else open(row.hit, group)
                }}
              >
                {rows.map(({ hit, card }) => {
                  const saved = known.get(hit.id)
                  return (
                    <ListView.Item id={hit.id} key={hit.id} textValue={card.name}>
                      <ListView.ItemContent>
                        {selected && (
                          <Checkbox
                            aria-label={'Выбрать ' + card.name}
                            isSelected={selected.has(hit.id)}
                            onChange={(value) => toggle(hit.id, value)}
                          >
                            <Checkbox.Content>
                              <Checkbox.Control>
                                <Checkbox.Indicator />
                              </Checkbox.Control>
                            </Checkbox.Content>
                          </Checkbox>
                        )}
                        <Portrait c={card} />
                        <div className="brief">
                          <ListView.Title>
                            <ContactName
                              c={{ name: card.name, company: saved?.company || card.company }}
                            />
                          </ListView.Title>
                          <ListView.Description>
                            {hit.snippet || card.telegram || 'Участник'}
                            {hit.warning ? ' · Метка Telegram' : ''}
                          </ListView.Description>
                        </div>
                      </ListView.ItemContent>
                      <ListView.ItemAction>
                        {saved ? (
                          <span className="chat-known">
                            <Check size={14} /> В картотеке
                          </span>
                        ) : (
                          !selected && <ChevronRight size={17} />
                        )}
                      </ListView.ItemAction>
                    </ListView.Item>
                  )
                })}
              </ListView>
            </section>
          )}
          {busy && <Loading />}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!busy && (page?.next || error) && (
            <Button
              variant="ghost"
              className="link bottom"
              onPress={() => void search(mode, query, page)}
            >
              {error ? 'Повторить' : members ? 'Ещё участники' : 'Ещё сообщения'}
            </Button>
          )}
          {selected && (
            <Button
              variant="primary"
              className="primary sticky"
              isDisabled={!selected.size}
              onPress={() =>
                save(rows.filter(({ hit }) => selected.has(hit.id)).map(({ card }) => card))
              }
            >
              <UserRoundPlus size={17} />
              Сохранить выбранных · {selected.size}
            </Button>
          )}
        </>
      )}
    </>
  )
}
