import { Button } from './Kit'
import { Input } from '@heroui/react'
import { EmptyState, Segment } from '#contact-list'
import { ArchiveRestore, Search, X } from 'lucide-react'
import { EmptyArt } from './EmptyArt'
import { useLayoutEffect, useRef, useState } from 'react'
import { keyFor, matches, type Contact, type Review } from './model'
import { ContactName, Portrait } from './parts'
import { archiveLabels } from './review'
import './archive.css'

type Scope = 'all' | 'auto' | 'personal'
const page = 30
// Return to the same contact after inspecting a profile. No state persists across vaults.
const positions = new WeakMap<Contact[], { query: string; scope: Scope; limit: number; top: number }>()

export function ArchiveList({ cards, reviews, select, restore, busy }: {
  cards: Contact[]
  reviews: Record<string, Review>
  select: (c: Contact) => void
  restore: (c: Contact) => void
  busy: boolean
}) {
  const [query, search] = useState(() => positions.get(cards)?.query || '')
  const [limit, setLimit] = useState(() => positions.get(cards)?.limit || page)
  const [scope, setScope] = useState<Scope>(() => positions.get(cards)?.scope || 'all')
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const saved = positions.get(cards)
    if (saved && scroll.current) scroll.current.scrollTop = saved.top
    positions.delete(cards)
  }, [cards])
  if (!cards.length) return <EmptyState className="archive-empty">
    <EmptyArt name="archive" /><h2>Архив пуст</h2>
  </EmptyState>

  const rows = cards.filter(c => {
    const reason = reviews[keyFor(c)].archived
    if (scope === 'auto' && reason !== 'empty' && reason !== 'deleted') return false
    if (scope === 'personal' && reason !== 'personal') return false
    return !query || matches(c, { query })
  }).sort((a,b) => (reviews[keyFor(b)].archivedAt || '').localeCompare(reviews[keyFor(a)].archivedAt || ''))

  function filter(value: string, category = scope) {
    search(value)
    setScope(category)
    setLimit(page)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  return <div className="archive-list">
    <div className="search"><Search size={17} />
      <Input autoFocus aria-label="Поиск в архиве" placeholder="Поиск в архиве" value={query}
        onChange={event => filter(event.target.value)} />
      {query && <Button isIconOnly variant="ghost" size="sm" aria-label="Очистить поиск в архиве"
        onPress={() => filter('')}><X size={15} /></Button>}
    </div>
    <Segment className="contact-segment archive-tabs" aria-label="Раздел архива"
      selectedKey={scope} onSelectionChange={key => filter(query, key as Scope)}>
      <Segment.Item id="all">Все</Segment.Item>
      <Segment.Item id="auto">Автоматически</Segment.Item>
      <Segment.Item id="personal">Личное</Segment.Item>
    </Segment>
    <div ref={scroll} className="archive-results">
      {!rows.length ? (
        <EmptyState className="archive-empty">
          <EmptyArt name="search" /><h2>Никого не нашли</h2>
          <Button variant="ghost" className="link" onPress={() => filter('', 'all')}>Показать всех</Button>
        </EmptyState>
      ) : (
        <>
          <div className="archive-count" role="status">Найдено {rows.length.toLocaleString('ru-RU')}</div>
          {rows.slice(0,limit).map(c => (
            <div key={c.id} className="archive-row">
              <Button variant="ghost" className="archive-profile" aria-label={'Открыть ' + c.name}
                onPress={() => {
                  positions.set(cards, { query, limit, scope, top: scroll.current?.scrollTop || 0 })
                  select(c)
                }}>
                <Portrait c={c} />
                <span className="brief"><ContactName c={c} />
                  <small>{archiveLabels[reviews[keyFor(c)].archived!]}</small>
                </span>
              </Button>
              <Button variant="secondary" className="archive-restore" isDisabled={busy}
                aria-label={'Вернуть ' + c.name} title="Вернуть в контакты" onPress={() => restore(c)}>
                <ArchiveRestore size={16}/> <span>Вернуть</span>
              </Button>
            </div>
          ))}
          {rows.length > limit && <Button variant="ghost" className="link" onPress={() => setLimit(limit + page)}>Показать ещё</Button>}
        </>
      )}
    </div>
    <small>Архив скрыт из поиска, рекомендаций и выгрузок.</small>
  </div>
}
