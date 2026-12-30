import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, Checkbox, Input, ProgressBar, Spinner } from '@heroui/react'
import { invoke } from '@tauri-apps/api/core'
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, QrCode, RefreshCw, Search, Send,
  UserRoundPlus, UsersRound, X,
} from 'lucide-react'
import { EmptyState, ListView } from '#contact-list'
import { ContactName, Portrait } from './parts'
import { fromProfile, handle, normalize, type Contact, type Group } from './model'
import { reason, type Hit, type Page } from './api'
import './web-import.css'

export type WebImportProps = {
  add: () => void
  contacts: Contact[]
  save: (batch: Contact[]) => void
}

type Chat = Group & { uncertain?: boolean }
type ChatList = { state: 'login' | 'ready'; groups: Chat[]; limited?: boolean }
type Member = Pick<Hit, 'id' | 'name' | 'username'> & { chats: Set<string> }
type Roster = { members: Member[]; notices: string[] }
type Progress = { title: string; index: number; total: number }

// Keep only the information displayed in WebK until the user picks their contacts.
// Neither a display name nor a reusable username is an identity.
function mergeMembers(people: Map<string, Member>, chat: Chat, page: Omit<Page, 'next'>) {
  if (page.access === 'denied') return 'Список участников недоступен'
  for (const { id, name, username } of page.items) {
    let member = people.get(id)
    if (!member) {
      member = { id, name, username: handle(username), chats: new Set() }
      people.set(id, member)
    }
    if (!member.username) member.username = handle(username)
    member.chats.add(chat.title)
  }
  if (page.access === 'hidden') return 'Telegram скрывает часть участников'
  if (page.limited) return 'Получена только часть списка'
  if (!page.items.length) return 'Нет доступных участников'
}

