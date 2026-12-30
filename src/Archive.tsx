import { Button, Input } from '@heroui/react'
import { Archive as Box, ArchiveRestore, Search } from 'lucide-react'
import { useState } from 'react'
import { keyFor, matches, type Contact, type Review } from './model'
import { ContactName, Portrait } from './parts'
import { archiveLabels } from './review'
import './archive.css'

export function ArchiveList({ cards, reviews, select, restore, busy }: {
  cards: Contact[]
  reviews: Record<string, Review>
  select: (c: Contact) => void
  restore: (c: Contact) => void
  busy: boolean
}) {
  const [query, search] = useState('')
  const [limit, setLimit] = useState(30)
  const [scope, setScope] = useState<'all' | 'auto' | 'personal'>('all')
  if (!cards.length) return <div className="archive-empty">
    <Box size={28} /><b>Архив пуст</b>
    <p className="muted">Здесь можно вернуть скрытые и личные контакты в картотеку.</p>
  </div>
  const rows = cards.filter(c => {
    const reason = reviews[keyFor(c)].archived
    if (scope === 'auto' && reason !== 'empty' && reason !== 'deleted') return false
    if (scope === 'personal' && reason !== 'personal') return false
    return !query || matches(c, { query })
  }).sort((a,b) => (reviews[keyFor(b)].archivedAt || '').localeCompare(reviews[keyFor(a)].archivedAt || ''))
  return <div className="archive-list">
    <div className="search"><Search size={16} />
      <Input aria-label="Поиск в архиве" placeholder="Поиск в архиве" value={query}
        onChange={event => { search(event.target.value); setLimit(30) }} />
    </div>
    <div className="archive-tabs">
      {(['all','auto','personal'] as const).map((value, i) =>
        <Button key={value} variant="ghost" aria-pressed={scope === value}
          onPress={() => { setScope(value); setLimit(30) }}>
          {['Все','Автоматически','Личное'][i]}
        </Button>)}
    </div>
    <small>Найдено · {rows.length}. Архив исключён из поиска, подборок и выгрузок.</small>
    {rows.slice(0,limit).map(c => (
      <div key={c.id} className="archive-row">
        <Button variant="ghost" className="archive-profile" onPress={() => select(c)}
          aria-label={'Открыть ' + c.name}>
          <Portrait c={c} />
          <span className="brief"><ContactName c={c} />
            <small>{archiveLabels[reviews[keyFor(c)].archived!]}</small>
          </span>
        </Button>
        <Button variant="ghost" className="link" isDisabled={busy}
          aria-label={'Вернуть ' + c.name} onPress={() => restore(c)}>
          <ArchiveRestore size={15}/> Вернуть
        </Button>
      </div>
    ))}
    {rows.length > limit && <Button variant="ghost" className="link" onPress={() => setLimit(limit + 30)}>Показать ещё</Button>}
  </div>
}
