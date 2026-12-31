import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from './Kit'
import { Card, Checkbox, Input, ProgressBar, Spinner } from '@heroui/react'
import { invoke } from '@tauri-apps/api/core'
import {
  ChevronLeft, ChevronRight, FolderOpen, Info, QrCode, RefreshCw, Search,
  UserRoundPlus, UsersRound, X,
} from 'lucide-react'
import { siTelegram } from 'simple-icons'
import { EmptyState, ListView } from '#contact-list'
import { ContactName, Portrait } from './parts'
import { normalize, type Contact, type Group } from './model'
import { reason, type Page } from './api'
import { excludeDeleted, mergeMembers, webCard, type Member, type ImportOptions } from './telegramCards'
import { ImportActions } from './ImportActions'
import { collectPhotos, sourceChats } from './photos'
import { ChatToolbar, SavedMark } from './Chats'
import { connectWeb } from './webConnection'
import './web-import.css'

export type WebImportProps = ImportOptions & {
  add: () => void
  contacts: Contact[]
  save: (batch: Contact[]) => void
  photoMode?: {
    target?: string
    avatars?: Record<string, string>
    commit: (avatars: Record<string, string>, count: number) => Promise<void>
    close: () => void
  }
}

type Chat = Group & { uncertain?: boolean }
type ChatList = { state: 'loading' | 'login' | 'ready'; groups: Chat[]; limited?: boolean }
type Roster = { members: Member[]; notices: string[] }
type Progress = { title: string; index: number; total: number }