export function WebImport({ contacts, save, add, direct }: WebImportProps & { direct: () => void }) {
  const [chats, setChats] = useState<ChatList>()
  const [picked, pick] = useState(new Set<string>())
  const [progress, setProgress] = useState<Progress>()
  const [roster, show] = useState<Roster>()
  const [waiting, wait] = useState(false)
  const [folder, switchFolder] = useState(false)
  const [error, fail] = useState('')
  const generation = useRef(0)
  const running = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  function cancel() {
    ++generation.current
    clearTimeout(timer.current)
    if (running.current) void invoke('telegram_web_cancel').catch(() => {})
    running.current = false
  }
  useEffect(() => cancel, [])

  async function connect() {
    if (running.current) return
    const ticket = ++generation.current
    running.current = true
    wait(true)
    switchFolder(false)
    fail('')
    setChats(undefined)
    pick(new Set())
    try {
      await invoke('telegram_web')
      if (ticket !== generation.current) return
      async function check() {
        try {
          const list = await invoke<ChatList>('telegram_web_groups')
          if (ticket !== generation.current) return
          if (list.state === 'login') {
            timer.current = window.setTimeout(check, 1200)
            return
          }
          setChats(list)
        } catch (e) {
          if (ticket !== generation.current) return
          fail(reason(e))
        }
        running.current = false
        wait(false)
      }
      void check()
    } catch (e) {
      if (ticket !== generation.current) return
      running.current = false
      fail(reason(e))
      wait(false)
    }
  }

  async function fetchPeople() {
    if (running.current || !chats) return
    const ticket = ++generation.current
    running.current = true
    const selected = chats.groups.filter((g) => picked.has(g.id))
    const people = new Map<string, Member>()
    const notices: string[] = []
    // One Telegram window navigates one selected chat at a time.
    for (const [index, group] of selected.entries()) {
      setProgress({ title: group.title, index, total: selected.length })
      try {
        const page = await invoke<Omit<Page, 'next'>>('telegram_web_members', { groupId: group.id })
        if (ticket !== generation.current) return
        const note = mergeMembers(people, group, page)
        if (note) notices.push(group.title + ' · ' + note)
      } catch (e) {
        if (ticket !== generation.current) return
        notices.push(group.title + ' · ' + reason(e))
      }
    }
    running.current = false
    setProgress(undefined)
    show({ members: [...people.values()], notices })
  }

  if (progress) return (
    <Card className="connect stack telegram-login web-login">
      <div role="status" className="chat-loading muted">
        <Spinner size="sm" /> Чат {progress.index + 1} из {progress.total}
      </div>
      <h2 className="web-current">{progress.title}</h2>
      <ProgressBar aria-label="Загрузка участников" value={progress.index} maxValue={progress.total}
        isIndeterminate={progress.total === 1}>
        <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
      </ProgressBar>
      <Button variant="ghost" className="link" onPress={() => { cancel(); setProgress(undefined) }}>
        Отменить
      </Button>
    </Card>
  )

  if (roster) return (
    <MemberList
      roster={roster}
      contacts={contacts}
      save={save}
      back={() => show(undefined)}
      retry={() => { show(undefined); void fetchPeople() }}
    />
  )

  if (folder) return (
    <Card className="connect stack telegram-login web-login">
      <h2>Папка Telegram</h2>
      <p className="muted">Откройте нужную папку или архив в Telegram Web, затем обновите список здесь.</p>
      <Button variant="primary" className="primary" onPress={() => void connect()}>
        <RefreshCw size={17} /> Обновить список чатов
      </Button>
      <Button variant="ghost" className="link" onPress={() => switchFolder(false)}>Назад</Button>
    </Card>
  )

  if (chats) return (
    <>
      <header className="line chat-heading">
        <Button isIconOnly variant="ghost" className="icon white" aria-label="К входу в Telegram"
          onPress={() => setChats(undefined)}>
          <ArrowLeft size={19} />
        </Button>
        <h1>Выберите чаты</h1>
        <Button variant="ghost" className="link" onPress={() =>
          void invoke('telegram_web').then(() => switchFolder(true), (e) => {
            fail(reason(e))
            setChats(undefined)
          })}>
          Сменить папку
        </Button>
        <Button isIconOnly variant="ghost" className="icon" aria-label="Обновить список чатов"
          onPress={() => void connect()}>
          <RefreshCw size={17} />
        </Button>
      </header>
      {chats.groups.length ? (
        <>
          <p className="muted">
            Telegram может отметить выбранные чаты как прочитанные.
            {chats.limited && ' Загружена часть списка.'}
          </p>
          <Picker rows={chats.groups} selected={picked} select={pick} />
          <Button variant="primary" className="primary sticky" isDisabled={!picked.size}
            onPress={() => void fetchPeople()}>
            <UsersRound size={17} /> Показать участников{picked.size ? ' · ' + picked.size : ''}
          </Button>
        </>
      ) : (
        <EmptyState className="start">
          <UsersRound size={30} />
          <h2>Нет доступных чатов</h2>
          <Button variant="ghost" className="link" onPress={() => void connect()}>Обновить список</Button>
        </EmptyState>
      )}
    </>
  )

  return (
    <Card className="connect stack telegram-login web-login">
      <div className="web-symbol" aria-hidden><Send size={25} /></div>
      <h2>Telegram Web</h2>
      <p className="muted">На телефоне откройте Telegram → Настройки → Устройства → Подключить устройство.</p>
      <Button variant="primary" className="primary" isDisabled={waiting} onPress={() => void connect()}>
        {waiting ? <Spinner size="sm" /> : <QrCode size={17} />}
        {waiting ? 'Ждём входа и списка чатов…' : 'Войти по QR-коду'}
      </Button>
      {waiting && (
        <Button variant="ghost" className="link" onPress={() => { cancel(); wait(false) }}>Отменить</Button>
      )}
      <small>Выберите чаты после входа. Участники появятся в одном списке для выбора.</small>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="web-alternatives">
        {error && (
          <Button variant="ghost" className="link" onPress={() =>
            void invoke('link', { target: 'telegram-web' }).catch((e) => fail(reason(e)))}>
            Открыть в браузере
          </Button>
        )}
        <Button variant="ghost" className="link" onPress={add}>Добавить контакт</Button>
        <Button variant="ghost" className="link quiet" onPress={direct}>Подключить через API</Button>
      </div>
    </Card>
  )
}

function MemberList({ roster, contacts, save, back, retry }: Pick<WebImportProps, 'contacts' | 'save'> & {
  roster: Roster
  back: () => void
  retry: () => void
}) {
  const [selected, select] = useState(new Set<string>())
  useEffect(() => select(new Set()), [contacts])
  const known = useMemo(
    () => new Map(contacts.filter((c) => c.tgId).map((c) => [c.tgId, c])),
    [contacts],
  )
  function submit() {
    const cards = roster.members.filter((p) => selected.has(p.id)).map((p) => ({
      ...fromProfile(p, ''),
      conferences: [...p.chats],
      source: 'Telegram Web',
    }))
    save(cards)
  }
  return (
    <>
      <header className="line chat-heading">
        <Button isIconOnly variant="ghost" className="icon white" aria-label="К списку чатов" onPress={back}>
          <ArrowLeft size={19} />
        </Button>
        <h1>Участники</h1>
      </header>
      {!!roster.notices.length && (
        <div className="web-notices muted" role="status">
          {roster.notices.map((note, i) => <p key={i}>{note}</p>)}
        </div>
      )}
      {roster.members.length ? (
        <>
          <Picker rows={roster.members} selected={selected} select={select} known={known} />
          <Button variant="primary" className="primary sticky" isDisabled={!selected.size} onPress={submit}>
            <UserRoundPlus size={17} /> Сохранить выбранных{selected.size ? ' · ' + selected.size : ''}
          </Button>
        </>
      ) : (
        <EmptyState className="start">
          <UsersRound size={30} />
          <h2>Нет доступных участников</h2>
          <Button variant="ghost" className="link" onPress={retry}>Повторить</Button>
        </EmptyState>
      )}
    </>
  )
}

