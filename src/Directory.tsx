import { Button, Input } from '@heroui/react'
import { useEffect, useRef, useState } from 'react'
import { ListView, EmptyState } from '#contact-list'
import { Illustration } from './Illustration'
import { Search, SlidersHorizontal, X, Plus, Send } from 'lucide-react'
import { matches, type Contact, type Filters } from './model'
import { Battery, ContactName, Portrait, filterText } from './parts'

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
