import { useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Button, Card, Input, Spinner } from '@heroui/react'
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  FileUp,
  QrCode,
  Search,
  Send,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react'
import { reason } from './api'
import { empty, normalize, type Contact } from './model'
import { Portrait } from './parts'
import './desktop-source.css'

type Author = { id: string; name: string; post?: string }
type Group = { id: string; title: string; public: boolean; authors: Author[] }
export type DesktopSelection = { cards: Contact[]; posts: Record<string, string> }

type Props = {
  contacts: Contact[]
  direct: () => void
  connected: boolean
  preview: (selection: DesktopSelection) => void
  save: (selection: DesktopSelection) => void
}

function selection(group: Group, authors: Author[]): DesktopSelection {
  const posts: Record<string, string> = {}
  const cards = authors.map(({ id, name, post }) => {
    if (post) posts[id] = 'post:' + group.id + ':' + post
    return {
      ...empty(),
      tgId: id,
      name,
      source: 'Telegram Desktop',
      conferences: [group.title],
      exportable: false,
      channelSource: 'Не проверен',
    }
  })
  return { cards, posts }
}

export function DesktopSource({ contacts, direct, connected, preview, save }: Props) {
  const [groups, setGroups] = useState<Group[]>([])
  const [selectedGroup, setGroup] = useState<Group>()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(60)
  const [marked, setMarked] = useState<Set<string>>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const saved = useMemo(() => new Set(contacts.map((c) => c.tgId)), [contacts])
  const needle = normalize(query)
  const authors = useMemo(() => {
    const list = selectedGroup?.authors || []
    return needle ? list.filter((a) => normalize(a.name).includes(needle)) : list
  }, [selectedGroup, needle])

  function show(group?: Group) {
    setGroup(group)
    setQuery('')
    setLimit(60)
    setMarked(undefined)
    fail('')
  }
  async function pick() {
    if (busy) return
    wait(true)
    fail('')
    try {
      const file = await invoke<Group[] | null>('desktop_export')
      if (!file) return
      if (!file.length) return fail('В файле нет авторов групп. Попробуйте выгрузку закрытой группы.')
      setGroups(file)
      show(file.length === 1 ? file[0] : undefined)
    } catch (e) {
      fail(reason(e))
    } finally {
      wait(false)
    }
  }
  function toggle(id: string) {
    const next = new Set(marked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setMarked(next)
  }
  function back() {
    if (!selectedGroup || groups.length === 1) setGroups([])
    show()
  }

  if (!groups.length)
    return (
      <Card className="connect desktop-connect">
        <div className="desktop-symbol">
          <Send size={24} />
        </div>
        <h2>Telegram Desktop</h2>
        <p className="muted">Найдите авторов сообщений в выгрузке группы без повторного входа и ключей API.</p>
        <div className="desktop-guide">
          <p>Откройте группу в Telegram на компьютере.</p>
          <p>Выберите «⋯» → «Экспорт истории чата» → JSON. Медиа можно отключить.</p>
          <p>
            <span>
              Откройте здесь файл <b>result.json</b>.
            </span>
          </p>
        </div>
        <Button
          variant="primary"
          className="primary"
          fullWidth
          isDisabled={busy}
          onPress={() => void pick()}
        >
          {busy ? (
            <>
              <Spinner size="sm" />
              Читаем файл…
            </>
          ) : (
            <>
              <FileUp size={17} />
              Выбрать файл JSON
            </>
          )}
        </Button>
        <Button
          variant="ghost"
          className="link"
          isDisabled={busy}
          onPress={() => {
            fail('')
            void invoke('link', { target: 'desktop' }).catch(() =>
              fail('Не удалось открыть Telegram Desktop. Запустите его вручную.'),
            )
          }}
        >
          Открыть Telegram Desktop <ArrowUpRight size={14} />
        </Button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <Button variant="ghost" className="link desktop-direct" isDisabled={busy} onPress={direct}>
          {connected ? (
            <>
              <ChevronLeft size={16} />К моим чатам
            </>
          ) : (
            <>
              <QrCode size={16} />
              Войти по QR-коду
            </>
          )}
        </Button>
      </Card>
    )

  const label = selectedGroup ? 'Найти автора' : 'Найти группу'
  const filteredGroups = selectedGroup ? [] : groups.filter((g) => normalize(g.title).includes(needle))
  const count = selectedGroup ? authors.length : filteredGroups.length
  return (
    <>
      <header className="line">
        <Button variant="ghost" className="link back" onPress={back}>
          <ChevronLeft size={16} />
          {selectedGroup && groups.length > 1 ? 'Все группы' : 'Другой файл'}
        </Button>
        {selectedGroup && (
          <Button
            variant="ghost"
            className="link"
            onPress={() => setMarked(marked ? undefined : new Set())}
          >
            {marked ? 'Отмена' : 'Выбрать'}
          </Button>
        )}
      </header>
      <div className="desktop-title">
        <h1>{selectedGroup?.title || 'Группы'}</h1>
        <small>
          {selectedGroup ? 'Авторы сообщений' : 'Группы в файле'} · {count}
        </small>
      </div>
      {selectedGroup?.public && (
        <p className="muted">В публичных группах Telegram может выгрузить только ваши сообщения.</p>
      )}
      <div className="search">
        <Search size={18} />
        <Input
          aria-label={label}
          placeholder={label}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setLimit(60)
          }}
        />
      </div>
      {count === 0 ? (
        <p className="muted">Совпадений нет.</p>
      ) : (
        <section className="roster desktop-roster">
          {selectedGroup
            ? authors.slice(0, limit).map((a) => (
                <Button
                  key={a.id}
                  variant="ghost"
                  className="chatrow"
                  aria-pressed={marked ? marked.has(a.id) : undefined}
                  onPress={() => (marked ? toggle(a.id) : preview(selection(selectedGroup, [a])))}
                >
                  <Portrait c={a} />
                  <span className="brief">
                    <strong>{a.name}</strong>
                    <small>
                      {saved.has(a.id)
                        ? 'В картотеке'
                        : a.post
                          ? 'Перейти к сообщению'
                          : 'Автор сообщения'}
                    </small>
                  </span>
                  {marked ? (
                    <span className={'tick ' + (marked.has(a.id) ? 'picked' : '')}>
                      {marked.has(a.id) && <Check size={15} />}
                    </span>
                  ) : (
                    <ChevronRight size={17} />
                  )}
                </Button>
              ))
            : filteredGroups.slice(0, limit).map((g, i) => (
                <Button key={g.id + ':' + i} variant="ghost" className="option" onPress={() => show(g)}>
                  <UsersRound size={19} />
                  <span>
                    {g.title}
                    <small>Авторов · {g.authors.length}</small>
                  </span>
                  <ChevronRight size={16} />
                </Button>
              ))}
        </section>
      )}
      {count > limit && (
        <Button variant="ghost" className="link bottom" onPress={() => setLimit(limit + 60)}>
          Показать ещё
        </Button>
      )}
      {selectedGroup && marked && (
        <Button
          variant="primary"
          className="primary sticky"
          isDisabled={!marked.size}
          onPress={() => {
            const chosen = selectedGroup.authors.filter((a) => marked.has(a.id))
            if (chosen.length) save(selection(selectedGroup, chosen))
            setMarked(undefined)
          }}
        >
          <UserRoundPlus size={17} />
          Сохранить выбранных · {marked.size}
        </Button>
      )}
    </>
  )
}
