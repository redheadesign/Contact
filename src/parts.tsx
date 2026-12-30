import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  X,
  ArrowUpRight,
  Pencil,
  RefreshCw,
  Trash2,
  Check,
  LockKeyhole,
  ChevronRight,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { Illustration } from './Illustration'
import {
  completeness,
  fields,
  uniq,
  handle,
  identify,
  findChannel,
  clock,
  type Contact,
  type Filters,
} from './model'

export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogBody">
        <header className="line">
          <h2>{title}</h2>
          <button className="icon pale" aria-label="Закрыть" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function Battery({ c, detail = false }: { c: Contact; detail?: boolean }) {
  const n = completeness(c)
  const missing = Object.entries(fields)
    .filter(([f]) => !c[f as keyof typeof fields])
    .map(([, s]) => s.toLowerCase())
  const label =
    'Заполнено ' + n + ' из 5' + (missing.length ? '. Не хватает полей — ' + missing.join(', ') : '')
  return (
    <span className="meter" aria-label={label} title={label}>
      <span className={'battery n' + n}>
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} className={n > i ? 'on' : ''} />
        ))}
      </span>
      {detail && <span>{n} из 5</span>}
    </span>
  )
}

export function Portrait({ c, big = false }: { c: Contact; big?: boolean }) {
  const index = (c.name.codePointAt(0) || 0) % 6
  return (
    <span aria-hidden className={'avatar a' + index + (big ? ' big' : '')}>
      {c.avatar && /^demo-[0-4]$/.test(c.avatar) ? (
        <Illustration id={c.avatar} />
      ) : (
        c.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((p) => p.slice(0, 1).toUpperCase())
          .join('') || '?'
      )}
    </span>
  )
}
export function Jump({ value, demo = false }: { value: string; demo?: boolean }) {
  if (!handle(value) || demo) return <span>{value}</span>
  return (
    <button className="link" onClick={() => void invoke('link', { target: value })}>
      {value}
      <ArrowUpRight size={14} />
    </button>
  )
}

export function FilterForm({
  contacts,
  start,
  apply,
  count,
}: {
  contacts: Contact[]
  start: Filters
  apply: (v: Filters) => void
  count: (v: Filters) => number
}) {
  const [f, set] = useState(start)
  const choices = (xs: string[]) =>
    uniq(xs)
      .sort((a, b) => a.localeCompare(b, 'ru'))
      .map((x) => <option key={x}>{x}</option>)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        apply(f)
      }}
    >
      {(
        [
          ['role', 'Должность'],
          ['company', 'Компания'],
          ['conference', 'Конференция'],
        ] as const
      ).map(([field, label]) => (
        <label key={field}>
          {label}
          <select value={f[field] || ''} onChange={(e) => set({ ...f, [field]: e.target.value })}>
            <option value="">Все</option>
            {choices(contacts.flatMap((c) => (field === 'conference' ? c.conferences : c[field])))}
          </select>
        </label>
      ))}
      <label>
        Личный канал
        <select
          value={f.hasChannel === undefined ? '' : String(f.hasChannel)}
          onChange={(e) =>
            set({ ...f, hasChannel: e.target.value === '' ? undefined : e.target.value === 'true' })
          }
        >
          <option value="">Любой</option>
          <option value="true">С каналом</option>
          <option value="false">Канал не указан</option>
        </select>
      </label>
      <label>
        Заполненность
        <select
          value={f.minCompleteness || 0}
          onChange={(e) => set({ ...f, minCompleteness: Number(e.target.value) })}
        >
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <option value={n} key={n}>
              {n === 0 ? 'Любая' : n === 5 ? '5 из 5' : 'От ' + n + ' из 5'}
            </option>
          ))}
        </select>
      </label>
      <div className="actions">
        <button type="button" className="secondary" onClick={() => apply({})}>
          Сбросить
        </button>
        <button className="primary">Показать · {count(f)}</button>
      </div>
    </form>
  )
}

