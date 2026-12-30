import { Form, Label, Input, TextArea } from '@heroui/react'
import { CheckField } from './Kit'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { isPhoto } from './photos'
import type { Insight } from './insights'
import { Avatar, Button, Meter, Modal as HeroModal } from '@heroui/react'
import {
  X,
  ArrowUpRight,
  Pencil,
  RefreshCw,
  Trash2,
  Check,
  LockKeyhole,
  ChevronRight,
  Archive,
  Heart,
  ArchiveRestore,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { FilterSelect } from './FilterSelect'
import { profileInput } from './telegramSetup'
import { Illustration } from './Illustration'
import { CompanyLogo, LogoField, type LogoChange } from './CompanyLogo'
import {
  completeness,
  fields,
  uniq,
  handle,
  identify,
  findChannel,
  clock,
  type Contact,
  type ArchiveReason,
  type Review,
  profileMissing,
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
  return (
    <HeroModal.Backdrop
      isOpen
      isDismissable
      variant="blur"
      className="dialogBackdrop"
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <HeroModal.Container placement="center" scroll="inside" size={wide ? 'lg' : 'md'}>
        <HeroModal.Dialog aria-label={title} className={wide ? 'dialogBody wide' : 'dialogBody'}>
          <HeroModal.Header className="line">
            <HeroModal.Heading>{title}</HeroModal.Heading>
            <Button
              isIconOnly
              variant="ghost"
              className="icon pale"
              aria-label="Закрыть"
              onPress={close}
            >
              <X size={18} />
            </Button>
          </HeroModal.Header>
          <HeroModal.Body>{children}</HeroModal.Body>
        </HeroModal.Dialog>
      </HeroModal.Container>
    </HeroModal.Backdrop>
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
    <Meter
      aria-label={label}
      value={n}
      maxValue={5}
      valueLabel={n + ' из 5'}
      style={{ width: 'fit-content' }}
    >
      <span className={'battery n' + n} title={label} aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} className={n > i ? 'on' : ''} />
        ))}
      </span>
      {detail && <Meter.Output />}
    </Meter>
  )
}

export function ContactName({
  c,
}: {
  c: Pick<Contact, 'name' | 'company'> & Partial<Pick<Contact, 'id'>>
}) {
  return (
    <span className="contact-name">
      <span className="contact-name__text" title={c.name}>
        {c.name}
      </span>
      <CompanyLogo company={c.company} demo={c.id?.startsWith('demo-')} />
    </span>
  )
}

export const LocalPhotos = createContext<Record<string,string>>({})
export function Portrait({ c, big = false }: {
  c: Pick<Contact, 'name' | 'avatar'> & { tgId?: string }; big?: boolean
}) {
  const photo = useContext(LocalPhotos)[c.tgId || ''] || c.avatar
  const index = (c.name.codePointAt(0) || 0) % 6
  return (
    <Avatar aria-hidden size={big ? 'lg' : 'md'} className={'a' + index + (big ? ' big' : '')}>
      {isPhoto(photo) && <Avatar.Image src={photo} alt="" className="person-photo" />}
      <Avatar.Fallback>
        {c.avatar && /^demo-[0-4]$/.test(c.avatar) ? (
          <Illustration id={c.avatar} />
        ) : (
          c.name
            .trim()
            .split(/\s+/)
            .filter((p) => /^[\p{L}\p{N}]/u.test(p))
            .slice(0, 2)
            .map((p) => Array.from(p)[0]?.toUpperCase())
            .join('') || '?'
        )}
      </Avatar.Fallback>
    </Avatar>
  )
}
export function Jump({ value, demo = false }: { value: string; demo?: boolean }) {
  if (!handle(value) || demo) return <span>{value}</span>
  return (
    <Button variant="ghost" className="link" onPress={() => void invoke('link', { target: value })}>
      {value}
      <ArrowUpRight size={14} />
    </Button>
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
  const choices = (xs: string[]): [string, string][] => [
    ['', 'Все'],
    ...uniq(xs)
      .sort((a, b) => a.localeCompare(b, 'ru'))
      .map((x): [string, string] => [x, x]),
  ]
  return (
    <Form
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
        <FilterSelect
          key={field}
          label={label}
          value={f[field] || ''}
          options={choices(contacts.flatMap((c) => (field === 'conference' ? c.conferences : c[field])))}
          onChange={(value) => set({ ...f, [field]: value, insight: field === 'company' && value ? undefined : f.insight })}
        />
      ))}
      <FilterSelect
        label="Личный канал"
        value={f.hasChannel === undefined ? '' : String(f.hasChannel)}
        options={[
          ['', 'Любой'],
          ['true', 'С каналом'],
          ['false', 'Канал не указан'],
        ]}
        onChange={(value) => set({ ...f, hasChannel: value === '' ? undefined : value === 'true' })}
      />
      <FilterSelect
        label="Заполненность"
        value={String(f.minCompleteness || 0)}
        options={[0, 1, 2, 3, 4, 5].map((n) => [
          String(n),
          n === 0 ? 'Любая' : n === 5 ? '5 из 5' : 'От ' + n + ' из 5',
        ])}
        onChange={(value) => set({ ...f, minCompleteness: Number(value) })}
      />
      <div className="actions">
        <Button variant="secondary" type="button" className="secondary" onPress={() => apply({})}>
          Сбросить
        </Button>
        <Button type="submit" variant="primary" className="primary">
          Показать · {count(f)}
        </Button>
      </div>
    </Form>
  )
}

