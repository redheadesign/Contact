import { useEffect, useRef, useState } from 'react'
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
  matches,
  type Contact,
  type Data,
  type Filters,
  type Group,
} from './model'
import { reason, tg, type Hit } from './api'
import { TransferDialog } from './TransferDialog'
import { Telegram } from './Telegram'
import { Directory, Chats } from './Directory'
import { Modal, Option, PasswordForm, Editor, ProfilePane, FilterForm, filterText } from './parts'
import { validateTransfer } from './transfer'
import { Updates, useUpdates, type UpdatesInfo } from './Updates'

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
  refresh: 'Обновление профиля',
  loading: 'Профиль Telegram',
}
type Dialog = keyof typeof titles
type Request = { id: string; filters: Filters }
const native = isTauri()

export function Desk(props: {
  data: Data
  executable: string
  protected: boolean
  lock: () => void
  updates?: UpdatesInfo
}) {
  const updates = useUpdates(props.updates)
  const [db, write] = useState(props.data),
    [hasPass, protect] = useState(props.protected)
  const [demo, simulate] = useState(!native),
    [sample, simulateWrite] = useState<Data>(() => ({ contacts: examples(), deleted: {} }))
  const data = demo ? sample : db
  const [tab, go] = useState<'contacts' | 'tg'>('contacts'),
    [ready, online] = useState(false)
  const [modal, open] = useState<Dialog>(),
    [current, view] = useState<Contact>(empty),
    [warn, warning] = useState('')
  const [batch, prepare] = useState<Contact[]>([]),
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
    open(undefined)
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
    if (!db.mcp || !db.exportDir || modal || demo || request || !native) return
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
        open('approve')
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
  }, [db, modal, demo, request])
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
    go(t)
    filter({})
    close()
  }
  const toggleDemo = (value: boolean) => {
    if (value) simulateWrite({ contacts: examples(), deleted: {} })
    simulate(value)
    go('contacts')
    filter({})
    close()
  }
  function localContact(c: Contact) {
    view(c)
    warning('')
    open('profile')
  }
  async function edit(c: Contact) {
    const contacts = data.contacts.some((x) => x.id === c.id)
      ? data.contacts.map((x) => (x.id === c.id ? c : x))
      : [c, ...data.contacts]
    await save({ ...data, contacts })
    if (modal === 'add') filter({})
    close()
    notify('Контакт сохранён')
  }
  const saveSelection = (cards: Contact[]) => {
    prepare(cards)
    allow(false)
    allowExport(false)
    open('save')
  }
  const selectedId = current.id
  const saved = data.contacts.some((c) => c.id === selectedId)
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
    if (!ready && !data.api) {
      close()
      jump('tg')
      notify('Подключите Telegram для обновления.')
      return
    }
    try {
      if (!ready) {
        const s = await tg<{ state: string }>('start', data.api)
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
  const exportsFor = request ? data.contacts.filter((c) => matches(c, request.filters)) : batch
  const allowed = exportsFor.filter((c) => c.exportable)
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
    rerender((k) => k + 1)
    filter({})
    go('contacts')
    close()
  }
  return (
    <main className="shell">
      <nav>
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
        <div className="switch">
          <button className={tab === 'contacts' ? 'chosen' : ''} onClick={() => jump('contacts')}>
            <UsersRound size={16} />
            Картотека
          </button>
          <button className={tab === 'tg' ? 'chosen' : ''} onClick={() => jump('tg')}>
            <Send size={15} />
            Telegram
          </button>
        </div>
        <div className="navright">
          {!demo && updates.notice && (
            <button
              className="update-pill"
              aria-label="Доступно обновление"
              title={'Contact ' + updates.next}
              onClick={() => open('updates')}
            >
              <ArrowDownCircle size={16} />
              <span>Обновить</span>
            </button>
          )}
          {hasPass && !demo && (
            <button
              className="icon"
              title="Заблокировать"
              aria-label="Заблокировать"
              onClick={() =>
                void task(async () => {
                  if (ready) await tg('close')
                  await invoke('store_lock')
                }, props.lock)
              }
            >
              <Lock size={17} />
            </button>
          )}
          <button
            className="icon"
            title="Настройки"
            aria-label="Настройки"
            onClick={() => open('settings')}
          >
            <Settings2 size={20} />
          </button>
        </div>
      </nav>

      <div className="content">
        {demo && (
          <div className="demo">
            <span>Вымышленные данные</span>
            {native && (
              <button onClick={() => toggleDemo(false)}>
                Выйти из примера <ArrowUpRight size={14} />
              </button>
            )}
          </div>
        )}
        {tab === 'contacts' ? (
          <Directory
            key={windowKey}
            contacts={data.contacts}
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
        ) : ready ? (
          <Chats
            open={(p, g) => void fromChat(p, g)}
            save={saveSelection}
            notify={notify}
            logout={() => open('logout')}
          />
        ) : (
          <Telegram data={db} save={save} ready={online} notify={notify} />
        )}
        {!modal && msg && <p className="error">{msg}</p>}
      </div>
      {modal && (
        <Modal key={modal} title={titles[modal]} close={close} wide={modal === 'import'}>
          {modal === 'loading' && <p className="muted">Получаем сведения профиля…</p>}
          {modal === 'profile' && (
            <ProfilePane
              c={current}
              demo={demo}
              saved={saved}
              warning={warn}
              edit={() => open('edit')}
              remove={() => open('delete')}
              refresh={refresh}
              save={() => saveSelection([current])}
            />
          )}
          {(modal === 'edit' || modal === 'add') && <Editor contact={current} save={edit} />}
          {modal === 'filters' && (
            <FilterForm
              start={filters}
              contacts={data.contacts}
              count={(f) => data.contacts.filter((c) => matches(c, f)).length}
              apply={(f) => {
                filter({ ...f, query: filters.query })
                close()
              }}
            />
          )}
          {modal === 'delete' && (
            <div className="stack">
              <p>
                {current.name} исчезнет из картотеки на этом компьютере. При объединении со старой копией
                запись можно восстановить.
              </p>
              <button
                className="primary red"
                disabled={busy}
                onClick={() =>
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
              </button>
              <button className="link" onClick={close}>
                Отмена
              </button>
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
              <button
                className="primary"
                onClick={() => void edit(changes).catch((e) => fail(reason(e)))}
              >
                Применить изменения
              </button>
            </div>
          )}
          {modal === 'save' && (
            <div className="stack">
              <p>{batch.length === 1 ? batch[0].name : 'Выбрано контактов · ' + batch.length}</p>
              <p className="muted">
                Сохранятся видимые поля и название чата. История сообщений останется в Telegram. Для
                контактов из списка нажмите «Обновить» в карточке, чтобы запросить описание и канал.
              </p>
              <label className="check">
                <input type="checkbox" checked={permit} onChange={(e) => allow(e.target.checked)} />У
                меня есть разрешение сохранить эти сведения.
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={outbound}
                  onChange={(e) => allowExport(e.target.checked)}
                />
                Разрешена также выгрузка в JSON.
              </label>
              <button className="link" onClick={() => void invoke('link', { target: 'terms' })}>
                Правила Telegram
                <ArrowUpRight size={14} />
              </button>
              <button
                className="primary"
                disabled={!permit || busy}
                onClick={() => {
                  const next = addMany(
                    data,
                    batch.map((c) => ({ ...c, exportable: outbound })),
                  )
                  const added = next.contacts.length - data.contacts.length
                  void task(
                    () => save(next),
                    () => {
                      close()
                      notify(
                        'Добавлено · ' +
                          added +
                          (added < batch.length ? '   Уже в контактах · ' + (batch.length - added) : ''),
                      )
                    },
                  )
                }}
              >
                Сохранить
              </button>
            </div>
          )}
          {modal === 'updates' && <Updates app={updates} task={task} busy={busy} close={close} />}
          {modal === 'settings' &&
            (demo ? (
              <div className="stack">
                <p>Пример открыт отдельно от вашей картотеки. Изменения в нём не сохраняются.</p>
                <button
                  className="primary"
                  onClick={() => {
                    if (native) toggleDemo(false)
                    else toggleDemo(true)
                  }}
                >
                  {native ? 'Вернуться к картотеке' : 'Сбросить пример'}
                </button>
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
                {!!(ready || db.api) && (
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
              <button
                className="primary red"
                disabled={busy}
                onClick={() =>
                  void task(
                    async () => {
                      if (!ready && db.api) await tg('start', db.api)
                      await tg('logout')
                      go('contacts')
                      online(false)
                      await save({ ...db, api: undefined })
                    },
                    () => {
                      jump('contacts')
                      notify('Telegram отключён')
                    },
                  )
                }
              >
                Отключить
              </button>
              <button className="link" onClick={close}>
                Отмена
              </button>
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
              <button
                className="link"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(props.executable)
                    .then(() => notify('Путь скопирован'))
                    .catch(() => fail('Скопируйте путь из поля выше.'))
                }
              >
                <Copy size={14} />
                Скопировать путь
              </button>
              <Option
                icon={<FolderOpen />}
                title="Папка JSON"
                sub={db.exportDir || 'Выберите локальную папку'}
                click={() => void task(folder)}
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!db.mcp}
                  disabled={!db.exportDir || busy}
                  onChange={(e) => {
                    const mcp = e.target.checked
                    void task(() => save({ ...db, mcp }))
                  }}
                />
                Принимать запросы MCP
              </label>
              <p className="muted">
                Файлы JSON открываются без пароля. Исключите эту папку из облачной синхронизации и
                доступа ассистента.
              </p>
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
              <button
                className="primary"
                disabled={busy || !db.exportDir}
                onClick={() =>
                  void task(next, () => {
                    open(undefined)
                    prepare([])
                  })
                }
              >
                <Check size={17} />
                Сохранить JSON
              </button>
              <button className="link" onClick={close}>
                Отмена
              </button>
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
  )
}