export function Editor({ contact, save }: { contact: Contact; save: (c: Contact) => Promise<void> }) {
  const [c, set] = useState(contact)
  const [confs, setConfs] = useState(contact.conferences.join(', '))
  const [err, error] = useState(''),
    [busy, wait] = useState(false)
  const edit = (key: keyof Contact, v: string) => {
    const next = { ...c, [key]: v, manual: uniq([...c.manual, key]) }
    if (key === 'bio') {
      const found = identify(v)
      if (!c.manual.includes('role') && (!c.role || c.source === 'Описание')) {
        next.role = found.role
        next.source = 'Описание'
      }
      if (!c.manual.includes('company') && (!c.company || c.source === 'Описание'))
        next.company = found.company
      if (!c.manual.includes('channel') && (!c.channel || c.channelSource === 'Описание'))
        Object.assign(next, findChannel(v))
    }
    if (key === 'channel') next.channelSource = 'Вручную'
    set(next)
  }
  async function submit() {
    let channel = c.channel.trim().replace(/^https?:\/\/t\.me\//i, '@')
    if (!c.name.trim()) return error('Введите имя.')
    if (c.telegram.trim() && !handle(c.telegram)) return error('Проверьте имя пользователя Telegram.')
    if ((channel.startsWith('@') && !handle(channel)) || /^[a-z][a-z0-9+.-]*:/i.test(channel))
      return error('Укажите @канал или его название.')
    wait(true)
    try {
      await save({
        ...c,
        name: c.name.trim(),
        telegram: handle(c.telegram),
        role: c.role.trim(),
        company: c.company.trim(),
        bio: c.bio.trim(),
        channel,
        conferences:
          confs === contact.conferences.join(', ') ? contact.conferences : uniq(confs.split(',')),
        updatedAt: clock(),
      })
    } catch (e) {
      error(String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <label>
        Имя
        <input
          autoFocus
          required
          maxLength={150}
          value={c.name}
          onChange={(e) => edit('name', e.target.value)}
        />
      </label>
      <label>
        Telegram
        <input
          placeholder="@username"
          maxLength={33}
          value={c.telegram}
          onChange={(e) => edit('telegram', e.target.value)}
        />
      </label>
      <label>
        Описание
        <textarea
          rows={3}
          maxLength={4000}
          value={c.bio}
          onChange={(e) => edit('bio', e.target.value)}
        />
      </label>
      <div className="pair">
        <label>
          Должность
          <input maxLength={180} value={c.role} onChange={(e) => edit('role', e.target.value)} />
        </label>
        <label>
          Компания
          <input maxLength={180} value={c.company} onChange={(e) => edit('company', e.target.value)} />
        </label>
      </div>
      <label>
        Личный канал
        <input
          maxLength={180}
          value={c.channel}
          placeholder="@channel"
          onChange={(e) => edit('channel', e.target.value)}
        />
      </label>
      <label>
        Конференции
        <input value={confs} placeholder="Через запятую" onChange={(e) => setConfs(e.target.value)} />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={c.exportable}
          onChange={(e) => set({ ...c, exportable: e.target.checked })}
        />
        Разрешаю выгрузку этой карточки в JSON
      </label>
      {err && <p className="error">{err}</p>}
      <button disabled={busy} className="primary">
        Сохранить
      </button>
    </form>
  )
}

export function ProfilePane({
  c,
  demo,
  saved,
  edit,
  remove,
  refresh,
  save,
  warning,
}: {
  c: Contact
  demo: boolean
  saved: boolean
  edit: () => void
  remove: () => void
  refresh: () => Promise<void>
  save: () => void
  warning?: string
}) {
  const [busy, wait] = useState(false),
    [explain, toggle] = useState(false)
  const missing = Object.entries(fields)
    .filter(([k]) => !c[k as keyof typeof fields])
    .map(([, v]) => v.toLowerCase())
  return (
    <div className="stack">
      <div className="person">
        <Portrait c={c} big />
        <h2>{c.name}</h2>
        <span className="muted">{[c.role, c.company].filter(Boolean).join(' · ')}</span>
        {c.telegram && <Jump demo={demo} value={c.telegram} />}
      </div>
      {warning && <p className="error">{warning}</p>}
      {c.bio && (
        <div className="note">
          <small>О себе</small>
          <p>{c.bio}</p>
        </div>
      )}
      {c.channel && (
        <div className="datum">
          <span>
            Личный канал<small>{c.channelSource}</small>
          </span>
          <Jump demo={demo} value={c.channel} />
        </div>
      )}
      {!c.channel && c.channelSource === 'Не проверен' && (
        <div className="datum">
          <span>Личный канал</span>
          <small>Не проверен</small>
        </div>
      )}
      {!!c.conferences.length && (
        <div className="datum">
          <span>Конференции</span>
          <strong>{c.conferences.join(' · ')}</strong>
        </div>
      )}
      <button className="datum" onClick={() => toggle(!explain)} aria-expanded={explain}>
        <span>Заполненность</span>
        <Battery c={c} detail />
      </button>
      {explain && (
        <p className="muted">
          {missing.length ? 'Не заполнены поля — ' + missing.join(', ') : 'Все пять полей заполнены.'}
        </p>
      )}
      {saved && (
        <p className="muted">
          {c.source}
          {c.manual.length ? ' · Есть ручные правки' : ''} ·{' '}
          {new Date(c.updatedAt).toLocaleDateString('ru-RU')}
        </p>
      )}
      <div className="actions">
        {saved ? (
          <>
            <button
              className="icon danger"
              onClick={remove}
              title="Удалить контакт"
              aria-label="Удалить контакт"
            >
              <Trash2 size={18} />
            </button>
            {c.tgId && (
              <button
                className="secondary"
                disabled={busy}
                onClick={async () => {
                  wait(true)
                  try {
                    await refresh()
                  } finally {
                    wait(false)
                  }
                }}
              >
                <RefreshCw size={16} />
                Обновить
              </button>
            )}
            <button className="primary" onClick={edit}>
              <Pencil size={15} />
              Изменить
            </button>
          </>
        ) : (
          <button className="primary" onClick={save}>
            <Check size={17} />
            Сохранить
          </button>
        )}
      </div>
    </div>
  )
}

export function PasswordForm({
  enabled,
  submit,
}: {
  enabled: boolean
  submit: (old: string, next: string) => Promise<void>
}) {
  const [old, oldSet] = useState(''),
    [next, change] = useState(''),
    [again, repeat] = useState(''),
    [error, fail] = useState('')
  const update = async (nextPass: string) => {
    try {
      await submit(old, nextPass)
    } catch (e) {
      fail(String(e))
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (next !== again) fail('Пароли не совпадают.')
        else void update(next)
      }}
    >
      {enabled && (
        <label>
          Текущий пароль
          <input
            type="password"
            autoComplete="current-password"
            value={old}
            required
            onChange={(e) => oldSet(e.target.value)}
          />
        </label>
      )}
      <label>
        Новый пароль
        <input
          type="password"
          autoComplete="new-password"
          value={next}
          required
          minLength={8}
          placeholder="Минимум 8 символов"
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <label>
        Ещё раз
        <input
          type="password"
          autoComplete="new-password"
          value={again}
          required
          onChange={(e) => repeat(e.target.value)}
        />
      </label>
      <p className="muted">Пароль для входа в Contact на этом компьютере. Сброса по почте нет.</p>
      {error && <p className="error">{error}</p>}
      <button className="primary">
        <LockKeyhole size={16} />
        Сохранить пароль
      </button>
      {enabled && (
        <button type="button" className="link danger" onClick={() => void update('')}>
          Отключить пароль
        </button>
      )}
    </form>
  )
}
export function Option({
  icon,
  title,
  sub,
  click,
}: {
  icon: ReactNode
  title: string
  sub?: string
  click: () => void
}) {
  return (
    <button className="option" onClick={click}>
      {icon}
      <span>
        {title}
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight size={16} />
    </button>
  )
}
export function filterText(f: Filters) {
  return (
    [
      f.query,
      f.role,
      f.company,
      f.conference,
      f.hasChannel == null ? '' : f.hasChannel ? 'С каналом' : 'Канал не указан',
      f.minCompleteness ? 'От ' + f.minCompleteness + ' из 5' : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Все доступные карточки'
  )
}
