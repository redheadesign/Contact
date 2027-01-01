import { Button } from './Kit'
import { Input } from '@heroui/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ListView, EmptyState } from '#contact-list'
import { Camera, Download, Search, SlidersHorizontal, X, Plus } from 'lucide-react'
import { hasFilters, type Contact, type Filters } from './model'
import { matchesIndexed, type ContactIndex } from './insights'
import { QuickFilters, quickOptions } from './Analysis'
import { companyBrand } from './companies'
import { BatterySort, orderByBattery, type BatteryOrder } from './BatterySort'
import { Battery, ContactName, Portrait, filterText } from './parts'

// The detail and the list always use the same result set, including after a
// company correction, an archive operation or a change of sort order.
export function useDirectory(contacts: Contact[], filters: Filters, index: ContactIndex) {
  const [size, more] = useState(100)
  const [order, sort] = useState<BatteryOrder>('original')
  const [selected, select] = useState<string>()
  const rows = useMemo(() => {
    const matches = contacts.filter(c => matchesIndexed(c, filters, index.byId.get(c.id)!))
    return orderByBattery(matches, order)
  }, [contacts, filters, index, order])
  const visible = useMemo(() => rows.slice(0, size), [rows, size])
  const focused = visible.find(c => c.id === selected) ?? visible[0]
  return { rows, visible, focused, select, more, order, sort }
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
  const { rows, visible, focused, order, sort, more } = directory
  const { query, ...other } = f
  const filtered = hasFilters(f)
  // Keep one-tap choices in place while switching. A compound filter still
  // has its own summary, so no extra criteria can be cleared accidentally.
  const shortcuts = inDemo ? [] : quickOptions(index)
  const selected = shortcuts.find(({kind, value}) =>
    f[kind] === value && !hasFilters({ ...f, [kind]: undefined }))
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
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [f, order])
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
                    scroll.current?.querySelector<HTMLElement>('.list-view__item')?.focus()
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
          <Search size={24} />
          <h2>Никого не нашли</h2>
          <Button variant="ghost" className="link" onPress={() => { set({}); input.current?.focus() }}>
            {query ? filtered ? 'Сбросить поиск и фильтры' : 'Очистить запрос' : 'Показать всех'}
          </Button>
        </EmptyState>
      ) : (
        <>
          <div className="directory-scroll" ref={scroll} onKeyDownCapture={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
            const item = (event.target as Element).closest('.list-view__item')
            if (!item || !scroll.current) return
            const items = Array.from(scroll.current.querySelectorAll<HTMLElement>('.list-view__item'))
            const pos = items.indexOf(item as HTMLElement)
            const target = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : pos + (event.key === 'ArrowDown' ? 1 : -1)
            if (!items[target] || !visible[target]) return
            event.preventDefault()
            event.stopPropagation()
            items[target].focus({ preventScroll: true })
            items[target].scrollIntoView({ block: 'nearest' })
            select(visible[target])
          }}>
            <div className="roster">
              <ListView aria-label="Личная картотека" variant="secondary" onAction={id => {
                const c = visible.find(v => v.id === id)
                if (c) select(c)
              }}>
                {visible.map(c => {
                  const insight = index.byId.get(c.id)!
                  const {company, role} = insight
                  const brand = company && companyBrand(company)
                  const inName = (text: string) => c.name.toLowerCase().includes(text.toLowerCase())
                  const work = [
                    role && !inName(role) && role,
                    company && !inName(company) && !(role && brand && (brand.mark || brand.icon)) && company,
                  ].filter(Boolean).join(', ')
                  return (
                    <ListView.Item id={c.id} key={c.id} textValue={c.name}>
                      <ListView.ItemContent>
                        <Portrait c={c} />
                        <div className="brief" title={inDemo ? undefined : status(c)} aria-current={active && c.id === focused?.id || undefined}>
                          <ListView.Title><ContactName c={{ ...c, company }} /></ListView.Title>
                          <ListView.Description>
                            {work ||
                              (insight.review && 'Нужно проверить') || c.telegram || c.conferences[0]}
                          </ListView.Description>
                        </div>
                      </ListView.ItemContent>
                      <ListView.ItemAction>
                        <span className="charge">
                          <Battery c={c} />
                        </span>
                      </ListView.ItemAction>
                    </ListView.Item>
                  )
                })}
              </ListView>
            </div>
            {visible.length < rows.length && (
              <Button variant="ghost" className="link bottom" onPress={() => more(n => n + 100)}>Показать ещё</Button>
            )}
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