export function Editor({
  contact,
  save,
}: {
  contact: Contact
  save: (c: Contact, logo?: LogoChange) => Promise<void>
}) {
  const [c, set] = useState(contact)
  const [logo, setLogo] = useState<LogoChange>()
  const [readingLogo, setReadingLogo] = useState(false)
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
    if (busy || readingLogo) return
    let channel = c.channel.trim().replace(/^https?:\/\/t\.me\//i, '@')
    if (!c.name.trim()) return error('Введите имя.')
    if (c.telegram.trim() && !handle(c.telegram)) return error('Проверьте имя пользователя Telegram.')
    if ((channel.startsWith('@') && !handle(channel)) || /^[a-z][a-z0-9+.-]*:/i.test(channel))
      return error('Укажите @канал или его название.')
    wait(true)
    try {
      await save(
        {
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
        },
        logo,
      )
    } catch (e) {
      error(String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Form
      className="stack contact-editor"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Label>
        Имя
        <Input
          autoFocus
          required
          maxLength={150}
          value={c.name}
          onChange={(e) => edit('name', e.target.value)}
        />
      </Label>
      <Label>
        Telegram
        <Input
          placeholder="@username или ссылка t.me"
          maxLength={100}
          value={c.telegram}
          onChange={(e) => edit('telegram', profileInput(e.target.value))}
        />
      </Label>
      <Label>
        Описание
        <TextArea
          rows={3}
          maxLength={4000}
          value={c.bio}
          onChange={(e) => edit('bio', e.target.value)}
        />
      </Label>
      <div className="pair">
        <Label>
          Должность
          <Input maxLength={180} value={c.role} onChange={(e) => edit('role', e.target.value)} />
        </Label>
        <Label>
          Компания
          <Input maxLength={180} value={c.company} onChange={(e) => edit('company', e.target.value)} />
        </Label>
      </div>
      <LogoField
        company={c.company}
        value={logo}
        onChange={setLogo}
        onBusy={setReadingLogo}
        demo={c.id.startsWith('demo-')}
      />
      <Label>
        Личный канал
        <Input
          maxLength={180}
          value={c.channel}
          placeholder="@channel"
          onChange={(e) => edit('channel', e.target.value)}
        />
      </Label>
      <Label>
        Конференции
        <Input value={confs} placeholder="Через запятую" onChange={(e) => setConfs(e.target.value)} />
      </Label>
      <CheckField isSelected={c.exportable} onChange={(selected) => set({ ...c, exportable: selected })}>
        Разрешаю выгрузку этой карточки в JSON
      </CheckField>
      {err && <p className="error">{err}</p>}
      <Button type="submit" variant="primary" isDisabled={busy || readingLogo} className="primary">
        Сохранить
      </Button>
    </Form>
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
  openPost,
  insight,
  confirmCompany,
  photosOnly,
  review,
  move,
}: {
  c: Contact
  review?: Review
  move?: (reason?: ArchiveReason) => void
  demo: boolean
  saved: boolean
  edit: () => void
  remove: () => void
  refresh?: () => Promise<void>
  openPost?: () => void
  insight?: Insight
  confirmCompany?: (name: string) => void
  photosOnly?: boolean
  save: () => void
  warning?: string
}) {
  const [busy, wait] = useState(false),
    [explain, toggle] = useState(false)
  const [webError, setWebError] = useState('')
  const missing = Object.entries(fields)
    .filter(([k]) => !c[k as keyof typeof fields])
    .map(([, v]) => v.toLowerCase())
  return (
    <div className="stack">
      <div className="person">
        <Portrait c={c} big />
        <h2>
          <ContactName c={{ ...c, company: insight?.company || c.company }} />
        </h2>
        <span className="muted">{[insight?.role || c.role, c.company].filter(Boolean).join(' · ')}</span>
        {c.telegram && <Jump demo={demo} value={c.telegram} />}
        {!demo && !c.telegram && c.source === 'Telegram Web' && /^[1-9]\d{0,15}$/.test(c.tgId) && (
          <Button
            variant="ghost"
            className="link"
            onPress={() => {
              setWebError('')
              void invoke('telegram_web_person', { id: c.tgId }).catch(() =>
                setWebError('Не удалось открыть Telegram Web.'),
              )
            }}
          >
            Открыть в Telegram Web <ArrowUpRight size={14} />
          </Button>
        )}
        {openPost && (
          <Button variant="ghost" className="link" onPress={openPost}>
            Открыть сообщение <ArrowUpRight size={14} />
          </Button>
        )}
      </div>
      {warning && <p className="error">{warning}</p>}
      {webError && <p className="error" role="alert">{webError}</p>}
      {insight && (
        <div className="evidence">
          <div className="line">
            <strong>{insight.company || insight.suggestion || 'Компания не определена'}</strong>
            <small data-level={insight.confidence}>{{
              manual: 'Подтверждено', high: 'Высокая уверенность', medium: 'Средняя уверенность',
              low: 'Низкая уверенность', conflict: 'Есть противоречия', unknown: 'Мало данных',
            }[insight.confidence]}</small>
          </div>
          <small>{insight.reason}</small>
          {confirmCompany && !c.company && (insight.company || insight.suggestion) && (
            <Button className="link" variant="ghost"
              onPress={() => confirmCompany(insight.company || insight.suggestion)}>
              Подтвердить компанию
            </Button>
          )}
        </div>
      )}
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
      <Button variant="ghost" className="datum" onPress={() => toggle(!explain)} aria-expanded={explain}>
        <span>Заполненность</span>
        <Battery c={c} detail />
      </Button>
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
          {review?.analyzedAt && <> · Разбор от {new Date(review.analyzedAt).toLocaleDateString('ru-RU')}</>}
        </p>
      )}
      {move && profileMissing(c) && <small>Профиль загружен не полностью. В разбор вошли только сохранённые данные.</small>}
      {move && <div className="review-actions">
        {review?.archived ? (
          <Button variant="ghost" onPress={() => move()}><ArchiveRestore size={15}/> Вернуть в картотеку</Button>
        ) : <>
          <Button variant="ghost" onPress={() => move('manual')}><Archive size={15}/> В архив</Button>
          <Button variant="ghost" onPress={() => move('personal')}><Heart size={15}/> Личное · в архив</Button>
        </>}
      </div>}
      <div className="actions">
        {saved ? (
          <>
            <Button
              variant="ghost"
              isIconOnly
              className="icon danger"
              onPress={remove}
              aria-label="Удалить контакт"
            >
              <Trash2 size={18} />
            </Button>
            {c.tgId && refresh && (
              <Button
                variant="secondary"
                className="secondary"
                isDisabled={busy}
                onPress={async () => {
                  wait(true)
                  try {
                    await refresh()
                  } finally {
                    wait(false)
                  }
                }}
              >
                <RefreshCw size={16} />
                {photosOnly ? 'Обновить фото' : 'Обновить'}
              </Button>
            )}
            <Button variant="primary" className="primary" onPress={edit}>
              <Pencil size={15} />
              Изменить
            </Button>
          </>
        ) : (
          <Button variant="primary" className="primary" onPress={save}>
            <Check size={17} />
            Сохранить
          </Button>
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
    <Form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (next !== again) fail('Пароли не совпадают.')
        else void update(next)
      }}
    >
      {enabled && (
        <Label>
          Текущий пароль
          <Input
            type="password"
            autoComplete="current-password"
            value={old}
            required
            onChange={(e) => oldSet(e.target.value)}
          />
        </Label>
      )}
      <Label>
        Новый пароль
        <Input
          type="password"
          autoComplete="new-password"
          value={next}
          required
          minLength={8}
          placeholder="Минимум 8 символов"
          onChange={(e) => change(e.target.value)}
        />
      </Label>
      <Label>
        Ещё раз
        <Input
          type="password"
          autoComplete="new-password"
          value={again}
          required
          onChange={(e) => repeat(e.target.value)}
        />
      </Label>
      <p className="muted">Пароль для входа в Contact на этом компьютере. Сброса по почте нет.</p>
      {error && <p className="error">{error}</p>}
      <Button type="submit" variant="primary" className="primary">
        <LockKeyhole size={16} />
        Сохранить пароль
      </Button>
      {enabled && (
        <Button variant="ghost" type="button" className="link danger" onPress={() => void update('')}>
          Отключить пароль
        </Button>
      )}
    </Form>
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
    <Button className="option h-auto whitespace-normal" variant="ghost" fullWidth onPress={click}>
      {icon}
      <span>
        {title}
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight size={16} />
    </Button>
  )
}
export function filterText(f: Filters) {
  return (
    [
      f.query,
      f.role,
      f.company,
      f.conference,
      f.insight === 'review' ? 'Проверить компанию' : f.insight === 'unknown' ? 'Без компании' :
        f.insight === 'missing' ? 'Профиль не загружен полностью' : '',
      f.hasChannel == null ? '' : f.hasChannel ? 'С каналом' : 'Канал не указан',
      f.minCompleteness ? 'От ' + f.minCompleteness + ' из 5' : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Все доступные карточки'
  )
}
