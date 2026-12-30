import { useEffect, useRef, useState } from 'react'
import { ListView } from '#contact-list'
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
import { Battery, Portrait, filterText } from './parts'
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
        <button
          className="icon white"
          title="Добавить контакт"
          aria-label="Добавить контакт"
          onClick={add}
        >
          <Plus size={21} />
        </button>
      </header>
      {!!contacts.length && (
        <>
          <div className="bar">
            <div className="search">
              <Search size={18} />
              <input
                ref={input}
                placeholder="Поиск"
                aria-label="Поиск"
                value={query || ''}
                onChange={(e) => set({ ...f, query: e.target.value })}
              />
              {query && (
                <button aria-label="Очистить поиск" onClick={() => set({ ...f, query: '' })}>
                  <X size={15} />
                </button>
              )}
            </div>
            <button
              className={'icon ' + (active ? 'active' : 'white')}
              aria-label="Фильтры"
              title="Фильтры"
              onClick={filter}
            >
              <SlidersHorizontal size={19} />
            </button>
          </div>
          {active && (
            <div className="applied">
              <span>{filterText(other)}</span>
              <button aria-label="Сбросить фильтры" onClick={() => set({ query })}>
                <X size={15} />
              </button>
            </div>
          )}
        </>
      )}
      {!contacts.length ? (
        <section className="start">
          <div className="people" aria-hidden>
            {['demo-1', 'demo-0', 'demo-2'].map((id) => (
              <Illustration key={id} id={id} />
            ))}
          </div>
          <h2>Кого вы встретили на конференции?</h2>
          <p>Найдите человека в общем чате или добавьте контакт вручную.</p>
          <button className="primary" onClick={connect}>
            <Send size={16} />
            Подключить Telegram
          </button>
          {!inDemo && (
            <button className="link" onClick={demo}>
              Посмотреть пример
            </button>
          )}
        </section>
      ) : !rows.length ? (
        <div className="start">
          <Search size={30} />
          <h2>Никого не нашли</h2>
          <button className="link" onClick={() => set({})}>
            Сбросить поиск и фильтры
          </button>
        </div>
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
                      <ListView.Title>{c.name}</ListView.Title>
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
            <button className="link bottom" onClick={() => more(size + 100)}>
              Показать ещё
            </button>
          )}
          {(!inDemo || active || query) && (
            <footer>
              <span>Найдено · {rows.length}</span>
              {!inDemo && (
                <button className="link" onClick={() => exportRows(rows)}>
                  Выгрузить JSON
                </button>
              )}
            </footer>
          )}
        </>
      )}
    </>
  )
}

type ChatProps = {
  open: (p: Hit, g: Group) => void
  save: (batch: Contact[]) => void
  notify: (s: string) => void
  logout: () => void
}
export function Chats({ open, save, notify, logout }: ChatProps) {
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
        <button className="link" onClick={logout}>
          Отключить
        </button>
      </header>
      {!picked ? (
        <>
          <div className="search">
            <Search size={18} />
            <input
              value={term}
              onChange={(e) => termSet(e.target.value)}
              placeholder="Найти чат конференции"
              aria-label="Найти чат конференции"
            />
          </div>
          {!!shown.length && (
            <section className="roster">
              {shown.map((g) => (
                <button
                  key={g.id}
                  className="option"
                  onClick={() => {
                    choose(g.id)
                    reset()
                  }}
                >
                  <UsersRound size={19} />
                  <span>{g.title}</span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </section>
          )}
          {!shown.length && !busy && (
            <div className="start">
              <h2>Нет доступных групп</h2>
              <button className="link" onClick={() => void loadGroups()}>
                Обновить список
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="line">
            <button
              className="link back"
              disabled={busy}
              onClick={() => {
                choose('')
                querySet('')
                reset()
              }}
            >
              ‹ {picked.title}
            </button>
            {page?.items.length ? (
              <button
                className="link"
                onClick={() => {
                  toggle(!mark)
                  select([])
                }}
              >
                {mark ? 'Отмена' : 'Выбрать'}
              </button>
            ) : null}
          </div>
          <div className="switch">
            <button
              disabled={busy}
              className={mode === 'members' ? 'chosen' : ''}
              onClick={() => {
                modeSet('members')
                reset()
              }}
            >
              Участники
            </button>
            <button
              disabled={busy}
              className={mode === 'messages' ? 'chosen' : ''}
              onClick={() => {
                modeSet('messages')
                reset()
              }}
            >
              Сообщения
            </button>
          </div>
          <form
            className="bar"
            onSubmit={(e) => {
              e.preventDefault()
              void search()
            }}
          >
            <div className="search">
              <Search size={18} />
              <input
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
            <button className="icon active" aria-label="Искать" disabled={busy || !query.trim()}>
              <ArrowRight size={18} />
            </button>
          </form>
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
                {page.items.map((p) => (
                  <button
                    className="chatrow"
                    key={p.id}
                    onClick={() => (mark ? chooseIds(p.id) : open(p, picked))}
                  >
                    <Portrait c={fromProfile(p, picked.title)} />
                    <span className="brief">
                      <strong>{p.name}</strong>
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
                  </button>
                ))}
              </div>
              {page.next && (
                <button className="link bottom" disabled={busy} onClick={() => void search(page.next)}>
                  Ещё сообщения
                </button>
              )}
              {mark && (
                <button
                  className="primary sticky"
                  onClick={() => {
                    const batch = page.items
                      .filter((p) => selected.includes(p.id))
                      .map((p) => fromProfile(p, picked.title))
                    if (batch.length) save(batch)
                    else notify('Выберите людей в списке.')
                  }}
                >
                  <UserRoundPlus size={17} />
                  Сохранить выбранных · {selected.length}
                </button>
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