// Keep DOM size bounded even in big conferences. Selection spans pages, and
// selecting search matches must never include people outside that search.
const perPage = 60
function Picker({ rows, selected, select, known }: {
  rows: Chat[] | Member[]
  selected: Set<string>
  select: (next: Set<string>) => void
  known?: Map<string, Contact>
}) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const placeholder = known ? 'Имя или @username' : 'Найти чат'
  const filtered = useMemo(() => {
    const term = normalize(query)
    if (!term) return rows
    return rows.filter((row) => normalize(
      'name' in row ? [row.name, row.username, row.id, ...row.chats].join(' ') : row.title,
    ).includes(term))
  }, [rows, query])
  const offset = page * perPage
  const visible = filtered.slice(offset, offset + perPage)
  const checked = selected.size >= filtered.length && filtered.every((r) => selected.has(r.id))

  function search(text: string) {
    setPage(0)
    setQuery(text)
  }
  function toggle(id: string, value: boolean) {
    const next = new Set(selected)
    if (value) next.add(id)
    else next.delete(id)
    select(next)
  }
  function toggleMatches() {
    const next = new Set(selected)
    for (const { id } of filtered) {
      if (checked) next.delete(id)
      else next.add(id)
    }
    select(next)
  }
  function changePage(next: number) {
    setPage(next)
    window.scrollTo(0, 0)
  }
  return (
    <>
      <div className="search">
        <Search size={18} />
        <Input aria-label={placeholder} placeholder={placeholder} value={query} maxLength={128}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') search('') }} />
        {query && (
          <Button isIconOnly variant="ghost" aria-label="Очистить поиск" onPress={() => search('')}>
            <X size={15} />
          </Button>
        )}
      </div>
      {!visible.length ? (
        <EmptyState className="start">
          <h2>Совпадений нет</h2>
          <Button variant="ghost" className="link" onPress={() => search('')}>Сбросить поиск</Button>
        </EmptyState>
      ) : (
        <>
          {(known || filtered.length > perPage) && (
            <div className="chat-count muted">
              <span role="status">
                {filtered.length > perPage
                  ? (offset + 1) + '–' + (offset + visible.length) + ' из ' + filtered.length
                  : 'Найдено · ' + filtered.length}
              </span>
              {known && (
                <Button variant="ghost" className="link" onPress={toggleMatches}>
                  {checked ? 'Снять выбор' : 'Выбрать всех'}
                </Button>
              )}
            </div>
          )}
          <section className="roster chat-results web-picker">
            <ListView aria-label={known ? 'Участники чатов' : 'Чаты Telegram'} variant="secondary"
              onAction={(id) => toggle(String(id), !selected.has(String(id)))}>
              {visible.map((row) => {
                const title = 'title' in row ? row.title : row.name
                const saved = known?.get(row.id)
                const detail = 'name' in row
                  ? [row.username || 'ID ' + row.id, ...row.chats].join(' · ')
                  : row.uncertain ? 'Тип чата уточним при открытии' : ''
                return (
                  <ListView.Item id={row.id} key={row.id} textValue={title}>
                    <ListView.ItemContent>
                      <Checkbox aria-label={'Выбрать ' + title} isSelected={selected.has(row.id)}
                        onChange={(value) => toggle(row.id, value)}>
                        <Checkbox.Content>
                          <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        </Checkbox.Content>
                      </Checkbox>
                      {'name' in row
                        ? <Portrait c={row} />
                        : <span className="group-avatar"><UsersRound size={20} /></span>}
                      <div className="brief">
                        <ListView.Title>
                          <ContactName c={{ name: title, company: saved?.company || '' }} />
                        </ListView.Title>
                        {detail && <ListView.Description><span title={detail}>{detail}</span></ListView.Description>}
                      </div>
                    </ListView.ItemContent>
                    {saved && (
                      <ListView.ItemAction>
                        <span className="chat-known"><Check size={14} /> В картотеке</span>
                      </ListView.ItemAction>
                    )}
                  </ListView.Item>
                )
              })}
            </ListView>
          </section>
          {filtered.length > perPage && (
            <div className="web-pages muted">
              <Button variant="ghost" className="icon white" isIconOnly aria-label="Предыдущая страница"
                isDisabled={!page} onPress={() => changePage(page - 1)}>
                <ChevronLeft size={17} />
              </Button>
              {page + 1} из {Math.ceil(filtered.length / perPage)}
              <Button variant="ghost" className="icon white" isIconOnly aria-label="Следующая страница"
                isDisabled={offset + visible.length >= filtered.length} onPress={() => changePage(page + 1)}>
                <ChevronRight size={17} />
              </Button>
            </div>
          )}
        </>
      )}
    </>
  )
}
