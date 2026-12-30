import { Button } from '@heroui/react'
import { CheckField } from './Kit'
import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  Settings2,
  ArrowDownCircle,
  UsersRound,
  Send,
  Lock,
  FileDown,
  FileUp,
  FolderOpen,
  Unplug,
  ArrowUpRight,
  ShieldCheck,
  Plug,
  Copy,
  Check,
  LockKeyhole,
  Eye,
} from 'lucide-react'
import {
  addMany,
  clock,
  empty,
  examples,
  fromProfile,
  keyFor,
  profileMissing,
  type ArchiveReason,
  type Contact,
  type Data,
  type Filters,
  type Group,
} from './model'
import { reason, tg, type Hit } from './api'
import { TransferDialog } from './TransferDialog'
import { Telegram } from './Telegram'
import { Directory } from './Directory'
import { Chats } from './Chats'
import { Modal, Option, PasswordForm, Editor, ProfilePane, FilterForm, filterText } from './parts'
import { validateTransfer } from './transfer'
import { Updates, useUpdates, type UpdatesInfo } from './Updates'
import { Navbar, Segment } from '#contact-list'
import { CompanyLogos, type LogoChange } from './CompanyLogo'
import { companyKey, companyLogoKey } from './companies'
import { analyzeContact, indexContacts, matchesIndexed } from './insights'
import { Analysis, report } from './Analysis'
import { WebImport } from './WebImport'
import { LocalPhotos } from './parts'
import { collectPhotos } from './photos'
import { ArchiveList } from './Archive'
import { analyzeAll, collections, moveCard, pruneReviews, status, type ReviewCounts } from './review'
import { CodexChat, type Conversation } from './CodexChat'

const titles = {
  settings: 'Настройки',
  updates: 'Обновления',
  edit: 'Изменить контакт',
  add: 'Новый контакт',
  profile: 'Контакт',
  filters: 'Фильтры',
  import: 'Импорт картотеки',
  export: 'Перенести картотеку',
  mcp: 'Личный MCP',
  password: 'Пароль приложения',
  delete: 'Удалить контакт?',
  save: 'В картотеку',
  logout: 'Отключить Telegram?',
  json: 'Выгрузка JSON',
  approve: 'Запрос через MCP',
  analysis: 'Разбор контактов',
  processing: 'Анализ контактов',
  archive: 'Архив',
  assistant: 'Спросить Codex',
  shareSummary: 'Сводка для ассистента',
  refresh: 'Обновление профиля',
  loading: 'Профиль Telegram',
}
type Dialog = keyof typeof titles
type Request = { id: string; filters: Filters; tool?: 'analyze_contacts' }
const native = isTauri()