export function WebImport({ contacts, save, add, direct, photoMode, analyze, deleted }: WebImportProps & { direct: () => void }) {
  const [chats, setChats] = useState<ChatList>()
  const [picked, pick] = useState(new Set<string>())
  const [progress, setProgress] = useState<Progress>()
  const [roster, show] = useState<Roster>()
  const [autoConnect] = useState(() => !!photoMode || contacts.some(c => c.source === 'Telegram Web'))
  const [waiting, wait] = useState<'loading' | 'login' | 'chats' | undefined>(autoConnect ? 'loading' : undefined)
  const [folder, switchFolder] = useState(false)
  const [error, fail] = useState('')
  const generation = useRef(0)
  const running = useRef(false)
  const connection = useRef<AbortController | null>(null)
  const folderShown = useRef(false)

  function hideFolder() {
    if (!folderShown.current) return
    folderShown.current = false
    void invoke('telegram_web_hide').catch(() => {})
  }

  function cancel() {
    ++generation.current
    connection.current?.abort()
    connection.current = null
    hideFolder()
    if (running.current) void invoke('telegram_web_cancel').catch(() => {})
    running.current = false
  }
  useEffect(() => cancel, [])
  useEffect(() => {
    // The + action is explicit. On a returning Web account go straight to
    // the chat picker. Back and Cancel keep the alternative entry points.
    if (!autoConnect) return
    const ticket = generation.current
    const launch = window.setTimeout(() => {
      if (ticket === generation.current) void connect()
    }, 0)
    return () => clearTimeout(launch)
  }, [])

  async function openFolder() {
    if (running.current || folderShown.current) return
    const ticket = ++generation.current
    folderShown.current = true
    switchFolder(true)
    try {
      await invoke('telegram_web')
      if (ticket !== generation.current && !folderShown.current) await invoke('telegram_web_hide')
    } catch (e) {
      if (ticket !== generation.current) return
      folderShown.current = false
      switchFolder(false)
      fail(reason(e))
      setChats(undefined)
    }
  }

  async function connect() {
    if (running.current) return
    const ticket = ++generation.current
    const controller = new AbortController()
    connection.current = controller
    running.current = true
    wait('loading')
    folderShown.current = false
    switchFolder(false)
    fail('')
    setChats(undefined)
    pick(new Set())
    try {
      await connectWeb(controller.signal, () => wait('login'))
      if (ticket !== generation.current) return
      wait('chats')
      const list = await invoke<ChatList>('telegram_web_groups')
      if (ticket !== generation.current) return
      if (list.state !== 'ready') throw new Error('Telegram отключился. Подключитесь снова.')
      if (photoMode) {
        const sources = sourceChats(contacts, photoMode.target)
        const titles = new Map<string, number>()
        for (const row of list.groups) titles.set(row.title, (titles.get(row.title) || 0) + 1)
        pick(new Set(list.groups.filter(g => sources.has(g.title) && titles.get(g.title) === 1).map(g => g.id)))
      }
      setChats(list)
    } catch (e) {
      if (ticket !== generation.current) return
      fail(reason(e))
    } finally {
      if (ticket === generation.current) {
        connection.current = null
        running.current = false
        wait(undefined)
      }
    }
  }

  async function fetchPeople(analysis?: { cloud: boolean }) {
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
        if (note) notices.push(group.title + ' — ' + note)
      } catch (e) {
        if (ticket !== generation.current) return
        notices.push(group.title + ' — ' + reason(e))
      }
    }
    running.current = false
    setProgress(undefined)
    const members = excludeDeleted([...people.values()], deleted)
    if (members.length < people.size) notices.push('Пропущено удалённых контактов — ' + (people.size - members.length))
    if (analysis && analyze && members.length) {
      analyze(members.map(webCard), analysis.cloud, notices)
    } else {
      show({ members, notices })
    }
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

  if (roster && photoMode) return (
    <PhotoReview mode={photoMode} contacts={contacts} roster={roster} back={() => show(undefined)} />
  )

  if (roster) return (
    <MemberList
      roster={roster}
      contacts={contacts}
      save={save}
      analyze={analyze}
      back={() => show(undefined)}
      retry={() => { show(undefined); void fetchPeople() }}
    />
  )

  if (folder) return (
    <Card className="connect stack telegram-login web-login">
      <ChatToolbar title="Сменить папку" label="К списку чатов" back={() => { cancel(); switchFolder(false) }} />
      <FolderOpen className="web-folder" size={40} />
      <p className="muted">Откройте папку или архив в Telegram Web и обновите список здесь.</p>
      <Button variant="primary" className="primary" onPress={() => void connect()}>
        <RefreshCw size={17} /> Обновить список чатов
      </Button>
    </Card>
  )

  if (chats) return (
    <div className="chat-pane">
      <ChatToolbar title={photoMode ? 'Фото контактов' : 'Выберите чаты'}
        label={photoMode ? 'В картотеку' : 'К входу в Telegram'}
        back={() => photoMode ? photoMode.close() : setChats(undefined)}>
        <Button isIconOnly variant="ghost" className="icon" aria-label="Сменить папку" title="Сменить папку в Telegram Web"
          onPress={() => void openFolder()}>
          <FolderOpen size={18} />
        </Button>
        <Button isIconOnly variant="ghost" className="icon" aria-label="Обновить список чатов" title="Обновить список чатов"
          onPress={() => void connect()}>
          <RefreshCw size={17} />
        </Button>
      </ChatToolbar>
      {chats.groups.length ? (
        <>
          <div className="web-hint muted">
            <Info size={15} />
            <span>
              {photoMode && 'Обновим только фото ваших контактов по Telegram ID. '}
              Telegram может отметить чаты как прочитанные.
              {chats.limited && ' Загружена часть списка.'}
            </span>
          </div>
          <Picker rows={chats.groups} selected={picked} select={pick} />
          {analyze && !photoMode ? (
            <ImportActions key={[...picked].join(',')} disabled={!picked.size}
              run={cloud => void fetchPeople({ cloud })}>
              <Button variant="ghost" className="link" isDisabled={!picked.size} onPress={() => void fetchPeople()}>
                Показать участников {!!picked.size && <span>{picked.size}</span>}
              </Button>
            </ImportActions>
          ) : (
            <Button variant="primary" className="primary chat-submit" isDisabled={!picked.size}
              onPress={() => void fetchPeople()}>
              <UsersRound size={17} /> {photoMode ? 'Найти фото' : 'Показать участников'}
              {!!picked.size && <span>{picked.size}</span>}
            </Button>
          )}
        </>
      ) : (
        <EmptyState className="start">
          <UsersRound size={30} />
          <h2>Нет доступных чатов</h2>
          <Button variant="ghost" className="link" onPress={() => void connect()}>Обновить список</Button>
        </EmptyState>
      )}
    </div>
  )

  return (
    <Card className="connect stack telegram-login web-login">
      <svg className="web-logo" aria-hidden viewBox="0 0 24 24">
        <path d={siTelegram.path} fill="currentColor" />
      </svg>
      {waiting ? <>
        <h2 role="status">{waiting === 'login' ? 'Войдите в Telegram' :
          waiting === 'chats' ? 'Загружаем чаты' : 'Подключаемся'}</h2>
        {waiting === 'login' && <p className="muted">В открывшемся окне войдите в Telegram или разблокируйте его.</p>}
        <ProgressBar aria-label="Подключение к Telegram" isIndeterminate>
          <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
        </ProgressBar>
        <Button variant="ghost" className="link" onPress={() => { cancel(); wait(undefined) }}>Отменить</Button>
      </> : <>
        <h2>{photoMode ? 'Фото контактов' : 'Вход в Telegram'}</h2>
        <p className="muted">{photoMode ? 'Выберите чаты для обновления фотографий.' :
          'Войдите, чтобы выбрать чаты и сохранить участников.'}</p>
        <Button variant="primary" className="primary" onPress={() => void connect()}>
          {error ? <><RefreshCw size={17} /> Повторить</> : <><QrCode size={17} /> Войти по QR-коду</>}
        </Button>
      </>}
      {photoMode && <Button variant="ghost" className="link" onPress={photoMode.close}>В картотеку</Button>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="web-alternatives">
        {error && (
          <Button variant="ghost" className="link" onPress={() =>
            void invoke('link', { target: 'telegram-web' }).catch((e) => fail(reason(e)))}>
            Открыть в браузере
          </Button>
        )}
        {!photoMode && <Button variant="ghost" className="link" onPress={() => { cancel(); wait(undefined); add() }}>Добавить контакт</Button>}
        {!photoMode && <Button variant="ghost" className="link quiet" onPress={direct}>Подключить через API</Button>}
      </div>
    </Card>
  )
}

