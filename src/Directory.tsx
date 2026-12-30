import { Button, Input } from '@heroui/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ListView, EmptyState } from '#contact-list'
import { Illustration } from './Illustration'
import { Archive, ScanSearch, Search, SlidersHorizontal, X, Plus, Send, Sparkles } from 'lucide-react'
import { type Contact, type Filters } from './model'
import { matchesIndexed, type ContactIndex } from './insights'
import { QuickFilters } from './Analysis'
import { BatterySort, orderByBattery, type BatteryOrder } from './BatterySort'
import { Battery, ContactName, Portrait, filterText } from './parts'

type Props = {
  contacts: Contact[]
  filters: Filters
  setFilters: (f: Filters) => void
  select: (c: Contact) => void
  askCodex: () => void
  analyze: () => void
  archive: () => void
  archiveSize: number
  status: (c: Contact) => string
  filter: () => void
  add: () => void
  demo: () => void
  connect: () => void
  exportRows: (list: Contact[]) => void
  inDemo: boolean
  index: ContactIndex
  inspect: () => void
  fetchPhotos?: () => void
}
export function Directory({
  contacts,
  filters: f,
  setFilters: set,
  select,
  askCodex,
  analyze,
  archive,
  archiveSize,
  status,
  filter,
  add,
  demo,
  connect,
  exportRows,
  inDemo,
  index,
  inspect,
  fetchPhotos,
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [size, more] = useState(100)
  const [order, setOrder] = useState<BatteryOrder>('original')
  const rows = useMemo(() => {
    const matches = contacts.filter((c) => matchesIndexed(c, f, index.byId.get(c.id)!))
    return orderByBattery(matches, order)
  }, [contacts, f, index, order])
  const { query, ...other } = f
  const active = !!(
    other.insight || other.company ||
    other.conference ||
    other.role ||
    other.hasChannel !== undefined ||
    other.minCompleteness
  )
  const archiveButton = !inDemo && (
    <Button
      variant="ghost"
      className="directory-pill directory-archive"
      aria-label="Архив"
      aria-description={`Контактов в архиве — ${archiveSize}`}
      onPress={archive}
    >
      <Archive size={16} aria-hidden />
      <span>Архив</span>
      <b title={`Архив · ${archiveSize}`}>{archiveSize.toLocaleString('ru-RU')}</b>
    </Button>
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
      <header className="line directory-header">
        <h1>Контакты</h1>
        {!inDemo && (
          <div className="directory-actions">
            <Button variant="ghost" className="directory-pill ask-codex" onPress={askCodex}>
              <Sparkles size={17} aria-hidden />
              Спросить Codex
            </Button>
            {contacts.length ? (
              <Button variant="ghost" className="directory-pill" onPress={analyze}>
                <ScanSearch size={17} aria-hidden />
                Проанализировать всё
              </Button>
            ) : archiveButton}
          </div>
        )}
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
          <div className="bar directory-bar">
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
            <BatterySort order={order} onChange={setOrder} />
            <Button
              variant="ghost"
              className={'icon ' + (active ? 'active' : 'white')}
              aria-label="Фильтры"
              isIconOnly
              onPress={filter}
            >
              <SlidersHorizontal size={19} />
            </Button>
            {archiveButton}
          </div>
          {!inDemo && <QuickFilters index={index} filters={f} choose={set} inspect={inspect} />}
          {!inDemo && fetchPhotos && !active && !query && (
            <div className="photo-update">
              <span>В картотеке пока нет фото из Telegram</span>
              <Button className="link" variant="ghost" onPress={fetchPhotos}>Загрузить фото</Button>
            </div>
          )}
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
              {rows.slice(0, size).map((c) => {
                const insight = index.byId.get(c.id)!
                const company = insight.company || c.company
                const hint = !c.company && company ? 'Возможно, ' + company : company
                return (
                <ListView.Item id={c.id} key={c.id} textValue={c.name}>
                  <ListView.ItemContent>
                    <Portrait c={c} />
                    <div className="brief">
                      <ListView.Title>
                        <ContactName c={{...c, company}} />
                      </ListView.Title>
                      <ListView.Description>
                        {[insight.role || c.role, hint].filter(Boolean).join(' · ') ||
                          (insight.review && 'Проверить компанию') ||
                          c.telegram ||
                          c.conferences[0]}
                      </ListView.Description>
                    </div>
                  </ListView.ItemContent>
                  <ListView.ItemAction>
                    {!inDemo && <span className="directory-status">{status(c)}</span>}
                    <Battery c={c} />
                  </ListView.ItemAction>
                </ListView.Item>
              )})}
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
