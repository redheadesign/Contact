import { Button } from './Kit'
import { Input } from '@heroui/react'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ListView, EmptyState } from '#contact-list'
import { Camera, Download, Search, SlidersHorizontal, X, Plus } from 'lucide-react'
import { EmptyArt } from './EmptyArt'
import { hasFilters, type Contact, type Filters } from './model'
import { directorySearch, type ContactIndex } from './insights'
import { QuickFilters, quickOptions } from './Analysis'
import { companyBrand } from './companies'
import { companyBadge } from './evidence'
import { BatterySort, orderByBattery, type BatteryOrder } from './BatterySort'
import { Battery, ContactName, Portrait, filterText } from './parts'

// The detail and the list always use the same result set, including after a
// company correction, an archive operation or a change of sort order.
export function useDirectory(contacts: Contact[], filters: Filters, index: ContactIndex) {
  const [order, sort] = useState<BatteryOrder>('original')
  const [selected, select] = useState<string>()
  const search = useMemo(() => directorySearch(index), [index])
  const sorted = useMemo(() => orderByBattery(contacts, order), [contacts, order])
  const rows = useMemo(() => search(sorted, filters), [sorted, filters, search])
  const focused = rows.find(c => c.id === selected) ?? rows[0]
  return { rows, focused, select, order, sort }
}