export function Desk(props: {
  data: Data
  executable: string
  protected: boolean
  lock: () => void
  updates?: UpdatesInfo
  telegramConfigured?: boolean
}) {
  const updates = useUpdates(props.updates)
  const [configured, configure] = useState(!!props.telegramConfigured)
  const [db, write] = useState(props.data),
    [hasPass, protect] = useState(props.protected)
  const [demo, simulate] = useState(!native),
    [sample, simulateWrite] = useState<Data>(() => ({ contacts: examples(), deleted: {} }))
  const data = demo ? sample : db
  const { active, archived } = useMemo(() => collections(data), [data.contacts, data.reviews])
  const index = useMemo(() => indexContacts(active), [active])
  const [dialogue, setDialogue] = useState<Conversation>([])
  const [summary, setSummary] = useState<ReviewCounts>()
  const backTo = useRef<'assistant' | 'archive' | undefined>(undefined)
  const counts = useMemo(() => report(index), [index])
  const [pictures, setPictures] = useState<{target?: string}>()
  const totalTg = active.filter(c => c.tgId).length
  const photoCount = active.filter(c => c.tgId && data.avatars?.[c.tgId]).length
  const search = (c: Contact, f: Filters) => matchesIndexed(c, f, index.byId.get(c.id)!)
  const [tab, go] = useState<'contacts' | 'tg'>('contacts'),
    [ready, online] = useState(false)
  const [modal, open] = useState<Dialog>(),
    [current, view] = useState<Contact>(empty),
    [warn, warning] = useState('')
  const [batch, prepare] = useState<Contact[]>([]),
    [{ existing, linked, refreshed }, summarize] = useState({ existing: 0, linked: 0, refreshed: 0 }),
    [permit, allow] = useState(false),
    [outbound, allowExport] = useState(false)
  const [filters, filter] = useState<Filters>({}),
    [note, notify] = useState(''),
    [msg, fail] = useState(''),
    [busy, wait] = useState(false)
  const [request, ask] = useState<Request>(),
    [changes, compare] = useState<Contact>()
  const [windowKey, rerender] = useState(0)
  const opening = useRef(0),
    working = useRef(false)
  const save = async (next: Data, backup = false) => {
    if (demo) {
      simulateWrite(next)
      return
    }
    validateTransfer({ version: 1, contacts: next.contacts })
    if (next.reviews && next.contacts !== data.contacts) next = pruneReviews(next)
    if (next.avatars && next.contacts !== data.contacts)
      next = { ...next, avatars: collectPhotos(next).avatars }
    if (next.desktopPosts && next.contacts !== data.contacts) {
      const active = new Set(next.contacts.map((c) => c.tgId))
      next = {
        ...next,
        desktopPosts: Object.fromEntries(
          Object.entries(next.desktopPosts).filter(([id]) => active.has(id)),
        ),
      }
    }
    await invoke('store_save', { data: next, backup })
    write(next)
  }
  const close = () => {
    if (working.current) return
    if (request) {
      void invoke('queue_cancel', { id: request.id }).catch(() => {})
      ask(undefined)
    }
    opening.current++
    open(modal === 'profile' ? backTo.current : undefined)
    backTo.current = undefined
    fail('')
    prepare([])
    allow(false)
    allowExport(false)
    warning('')
    view(empty())
    compare(undefined)
  }
  const task = async (fn: () => Promise<void>, finish?: () => void) => {
    if (working.current) return
    working.current = true
    wait(true)
    fail('')
    try {
      await fn()
      working.current = false
      finish?.()
    } catch (e) {
      fail(reason(e))
    } finally {
      working.current = false
      wait(false)
    }
  }
  useEffect(() => {
    if (note) {
      const t = setTimeout(() => notify(''), 3400)
      return () => clearTimeout(t)
    }
  }, [note])
  useEffect(() => {
    fail('')
  }, [modal])
  useEffect(() => {
    if (!ready || demo) return
    const timer = setInterval(async () => {
      try {
        const s = await tg<{ state: string }>('status')
        if (s.state === 'idle' || s.state === 'closing') {
          online(false)
          notify('Сессия Telegram завершена.')
        }
      } catch {}
    }, 12500)
    return () => clearInterval(timer)
  }, [ready, demo])
  useEffect(() => {
    if (!db.mcp || modal || demo || request || !native || tab !== 'contacts') return
    let alive = true,
      checking = false
    const timer = setInterval(async () => {
      if (checking || working.current) return
      checking = true
      try {
        const r = await invoke<Request | null>('queue_poll')
        if (!r) return
        if (!alive) {
          await invoke('queue_cancel', { id: r.id })
          return
        }
        ask(r)
        open(r.tool === 'analyze_contacts' ? 'shareSummary' : 'approve')
      } catch (e) {
        notify(reason(e))
      } finally {
        checking = false
      }
    }, 1000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [db, modal, demo, request, tab])
  useEffect(() => {
    if (request) {
      const t = setTimeout(() => {
        close()
        notify('Время подтверждения истекло.')
      }, 94000)
      return () => clearTimeout(t)
    }
  }, [request])
  const jump = (t: typeof tab) => {
    if (demo && t === 'tg' && !native) {
      notify('Подключение доступно в приложении Contact.')
      return
    }
    if (t === 'tg') simulate(false)
    setPictures(undefined)
    go(t)
    filter({})
    close()
  }
  const toggleDemo = (value: boolean) => {
    setPictures(undefined)
    if (value) simulateWrite({ contacts: examples(), deleted: {} })
    simulate(value)
    go('contacts')
    filter({})
    close()
  }
  function localContact(c: Contact, origin?: 'assistant' | 'archive') {
    backTo.current = origin
    view(c)
    warning('')
    open('profile')
  }
  function move(c: Contact, reason?: ArchiveReason) {
    void task(() => save(moveCard(data, c, reason)), () => {
      if (modal === 'profile') close()
      notify(reason ? 'Контакт в архиве' : 'Контакт возвращён в картотеку')
    })
  }
  function runAnalysis() {
    notify('')
    open('processing')
    void task(async () => {
      await new Promise(resolve => setTimeout(resolve, 40))
      const { next, counts } = analyzeAll(data)
      await save(next)
      setSummary(counts)
    }, () => {
      filter({})
      open('analysis')
    })
  }
  async function edit(c: Contact, logo?: LogoChange) {
    const contacts = data.contacts.some((x) => x.id === c.id)
      ? data.contacts.map((x) => (x.id === c.id ? c : x))
      : [c, ...data.contacts]
    const next = { ...data, contacts }
    if (logo && companyKey(c.company) && logo.key === companyLogoKey(c.company, data.companyLogos)) {
      const library = { ...data.companyLogos }
      if (logo.image) library[logo.key] = logo.image
      else delete library[logo.key]
      next.companyLogos = library
    }
    await save(next)
    if (modal === 'add') filter({})
    close()
    notify('Контакт сохранён')
  }
  const saveSelection = (cards: Contact[]) => {
    const selected = new Map(cards.map((c) => [keyFor(c), c]))
    let existing = 0, linked = 0, refreshed = 0
    for (const local of data.contacts) {
      const card = selected.get(keyFor(local))
      if (!card) continue
      existing++
      if (card.conferences.some((name) => !local.conferences.includes(name))) linked++
      if ((card.avatar && card.avatar !== data.avatars?.[local.tgId]) ||
          (card.source === 'Telegram Web' && card.telegram && !local.telegram && !local.manual.includes('telegram'))) refreshed++
    }
    if (existing === cards.length && !linked && !refreshed) {
      close()
      notify('Выбранные контакты и чаты уже есть в картотеке')
      return
    }
    summarize({ existing, linked, refreshed })
    prepare(cards)
    allow(false)
    allowExport(false)
    open('save')
  }
  const multipleGroups = modal === 'save' && batch.some(
    (card) => card.conferences.length > 1 || card.conferences[0] !== batch[0].conferences[0],
  )
  const selectedId = current.id
  const saved = data.contacts.some((c) => c.id === selectedId)
  // Keep old local message links on saved cards only.
  const post = saved && data.desktopPosts?.[current.tgId]
  const fromChat = async (p: Hit, g: Group) => {
    const gen = ++opening.current
    open('loading')
    let profile = p,
      info = ''
    try {
      profile = { ...p, ...(await tg<Hit>('profile', { userId: p.id })) }
    } catch {
      info = 'Доступны только сведения из чата.'
    }
    if (gen !== opening.current) return
    if (profile.warning) info = 'У аккаунта есть предупреждение Telegram.'
    else if (profile.channelState === 'unknown') info = 'Канал профиля недоступен.'
    warning(info)
    view(fromProfile(profile, g.title))
    open('profile')
  }
  const refresh = async () => {
    if (current.source === 'Telegram Web' && !ready && !configured) {
      startPhotos(current.tgId)
      return
    }
    if (!ready && !configured) {
      close()
      jump('tg')
      notify('Подключите Telegram для обновления.')
      return
    }
    try {
      if (!ready) {
        const s = await tg<{ state: string }>('start')
        if (s.state !== 'ready') {
          jump('tg')
          return
        }
        online(true)
      }
      const p = await tg<Hit>('profile', { userId: current.tgId })
      const after = fromProfile(p, '', current)
      if (p.channelState === 'unknown' && !after.channel) {
        after.channel = current.channel
        after.channelSource = current.channelSource
      }
      if (
        !['name', 'telegram', 'role', 'company', 'bio', 'channel'].some(
          (k) => current[k as keyof Contact] !== after[k as keyof Contact],
        )
      ) {
        fail('Профиль не изменился.')
        return
      }
      compare(after)
      open('refresh')
    } catch (e) {
      fail(reason(e))
    }
  }
  const exportsFor = request ? active.filter((c) => search(c, request.filters)) : batch
  const allowed = exportsFor.filter((c) => c.exportable && !data.reviews?.[keyFor(c)]?.archived)
  async function folder() {
    const path = await invoke<string | null>('choose_folder')
    if (path) await save({ ...db, exportDir: path })
  }
  const next = async () => {
    const filename = await invoke<string>('export_json', {
      request: request?.id ?? null,
      ids: allowed.map((c) => c.id),
    })
    ask(undefined)
    notify('Сохранено · ' + filename)
  }
  const list = () => {
    setPictures(undefined)
    rerender((k) => k + 1)
    filter({})
    go('contacts')
    close()
  }
  function startPhotos(target?: string) {
    close()
    setPictures({target})
    go('tg')
  }
  return (
    <LocalPhotos.Provider value={data.avatars ?? {}}>
    <CompanyLogos.Provider value={data.companyLogos ?? {}}>
      <main className="shell">
        <Navbar>
          <div className="brand">
            <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
              <rect x="1" y="1" width="30" height="30" rx="9" fill="#1464fa" />
              <path
                d="M20 9a8 8 0 1 0 0 14"
                stroke="white"
                fill="none"
                strokeWidth="3.6"
                strokeLinecap="round"
              />
              <circle cx="22" cy="16" r="3" fill="white" />
            </svg>
            Contact
          </div>
          <Segment
            aria-label="Раздел"
            className="view-tabs"
            selectedKey={tab}
            onSelectionChange={(id) => jump(id === 'tg' ? 'tg' : 'contacts')}
          >
            <Segment.Item id="contacts">
              <UsersRound size={16} />
              Картотека
            </Segment.Item>
            <Segment.Item id="tg">
              <Send size={15} />
              Telegram
            </Segment.Item>
          </Segment>
          <div className="navright">
            {!demo && updates.notice && (
              <Button
                variant="primary"
                className="update-pill"
                aria-label="Доступно обновление"
                onPress={() => open('updates')}
              >
                <ArrowDownCircle size={16} />
                <span>Обновить</span>
              </Button>
            )}
            {hasPass && !demo && (
              <Button
                variant="ghost"
                isIconOnly
                className="icon"
                aria-label="Заблокировать"
                onPress={() =>
                  void task(async () => {
                    if (ready) await tg('close')
                    await invoke('store_lock')
                  }, props.lock)
                }
              >
                <Lock size={17} />
              </Button>
            )}
            <Button
              variant="ghost"
              isIconOnly
              className="icon"
              aria-label="Настройки"
              onPress={() => open('settings')}
            >
              <Settings2 size={20} />
            </Button>
          </div>
        </Navbar>

        <div className="content">
          {demo && (
            <div className="demo">
              <span>Вымышленные данные</span>
              {native && (
                <Button variant="ghost" onPress={() => toggleDemo(false)}>
                  Выйти из примера <ArrowUpRight size={14} />
                </Button>
              )}
            </div>
          )}
          {tab === 'contacts' ? (
            <Directory
              key={windowKey}
              index={index}
              inspect={() => { notify(''); setSummary(undefined); open('analysis') }}
              askCodex={() => { notify(''); open('assistant') }}
              analyze={runAnalysis}
              archive={() => { notify(''); open('archive') }}
              archiveSize={archived.length}
              status={c => status(c, index.byId.get(c.id)!, data.reviews?.[keyFor(c)])}
              fetchPhotos={!demo && totalTg && !photoCount ? () => startPhotos() : undefined}
              contacts={active}
              filters={filters}
              setFilters={filter}
              select={localContact}
              filter={() => open('filters')}
              add={() => {
                view(empty())
                open('add')
              }}
              demo={() => toggleDemo(true)}
              connect={() => jump('tg')}
              inDemo={demo}
              exportRows={(cards) => {
                prepare(cards)
                open('json')
              }}
            />
          ) : pictures ? (
            <WebImport
              contacts={active}
              photoMode={{
                ...pictures, avatars: data.avatars, close: list,
                commit: async (avatars, count) => {
                  await save({...data, avatars})
                  list()
                  notify('Обновлено фото · ' + count)
                }
              }}
              add={() => open('add')} direct={list} save={saveSelection}
            />
          ) : ready ? (
            <Chats
              contacts={db.contacts}
              open={(p, g) => void fromChat(p, g)}
              save={saveSelection}
              logout={() => open('logout')}
            />
          ) : (
            <Telegram
              contacts={db.contacts}
              save={saveSelection}
              add={() => {
                view({ ...empty(), source: 'Telegram Web', exportable: false })
                open('add')
              }}
              configured={configured}
              configure={configure}
              ready={online}
              notify={notify}
            />
          )}
          {!modal && msg && <p className="error">{msg}</p>}
        </div>
        {modal && (
          <Modal key={modal} title={titles[modal]} close={close}
            wide={modal === 'import' || modal === 'assistant' || modal === 'archive'}>
            {modal === 'processing' && !msg && <p className="muted" role="status">Проверяем сохранённые карточки…</p>}
            {modal === 'assistant' && <CodexChat contacts={active} index={index} history={dialogue}
              change={setDialogue} select={c => localContact(c, 'assistant')} />}
            {modal === 'archive' && <ArchiveList cards={archived} reviews={data.reviews || {}}
              select={c => localContact(c, 'archive')} restore={c => move(c)} busy={busy} />}
            {modal === 'loading' && <p className="muted">Получаем сведения профиля…</p>}
            {modal === 'analysis' && <Analysis index={index} photos={photoCount} total={totalTg}
              summary={summary} archive={() => open('archive')} missing={active.filter(profileMissing).length}
              assistant={() => open('assistant')}
              refresh={!demo && totalTg ? () => startPhotos() : undefined}
              choose={f => { filter(f); close() }} />}
            {modal === 'profile' && (
              <ProfilePane
                c={current}
                demo={demo}
                saved={saved}
                insight={saved && !demo ? index.byId.get(current.id) ?? analyzeContact(current) : undefined}
                review={data.reviews?.[keyFor(current)]}
                move={saved && !demo ? reason => move(current, reason) : undefined}
                confirmCompany={name => {
                  const confirmed = { ...current, company: name, updatedAt:clock(),
                    manual: [...new Set([...current.manual, 'company'])] }
                  void task(() => save({...data, contacts: data.contacts.map(c=>c.id === current.id ? confirmed : c)}),
                    () => { view(confirmed); notify('Компания подтверждена') })
                }}
                warning={warn}
                edit={() => open('edit')}
                remove={() => open('delete')}
                refresh={data.reviews?.[keyFor(current)]?.archived ? undefined : refresh}
                photosOnly={current.source === 'Telegram Web' && !ready && !configured}
                openPost={
                  post && /^post:[1-9]\d{0,15}:[1-9]\d{0,9}$/.test(post)
                    ? () =>
                        void invoke('link', { target: post }).catch(() =>
                          fail('Не удалось открыть сообщение в Telegram Desktop.'),
                        )
                    : undefined
                }
                save={() => saveSelection([current])}
              />
            )}
            {(modal === 'edit' || modal === 'add') && <Editor contact={current} save={edit} />}
            {modal === 'filters' && (
              <FilterForm
                start={filters}
                contacts={active.map(c => {
                  const insight = index.byId.get(c.id)!
                  return {...c, company: insight.company, role: insight.role}
                })}
                count={(f) => active.filter((c) => search(c, f)).length}
                apply={(f) => {
                  filter({ ...f, query: filters.query })
                  close()
                }}
              />
            )}
            {modal === 'delete' && (
              <div className="stack">
                <p>
                  {current.name} исчезнет из картотеки на этом компьютере. При объединении со старой
                  копией запись можно восстановить.
                </p>
                <Button
                  variant="primary"
                  className="primary red"
                  isDisabled={busy}
                  onPress={() =>
                    void task(
                      () =>
                        save({
                          ...data,
                          contacts: data.contacts.filter((c) => c.id !== current.id),
                          deleted: { ...data.deleted, [keyFor(current)]: clock() },
                        }),
                      () => {
                        close()
                        notify('Контакт удалён')
                      },
                    )
                  }
                >
                  Удалить
                </Button>
                <Button variant="ghost" className="link" onPress={close}>
                  Отмена
                </Button>
              </div>
            )}
            {modal === 'refresh' && changes && (
              <div className="stack">
                {(['name', 'telegram', 'role', 'company', 'bio', 'channel'] as const).map(
                  (field, i) =>
                    changes[field] !== current[field] && (
                      <div className="note" key={field}>
                        <small>
                          {['Имя', 'Telegram', 'Должность', 'Компания', 'Описание', 'Канал'][i]}
                        </small>
                        <s>{current[field] || '—'}</s>
                        <p>{changes[field] || '—'}</p>
                      </div>
                    ),
                )}
                <p className="muted">Ручные правки сохранятся.</p>
                <Button
                  variant="primary"
                  className="primary"
                  onPress={() => void edit(changes).catch((e) => fail(reason(e)))}
                >
                  Применить изменения
                </Button>
              </div>
            )}
            {modal === 'save' && (
              <div className="stack">
                <p>{batch.length === 1 ? batch[0].name : 'Выбрано контактов · ' + batch.length}</p>
                {existing < batch.length && (
                  <p className="muted">
                    Сохранятся видимые поля и {multipleGroups ? 'названия групп' : 'название группы'}.
                    Переписка останется в Telegram.
                  </p>
                )}
                {existing > 0 && (
                  <p className="muted">
                    {refreshed ? 'Обновим доступные фото и недостающие ники. Сохраним ручные правки и добавим новые чаты.' : linked
                      ? multipleGroups
                        ? 'К сохранённым контактам добавим только недостающие группы.'
                        : 'К сохранённым контактам добавим только группу «' + batch[0].conferences[0] + '».'
                      : 'У сохранённых контактов все группы уже указаны.'}
                  </p>
                )}
                {batch.some((c) => data.deleted[keyFor(c)]) && (
                  <p className="muted">
                    Среди выбранных есть удалённые контакты. При сохранении они вернутся в картотеку.
                  </p>
                )}
                <CheckField isSelected={permit} onChange={(selected) => allow(selected)}>
                  У меня есть разрешение сохранить эти сведения.
                </CheckField>
                {existing < batch.length && (
                  <CheckField isSelected={outbound} onChange={allowExport}>
                    Разрешена выгрузка в JSON для новых контактов.
                  </CheckField>
                )}
                <Button
                  variant="ghost"
                  className="link"
                  onPress={() => void invoke('link', { target: 'terms' })}
                >
                  Правила Telegram
                  <ArrowUpRight size={14} />
                </Button>
                <Button
                  variant="primary"
                  className="primary"
                  isDisabled={!permit || busy}
                  onPress={() => {
                    const next = addMany(
                      data,
                      batch.map((c) => ({ ...c, exportable: outbound })),
                    )
                    const added = next.contacts.length - data.contacts.length
                    const photos = collectPhotos(next, batch.map(c=>({id:c.tgId,avatar:c.avatar})))
                    if (photos.changed) next.avatars = photos.avatars
                    const web = batch.some(c => c.source === 'Telegram Web')
                    void task(
                      () => save(next),
                      () => {
                        if (web) list()
                        else close()
                        notify(
                          [
                            added && 'Добавлено контактов · ' + added,
                            linked && 'Обновлено карточек · ' + linked,
                            photos.changed && 'Фото · ' + photos.changed,
                            photos.skipped && 'Лимит фото. Пропущено · ' + photos.skipped,
                            refreshed && !photos.changed && !linked && 'Карточки обновлены',
                          ]
                            .filter(Boolean)
                            .join('   '),
                        )
                      },
                    )
                  }}
                >
                  Сохранить
                </Button>
              </div>
            )}
            {modal === 'updates' && <Updates app={updates} task={task} busy={busy} close={close} />}
            {modal === 'settings' &&
              (demo ? (
                <div className="stack">
                  <p>Пример открыт отдельно от вашей картотеки. Изменения в нём не сохраняются.</p>
                  <Button
                    variant="primary"
                    className="primary"
                    onPress={() => {
                      if (native) toggleDemo(false)
                      else toggleDemo(true)
                    }}
                  >
                    {native ? 'Вернуться к картотеке' : 'Сбросить пример'}
                  </Button>
                </div>
              ) : (
                <div className="options">
                  <Option
                    icon={<FileUp />}
                    title="Перенести картотеку"
                    sub="Создать зашифрованный файл"
                    click={() => open('export')}
                  />
                  <Option
                    icon={<FileDown />}
                    title="Импортировать файл"
                    sub="Объединить или заменить контакты"
                    click={() => open('import')}
                  />
                  <Option
                    icon={<Plug />}
                    title="Личный MCP"
                    sub={db.mcp ? 'Включён' : 'Codex и Claude'}
                    click={() => open('mcp')}
                  />
                  <Option
                    icon={<LockKeyhole />}
                    title="Пароль приложения"
                    sub={hasPass ? 'Включён' : 'Не задан'}
                    click={() => open('password')}
                  />
                  {updates.version && (
                    <Option
                      icon={<ArrowDownCircle />}
                      title="Обновления"
                      sub={updates.next ? 'Доступна ' + updates.next : 'Contact ' + updates.version}
                      click={() => open('updates')}
                    />
                  )}
                  <Option icon={<Eye />} title="Посмотреть пример" click={() => toggleDemo(true)} />
                  {ready && (
                    <Option icon={<Unplug />} title="Отключить Telegram" click={() => open('logout')} />
                  )}
                  <div className="privacy">
                    <ShieldCheck size={15} />
                    Картотека хранится на этом устройстве
                  </div>
                </div>
              ))}
            {modal === 'password' && (
              <PasswordForm
                enabled={hasPass}
                submit={async (old, next) => {
                  await invoke('store_password', { old, new: next })
                  protect(!!next)
                  close()
                  notify(next ? 'Пароль сохранён' : 'Пароль отключён')
                }}
              />
            )}
            {modal === 'logout' && (
              <div className="stack">
                <p>Сеанс на этом компьютере завершится. Сохранённые контакты останутся в картотеке.</p>
                <Button
                  variant="primary"
                  className="primary red"
                  isDisabled={busy}
                  onPress={() =>
                    void task(
                      async () => {
                        await tg('logout')
                        go('contacts')
                        online(false)
                      },
                      () => {
                        jump('contacts')
                        notify('Telegram отключён')
                      },
                    )
                  }
                >
                  Отключить
                </Button>
                <Button variant="ghost" className="link" onPress={close}>
                  Отмена
                </Button>
              </div>
            )}
            {(modal === 'import' || modal === 'export') && (
              <TransferDialog mode={modal} data={db} save={save} close={list} notify={notify} />
            )}
            {modal === 'mcp' && (
              <div className="stack">
                <p className="muted">
                  Укажите локальную команду в Codex или Claude. Каждый запрос требует подтверждения в
                  Contact.
                </p>
                <div className="note">
                  <small>Команда</small>
                  <code>{props.executable}</code>
                  <small>Аргумент</small>
                  <code>--mcp</code>
                </div>
                <Button
                  variant="ghost"
                  className="link"
                  onPress={() =>
                    void navigator.clipboard
                      .writeText(props.executable)
                      .then(() => notify('Путь скопирован'))
                      .catch(() => fail('Скопируйте путь из поля выше.'))
                  }
                >
                  <Copy size={14} />
                  Скопировать путь
                </Button>
                <Option
                  icon={<FolderOpen />}
                  title="Папка JSON"
                  sub={db.exportDir || 'Выберите локальную папку'}
                  click={() => void task(folder)}
                />
                <CheckField
                  isSelected={!!db.mcp}
                  isDisabled={busy}
                  onChange={(selected) => {
                    const mcp = selected
                    void task(() => save({ ...db, mcp }))
                  }}
                >
                  Принимать запросы MCP
                </CheckField>
                <p className="muted">В Codex вызовите analyze_contacts. Перед передачей сводки вы увидите её целиком. Для сводки папка JSON не нужна.</p>
                <p className="muted">
                  Файлы JSON открываются без пароля. Исключите эту папку из облачной синхронизации и
                  доступа ассистента.
                </p>
              </div>
            )}
            {modal === 'shareSummary' && request && (
              <div className="stack">
                <p>Передать через MCP только эту сводку? Ассистент может обрабатывать её в облаке. Карточки, фото и ники останутся на компьютере.</p>
                <div className="note">
                  <p>Контактов · {counts.total} · Без компании · {counts.unknown} · Проверить · {counts.review}</p>
                  {(['companies','groups','roles'] as const).map((field,i) => !!counts[field].length &&
                    <p key={field}><b>{['Компании','Чаты','Должности'][i]}</b><br/>
                    {counts[field].map(x => x.name + ' · ' + x.count).join(', ')}</p>)}
                </div>
                <Button variant="primary" className="primary" isDisabled={busy} onPress={() =>
                  void task(() => invoke('approve_analysis',{id:request.id,report:counts}),
                    () => {ask(undefined); open(undefined); notify('Сводка передана')})}>Передать сводку</Button>
                <Button variant="ghost" className="link" onPress={close}>Отмена</Button>
              </div>
            )}
            {(modal === 'approve' || modal === 'json') && (
              <div className="stack">
                <p>
                  <b>{filterText(request?.filters || filters)}</b>
                </p>
                <div className="note">
                  Выгрузить · {allowed.length}
                  {exportsFor.length > allowed.length && (
                    <small>Без разрешения на экспорт · {exportsFor.length - allowed.length}</small>
                  )}
                </div>
                <Option
                  icon={<FolderOpen />}
                  title="Папка JSON"
                  sub={db.exportDir || 'Выберите папку на этом устройстве'}
                  click={() => void task(folder)}
                />
                <p className="muted">
                  Файл содержит полные карточки без шифрования.
                  {request ? ' Ассистент получит только статус.' : ''}
                </p>
                <Button
                  variant="primary"
                  className="primary"
                  isDisabled={busy || !db.exportDir}
                  onPress={() =>
                    void task(next, () => {
                      open(undefined)
                      prepare([])
                    })
                  }
                >
                  <Check size={17} />
                  Сохранить JSON
                </Button>
                <Button variant="ghost" className="link" onPress={close}>
                  Отмена
                </Button>
              </div>
            )}
            {msg && <p className="error">{msg}</p>}
            {note && (
              <p role="status" className="muted">
                {note}
              </p>
            )}
          </Modal>
        )}
        {note && !modal && (
          <div role="status" className="toast">
            {note}
          </div>
        )}
      </main>
    </CompanyLogos.Provider>
    </LocalPhotos.Provider>
  )
}