function PhotoReview({ mode, contacts, roster, back }: {
  mode: NonNullable<WebImportProps['photoMode']>
  contacts: Contact[]
  roster: Roster
  back: () => void
}) {
  const [pending, setPending] = useState(false)
  const [error, fail] = useState('')
  const summary = useMemo(() => collectPhotos(
    { contacts, avatars: mode.avatars, deleted: {} },
    roster.members.filter(m => !mode.target || m.id === mode.target),
  ), [contacts, mode.avatars, mode.target, roster])
  const changed = roster.members.filter(m => summary.avatars[m.id] && summary.avatars[m.id] !== mode.avatars?.[m.id])
  return (
    <Card className="connect stack telegram-login web-login">
      {!!changed.length && <div className="web-portraits">{changed.slice(0, 5).map(m => <Portrait key={m.id} c={m} />)}</div>}
      <h2>{summary.changed ? 'Новые фото (' + summary.changed + ')' : 'Новых фото нет'}</h2>
      <p className="muted">{summary.changed
        ? 'Обновим только фото в зашифрованной картотеке на этом устройстве.'
        : 'Старые фото сохранены. Telegram мог скрыть часть фотографий.'}</p>
      {!!summary.skipped && <small>Достигнут лимит фото. Пропущено {summary.skipped}</small>}
      {roster.notices.map((s,i) => <small key={i}>{s}</small>)}
      {error && <p role="alert" className="error">{error}</p>}
      {!!summary.changed && <Button variant="primary" className="primary" isDisabled={pending} onPress={async () => {
        setPending(true)
        try { await mode.commit(summary.avatars, summary.changed) }
        catch (e) { fail(reason(e)); setPending(false) }
      }}>Сохранить фото</Button>}
      <Button variant="ghost" className="link" isDisabled={pending} onPress={back}>К списку чатов</Button>
      <Button variant="ghost" className="link" isDisabled={pending} onPress={mode.close}>В картотеку</Button>
    </Card>
  )
}