type Props = {
  directory: ReturnType<typeof useDirectory>
  filters: Filters
  setFilters: (f: Filters) => void
  select: (c: Contact) => void
  status: (c: Contact) => string
  filter: () => void
  add: () => void
  exportRows: (list: Contact[]) => void
  inDemo: boolean
  index: ContactIndex
  fetchPhotos?: () => void
  active: boolean
  scope?: string
  resetScope?: () => void
}
export function Directory({
  directory, filters: f, setFilters: set, select, status, filter, add,
  exportRows, inDemo, index, fetchPhotos, active, scope, resetScope,
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const moving = useRef(false)
  const { rows, focused, order, sort } = directory
  const hasRows = rows.length > 0
  const { query, ...other } = f
  const filtered = hasFilters(f)
  // Keep one-tap choices in place while switching. A compound filter still
  // has its own summary, so no extra criteria can be cleared accidentally.
  const shortcuts = useMemo(() => inDemo ? [] : quickOptions(index), [inDemo, index])
  const selected = shortcuts.find(({kind, value}) =>
    f[kind] === value && !hasFilters({ ...f, [kind]: undefined }))
  // The virtualizer can reuse the focused element without a new focus event,
  // e.g. ArrowUp immediately after End. Recheck on keyup in that case.
  function followFocus(element: EventTarget) {
    if (!moving.current || !(element instanceof HTMLElement) || !element.matches('.list-view__item')) return
    moving.current = false
    const contact = rows.find(c => c.id === element.dataset.key)
    if (contact && (!active || contact !== focused)) select(contact)
  }
  function focusFirst() {
    const list = scroll.current?.querySelector<HTMLElement>('.directory-scroll')
    if (!list || !rows.length) return
    const focus = () => {
      if (document.activeElement !== input.current) return
      const first = list.querySelector<HTMLElement>('[data-key="' + CSS.escape(rows[0].id) + '"]')
      if (!first) return false
      moving.current = true
      first.focus()
      return true
    }
    if (focus() === false) {
      list.scrollTop = 0
      requestAnimationFrame(focus)
    }
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useLayoutEffect(() => {
    // The virtualizer may restore its previous anchor in a layout effect.
    // A new result set starts with the first contact, even from the last row.
    const list = scroll.current?.querySelector('.directory-scroll')
    if (!list) return
    list.scrollTop = 0
    const frame = requestAnimationFrame(() => { list.scrollTop = 0 })
    return () => cancelAnimationFrame(frame)
  }, [f, order])
  useEffect(() => {
    const list = scroll.current?.querySelector<HTMLElement>('.directory-scroll')
    if (!list) return
    let height = list.clientHeight
    const observer = new ResizeObserver(() => {
      const previous = height
      height = list.clientHeight
      if (height >= previous) return
      const focused = list.querySelector('.list-view__item:focus-visible')
      if (!focused) return
      const y = focused.getBoundingClientRect().top - list.getBoundingClientRect().top
      if (y >= 0 && y < previous) focused.scrollIntoView({ block: 'nearest' })
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [hasRows])
  return (
    <section className="directory" aria-label="Контакты">
      <header className="directory-header">
        <h1 title={scope}>{scope || 'Контакты'}</h1>
        {scope && <Button variant="ghost" className="icon" isIconOnly title="Все контакты"
          aria-label="Все контакты" onPress={resetScope}><X size={17} /></Button>}
        {fetchPhotos && <Button variant="ghost" className="icon" isIconOnly title="Загрузить фото"
          aria-label="Загрузить фото" onPress={fetchPhotos}><Camera size={19} /></Button>}
        <Button variant="ghost" isIconOnly className="icon create-contact" title="Добавить контакт"
          aria-label="Добавить контакт" onPress={add}><Plus size={21} /></Button>
      </header>
      {!!index.byId.size && (
        <>
          <div className="directory-bar">
            <div className="search">
              <Search size={17} />
              <Input ref={input} placeholder="Поиск" aria-label="Поиск" aria-keyshortcuts="Control+k Meta+k"
                value={query || ''} onChange={e => set({ ...f, query: e.target.value })}
                onKeyDown={e => {
                  if (e.key === 'Enter' && focused) select(focused)
                  if (e.key === 'ArrowDown' && rows.length) {
                    e.preventDefault()
                    focusFirst()
                  }
                  if (e.key === 'Escape' && query) {
                    e.preventDefault()
                    e.stopPropagation()
                    set({ ...f, query: '' })
                  }
                }} />
              {query && <Button isIconOnly variant="ghost" aria-label="Очистить поиск"
                onPress={() => { set({ ...f, query: '' }); input.current?.focus() }}><X size={15} /></Button>}
            </div>
            <BatterySort order={order} onChange={value => {
              sort(value)
              directory.select(undefined)
            }} />
            <Button variant="ghost" className={'icon' + (filtered ? ' active' : '')}
              aria-label="Фильтры" title="Фильтры" isIconOnly onPress={filter}>
              <SlidersHorizontal size={18} />
            </Button>
          </div>
          {filtered && !selected ? (
            <div className="applied">
              <span title={filterText(other)}>{filterText(other)}</span>
              <Button isIconOnly variant="ghost" aria-label="Сбросить фильтры" onPress={() => set({ query })}>
                <X size={15} />
              </Button>
            </div>
          ) : <QuickFilters items={shortcuts} selected={selected} query={query} choose={set} />}
        </>
      )}
      {!index.byId.size ? null : !rows.length ? (
        <EmptyState className="directory-empty">
          <EmptyArt name="search" />
          <h2>Никого не нашли</h2>
          <Button variant="ghost" className="link" onPress={() => { set({}); input.current?.focus() }}>
            {query ? filtered ? 'Сбросить поиск и фильтры' : 'Очистить запрос' : 'Показать всех'}
          </Button>
        </EmptyState>
      ) : (
        <>
          <div className="roster" ref={scroll}
            onPointerDownCapture={() => { moving.current = false }}
            onKeyDownCapture={e => {
              moving.current = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)
            }}
            onFocusCapture={e => followFocus(e.target)}
            onKeyUpCapture={e => followFocus(e.target)}>
            <CurrentContact.Provider value={active ? focused?.id : undefined}>
              <Roster rows={rows} index={index} inDemo={inDemo} select={select} status={status} />
            </CurrentContact.Provider>
          </div>
          <footer>
            <span aria-live="polite">{filtered || query ? 'Найдено' : 'Всего'} {rows.length.toLocaleString('ru-RU')}</span>
            {!inDemo && scope !== 'В архиве' && <Button variant="ghost" className="link" aria-label="Выгрузить JSON"
              onPress={() => exportRows(rows)}><Download size={15} /> JSON</Button>}
          </footer>
        </>
      )}
    </section>
  )
}

// The collection only changes with the results. Moving the selection updates
// aria-current without rebuilding the portraits, meters or React Aria items.
const CurrentContact = createContext<string | undefined>(undefined)
function Brief({ id, title, children }: { id: string; title?: string; children: ReactNode }) {
  const active = useContext(CurrentContact) === id
  return <div className="brief" title={title} aria-current={active || undefined}>{children}</div>
}

function Roster({ rows, index, inDemo, select, status }:
  Pick<Props, 'select' | 'status' | 'index' | 'inDemo'> & { rows: Contact[] }) {
  const action = useRef(select)
  useLayoutEffect(() => { action.current = select }, [select])
  return useMemo(() => (
    <ListView virtualized rowHeight={68} className="directory-scroll" aria-label="Личная картотека"
      variant="secondary" items={rows} dependencies={[index, inDemo, status]}
      onAction={id => {
        const c = rows.find(v => v.id === id)
        if (c) action.current(c)
      }}>
      {c => (
        <ListView.Item id={c.id} key={c.id} textValue={c.name}>
          <RowContent c={c} index={index} inDemo={inDemo} status={status} />
        </ListView.Item>
      )}
    </ListView>
  ), [rows, index, inDemo, status])
}

function RowContent({ c, index, inDemo, status }: Pick<Props, 'index'|'inDemo'|'status'> & { c: Contact }) {
  const insight = index.byId.get(c.id)!
  const {role} = insight
  const company = companyBadge(insight)
  const brand = company && companyBrand(company)
  const inName = (text: string) => c.name.toLowerCase().includes(text.toLowerCase())
  const work = [
    role && !inName(role) && role,
    company && !inName(company) && !(role && brand && (brand.mark || brand.icon)) && company,
  ].filter(Boolean).join(', ')
  return <>
    <ListView.ItemContent>
      <Portrait c={c} />
      <Brief id={c.id} title={inDemo ? undefined : status(c)}>
        <ListView.Title><ContactName c={{ ...c, company }} /></ListView.Title>
        <ListView.Description>
          {work ||
            (insight.review && 'Нужно проверить') || c.telegram || c.conferences[0]}
        </ListView.Description>
      </Brief>
    </ListView.ItemContent>
    <ListView.ItemAction>
      <span className="charge">
        <Battery c={c} />
      </span>
    </ListView.ItemAction>
  </>
}
