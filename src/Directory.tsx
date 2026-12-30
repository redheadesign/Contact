import { Button, Input, Form } from '@heroui/react'
import { useEffect, useRef, useState } from 'react'
import { ListView, Segment, EmptyState } from '#contact-list'
import { Illustration } from './Illustration'
import {
  Search,
  SlidersHorizontal,
  X,
  Plus,
  ChevronRight,
  Check,
  UsersRound,
  Send,
  MessagesSquare,
  ArrowRight,
  UserRoundPlus,
} from 'lucide-react'
import { matches, fromProfile, normalize, type Contact, type Filters, type Group } from './model'
import { Battery, ContactName, Portrait, filterText } from './parts'
import { tg, reason, type Hit, type Page } from './api'

type Props = {
  contacts: Contact[]
  filters: Filters
  setFilters: (f: Filters) => void
  select: (c: Contact) => void
  filter: () => void
  add: () => void
  demo: () => void
  connect: () => void
  exportRows: (list: Contact[]) => void
  inDemo: boolean
}
export function Directory({
  contacts,
  filters: f,
  setFilters: set,
  select,
  filter,
  add,
  demo,
  connect,
  exportRows,
  inDemo,
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [size, more] = useState(100)
  const rows = contacts.filter((c) => matches(c, f))
  const { query, ...other } = f
  const active = !!(
    other.company ||
    other.conference ||
    other.role ||
    other.hasChannel !== undefined ||
    other.minCompleteness
  )
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  return (
    <>
      <header className="line">
        <h1>Контакты</h1>
        <Button
          variant="ghost"
          isIconOnly
          className="icon white"
          aria-label="Добавить контакт"
          onPress={add}
        >
          <Plus size={21} />
        </Button>
      </header>
      {!!contacts.length && (
        <>
          <div className="bar">
            <div className="search">
              <Search size={18} />
              <Input
                ref={input}
                placeholder="Поиск"
                aria-label="Поиск"
                value={query || ''}
                onChange={(e) => set({ ...f, query: e.target.value })}
              />
              {query && (
                <Button
                  isIconOnly
                  variant="ghost"
                  aria-label="Очистить поиск"
                  onPress={() => set({ ...f, query: '' })}
                >
                  <X size={15} />
                </Button>
              )}
            </div>
            <Button
              variant="ghost"
              className={'icon ' + (active ? 'active' : 'white')}
              aria-label="Фильтры"
              isIconOnly
              onPress={filter}
            >
              <SlidersHorizontal size={19} />
            </Button>
          </div>
          {active && (
            <div className="applied">
              <span>{filterText(other)}</span>
              <Button
                isIconOnly
                variant="ghost"
                aria-label="Сбросить фильтры"
                onPress={() => set({ query })}
              >
                <X size={15} />
              </Button>
            </div>
          )}
        </>
      )}
      {!contacts.length ? (
        <EmptyState className="start">
          <div className="people" aria-hidden>
            {['demo-1', 'demo-0', 'demo-2'].map((id) => (
              <Illustration key={id} id={id} />
            ))}
          </div>
          <h2>Кого вы встретили на конференции?</h2>
          <p>Найдите человека в общем чате или добавьте контакт вручную.</p>
          <Button variant="primary" className="primary" onPress={connect}>
            <Send size={16} />
            Подключить Telegram
          </Button>
          {!inDemo && (
            <Button variant="ghost" className="link" onPress={demo}>
              Посмотреть пример
            </Button>
          )}
        </EmptyState>
      ) : !rows.length ? (
        <EmptyState className="start">
          <Search size={30} />
          <h2>Никого не нашли</h2>
          <Button variant="ghost" className="link" onPress={() => set({})}>
            Сбросить поиск и фильтры
          </Button>
        </EmptyState>
      ) : (
        <>
          <div className="roster">
            <ListView
              aria-label="Личная картотека"
              variant="secondary"
              onAction={(id) => {
                const c = rows.find((v) => v.id === id)
                if (c) select(c)
              }}
            >
              {rows.slice(0, size).map((c) => (
                <ListView.Item id={c.id} key={c.id} textValue={c.name}>
                  <ListView.ItemContent>
                    <Portrait c={c} />
                    <div className="brief">
                      <ListView.Title>
                        <ContactName c={c} />
                      </ListView.Title>
                      <ListView.Description>
                        {[c.role, c.company].filter(Boolean).join(' · ') ||
                          c.telegram ||
                          c.conferences[0]}
                      </ListView.Description>
                    </div>
                  </ListView.ItemContent>
                  <ListView.ItemAction>
                    <Battery c={c} />
                  </ListView.ItemAction>
                </ListView.Item>
              ))}
            </ListView>
          </div>
          {size < rows.length && (
            <Button variant="ghost" className="link bottom" onPress={() => more(size + 100)}>
              Показать ещё
            </Button>
          )}
          {(!inDemo || active || query) && (
            <footer>
              <span>Найдено · {rows.length}</span>
              {!inDemo && (
                <Button variant="ghost" className="link" onPress={() => exportRows(rows)}>
                  Выгрузить JSON
                </Button>
              )}
            </footer>
          )}
        </>
      )}
    </>
  )
}

type ChatProps = {
  fromFile: () => void
  open: (p: Hit, g: Group) => void
  save: (batch: Contact[]) => void
  notify: (s: string) => void
  logout: () => void
}
export function Chats({ open, save, notify, logout, fromFile }: ChatProps) {
  const [groups, groupsSet] = useState<Group[]>([]),
    [group, choose] = useState(''),
    [term, termSet] = useState('')
  const [query, querySet] = useState(''),
    [mode, modeSet] = useState('members')
  const [page, show] = useState<Page>(),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const [selected, select] = useState<string[]>([]),
    [mark, toggle] = useState(false)
  const picked = groups.find((g) => g.id === group)
  const shown = groups.filter((g) => normalize(g.title).includes(normalize(term)))
  const reset = () => {
    show(undefined)
    select([])
    toggle(false)
    fail('')
  }
  async function loadGroups() {
    wait(true)
    fail('')
    try {
      groupsSet(await tg<Group[]>('groups'))
    } catch (e) {
      fail(reason(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void loadGroups()
  }, [])
  async function search(cursor = '') {
    if (!group || !query.trim() || busy) return
    if (!cursor) reset()
    wait(true)
    try {
      const data = await tg<Page>('search', { chatId: group, query: query.trim(), mode, cursor })
      if (cursor && page) {
        const previous = new Set(page.items.map((v) => v.id))
        data.items = [...page.items, ...data.items.filter((v) => !previous.has(v.id))]
      }
      show(data)
    } catch (e) {
      fail(reason(e))
    } finally {
      wait(false)
    }
  }
  const chooseIds = (id: string) =>
    select(selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id])
  return (
    <>
      <header className="line">
        <h1>Telegram</h1>
        <div className="line">
          <Button variant="ghost" className="link" onPress={fromFile}>
            Из файла
          </Button>
          <Button variant="ghost" className="link" onPress={logout}>
            Отключить
          </Button>
        </div>
      </header>
      {!picked ? (
        <>
          <div className="search">
            <Search size={18} />
            <Input
              value={term}
              onChange={(e) => termSet(e.target.value)}
              placeholder="Найти чат конференции"
              aria-label="Найти чат конференции"
            />
          </div>
          {!!shown.length && (
            <section className="roster">
              {shown.map((g) => (
                <Button
                  variant="ghost"
                  key={g.id}
                  className="option"
                  onPress={() => {
                    choose(g.id)
                    reset()
                  }}
                >
                  <UsersRound size={19} />
                  <span>{g.title}</span>
                  <ChevronRight size={16} />
                </Button>
              ))}
            </section>
          )}
          {!shown.length && !busy && (
            <div className="start">
              <h2>Нет доступных групп</h2>
              <Button variant="ghost" className="link" onPress={() => void loadGroups()}>
                Обновить список
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="line">
            <Button
              variant="ghost"
              className="link back"
              isDisabled={busy}
              onPress={() => {
                choose('')
                querySet('')
                reset()
              }}
            >
              ‹ {picked.title}
            </Button>
            {page?.items.length ? (
              <Button
                variant="ghost"
                className="link"
                onPress={() => {
                  toggle(!mark)
                  select([])
                }}
              >
                {mark ? 'Отмена' : 'Выбрать'}
              </Button>
            ) : null}
          </div>
          <Segment
            className="view-tabs"
            aria-label="Где искать"
            isDisabled={busy}
            selectedKey={mode}
            onSelectionChange={(id) => {
              modeSet(id === 'messages' ? 'messages' : 'members')
              reset()
            }}
          >
            <Segment.Item id="members">Участники</Segment.Item>
            <Segment.Item id="messages">Сообщения</Segment.Item>
          </Segment>
          <Form
            className="bar"
            onSubmit={(e) => {
              e.preventDefault()
              void search()
            }}
          >
            <div className="search">
              <Search size={18} />
              <Input
                disabled={busy}
                autoFocus
                value={query}
                maxLength={128}
                placeholder={mode === 'members' ? 'Имя или @username' : 'Например, ищем дизайнера'}
                onChange={(e) => {
                  querySet(e.target.value)
                  reset()
                }}
              />
            </div>
            <Button
              type="submit"
              variant="ghost"
              isIconOnly
              className="icon active"
              aria-label="Искать"
              isDisabled={busy || !query.trim()}
            >
              <ArrowRight size={18} />
            </Button>
          </Form>
          {!page && !busy && !error && (
            <div className="start">
              {mode === 'members' ? <UsersRound /> : <MessagesSquare />}
              <p>
                {mode === 'members'
                  ? 'Найдите участника по имени, даже если он ничего не писал.'
                  : 'Введите фразу, чтобы увидеть сообщения и их авторов.'}
              </p>
            </div>
          )}
          {page && (
            <>
              {page.limited && (
                <p className="muted">
                  {page.next
                    ? 'Доступны следующие сообщения.'
                    : 'Telegram показывает часть результатов. Уточните запрос.'}
                </p>
              )}
              {!page.items.length && <p className="muted">Совпадений нет.</p>}
              <div className="roster">
                {page.items.map((p) => {
                  const c = fromProfile(p, picked.title)
                  return (
                    <Button
                      variant="ghost"
                      className="chatrow"
                      key={p.id}
                      onPress={() => (mark ? chooseIds(p.id) : open(p, picked))}
                    >
                      <Portrait c={c} />
                      <span className="brief">
                        <strong>
                          <ContactName c={c} />
                        </strong>
                        <small>
                          {p.snippet || (p.username ? '@' + p.username : 'Участник')}
                          {p.warning ? ' · Метка Telegram' : ''}
                        </small>
                      </span>
                      {mark ? (
                        <span className={'tick ' + (selected.includes(p.id) ? 'picked' : '')}>
                          {selected.includes(p.id) && <Check size={15} />}
                        </span>
                      ) : (
                        <ChevronRight size={17} />
                      )}
                    </Button>
                  )
                })}
              </div>
              {page.next && (
                <Button
                  variant="ghost"
                  className="link bottom"
                  isDisabled={busy}
                  onPress={() => void search(page.next)}
                >
                  Ещё сообщения
                </Button>
              )}
              {mark && (
                <Button
                  variant="primary"
                  className="primary sticky"
                  onPress={() => {
                    const batch = page.items
                      .filter((p) => selected.includes(p.id))
                      .map((p) => fromProfile(p, picked.title))
                    if (batch.length) save(batch)
                    else notify('Выберите людей в списке.')
                  }}
                >
                  <UserRoundPlus size={17} />
                  Сохранить выбранных · {selected.length}
                </Button>
              )}
            </>
          )}
        </>
      )}
      {busy && (
        <p role="status" className="muted">
          Загрузка…
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </>
  )
}