function MemberList({ roster, contacts, save, analyze, back, retry }: Pick<WebImportProps, 'contacts' | 'save' | 'analyze'> & {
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
  const cards = () => roster.members.filter(p => selected.has(p.id)).map(webCard)
  const saveOnly = (
    <Button variant={analyze ? 'ghost' : 'primary'} className={analyze ? 'link' : 'primary chat-submit'}
      isDisabled={!selected.size} onPress={() => save(cards())}>
      {!analyze && <UserRoundPlus size={17} />} Сохранить выбранных {!!selected.size && <span>{selected.size}</span>}
    </Button>
  )
  return (
    <div className="chat-pane">
      <ChatToolbar title="Участники" label="К списку чатов" back={back} />
      {!!roster.notices.length && (
        <div className="web-hint muted" role="status">
          <Info size={15} />
          <div className="web-notices">
            {roster.notices.map((note, i) => <p key={i}>{note}</p>)}
          </div>
        </div>
      )}
      {roster.members.length ? (
        <>
          <Picker rows={roster.members} selected={selected} select={select} known={known} />
          {analyze ? (
            <ImportActions count={selected.size} run={cloud => analyze(cards(), cloud, roster.notices)}>
              {saveOnly}
            </ImportActions>
          ) : saveOnly}
        </>
      ) : (
        <EmptyState className="start">
          <UsersRound size={30} />
          <h2>Нет доступных участников</h2>
          <Button variant="ghost" className="link" onPress={retry}>Повторить</Button>
        </EmptyState>
      )}
    </div>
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
  const searchBar = useRef<HTMLDivElement>(null)
  const previousPage = useRef(page)
  useLayoutEffect(() => {
    if (previousPage.current === page) return
    previousPage.current = page
    searchBar.current?.scrollIntoView({ block: 'nearest' })
  }, [page])
  const placeholder = known ? 'Имя или @username' : 'Найти чат'
  const filtered = useMemo(() => {
    const term = normalize(query)
    if (!term) return rows
    return rows.filter((row) => normalize(
      'name' in row ? [row.name, row.username, row.id, ...row.chats.values()].join(' ') : row.title,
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
  return (
    <>
      <div className="search" ref={searchBar}>
        <Search size={18} />
        <Input aria-label={placeholder} placeholder={placeholder} value={query} maxLength={128}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation()
              search('')
            }
          }} />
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
                  : 'Найдено ' + filtered.length}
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
                  ? [row.username, ...row.chats.values()].filter(Boolean).join(', ')
                  : row.uncertain ? 'Тип чата уточним при открытии' : ''
                return (
                  <ListView.Item id={row.id} key={row.id} textValue={title}>
                    <ListView.ItemContent>
                      {'name' in row
                        ? <Portrait c={{ ...row, tgId: row.id }} />
                        : <Portrait c={{ name: title }} />}
                      <div className="brief">
                        <ListView.Title>
                          <ContactName c={{ name: title, company: saved?.company || '' }} />
                        </ListView.Title>
                        {detail && (
                          <ListView.Description>
                            <span title={'name' in row ? detail + ', ID ' + row.id : detail}>{detail}</span>
                          </ListView.Description>
                        )}
                      </div>
                      {saved && <SavedMark />}
                      <Checkbox aria-label={'Выбрать ' + title} isSelected={selected.has(row.id)}
                        onChange={(value) => toggle(row.id, value)}>
                        <Checkbox.Content>
                          <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        </Checkbox.Content>
                      </Checkbox>
                    </ListView.ItemContent>
                  </ListView.Item>
                )
              })}
            </ListView>
          </section>
          {filtered.length > perPage && (
            <div className="web-pages muted">
              <Button variant="ghost" className="icon white" isIconOnly aria-label="Предыдущая страница"
                isDisabled={!page} onPress={() => setPage(page - 1)}>
                <ChevronLeft size={17} />
              </Button>
              {page + 1} из {Math.ceil(filtered.length / perPage)}
              <Button variant="ghost" className="icon white" isIconOnly aria-label="Следующая страница"
                isDisabled={offset + visible.length >= filtered.length} onPress={() => setPage(page + 1)}>
                <ChevronRight size={17} />
              </Button>
            </div>
          )}
        </>
      )}
    </>
  )
}
