import { Avatar, Button, Disclosure, Form, Input, Label, Meter, TextArea } from '@heroui/react'
import { Button as ChipButton, CheckField } from './Kit'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { chatPreviewId, commonChats, lookupChat, type ChatList, type WebChat } from './commonChats'
import { connectWeb } from './webConnection'
import { isPhoto } from './photos'
import { lookupKey, type Insight } from './insights'
import { EmployerLookup } from './EmployerLookup'
import { companyBadge, evidenceDetails } from './evidence'
import { channelDetails, citationLink, isGroupId } from './telegramCards'
import demoTransfer from './demo-transfer.svg'
import {
  ArrowUpRight,
  Ellipsis,
  Send,
  Pencil,
  RefreshCw,
  Trash2,
  Check,
  LockKeyhole,
  ChevronRight,
  Archive,
  Heart,
  ArchiveRestore,
  Building2,
  BriefcaseBusiness,
  ChevronDown,
  X,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { FilterSelect } from './FilterSelect'
import { profileInput } from './telegramSetup'
import { Illustration } from './Illustration'
import { CompanyLogo, LogoField, type LogoChange } from './CompanyLogo'
import './profile.css'
import {
  accepted,
  hasFilters,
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

function missingFields(contact: Contact) {
  const c = accepted(contact)
  return Object.entries(fields)
    .filter(([field]) => !c[field as keyof typeof fields].trim())
    .map(([, label]) => label.toLowerCase())
}

export function Battery({ c, detail = false }: { c: Contact; detail?: boolean }) {
  const missing = missingFields(c)
  const n = Object.keys(fields).length - missing.length
  const label =
    'Заполнено ' + n + ' из 5' + (missing.length ? '. Не хватает полей — ' + missing.join(', ') : '')
  return (
    <Meter
      render={props => <div {...props} role="meter" />}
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
      className="stack profile-form filter-form"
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
          value={field === 'company' && f.insight === 'lookup' ? ':lookup' : f[field] || ''}
          options={field === 'company' ? [['', 'Все'], [':lookup', 'Уточнить через Codex'],
            ...choices(contacts.map(c => c.company)).slice(1)] :
            choices(contacts.flatMap((c) => field === 'conference' ? c.conferences : c[field]))}
          onChange={(value) => set(field === 'company'
            ? {...f,company:value === ':lookup' ? '' : value, insight:value === ':lookup' ? 'lookup' : undefined}
            : {...f,[field]:value})}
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
        {hasFilters(f) && <Button variant="secondary" type="button" className="secondary" onPress={() => apply({})}>
          Сбросить
        </Button>}
        <Button type="submit" variant="primary" className="primary">
          Показать {count(f)}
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
  const [c, set] = useState(() => accepted(contact))
  const [logo, setLogo] = useState<LogoChange>()
  const [readingLogo, setReadingLogo] = useState(false)
  const [confs, setConfs] = useState(contact.conferences.join(', '))
  const [err, error] = useState(''),
    [busy, wait] = useState(false)
  const edit = (key: keyof Contact, v: string) => {
    const next = { ...c, [key]: v, manual: uniq([...c.manual, key]) }
    if (['name', 'telegram', 'bio', 'channel'].includes(key)) next.proof = undefined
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
    if (key === 'channel') {
      next.channelSource = 'Вручную'
      next.channelState = undefined
    }
    if (key === 'channel' || next.channel !== c.channel) {
      next.channelTitle = undefined
      next.channelAvatar = undefined
      next.channelPreview = undefined
      next.channelPeerId = undefined
      next.channelBio = undefined
      next.channelPosts = undefined
    }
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
      const conferences = confs === contact.conferences.join(', ') ? contact.conferences : uniq(confs.split(','))
      await save(
        {
          ...c,
          name: c.name.trim(),
          telegram: handle(c.telegram),
          role: c.role.trim(),
          company: c.company.trim(),
          bio: c.bio.trim(),
          channel,
          conferences,
          chatRefs: c.chatRefs?.filter(ref => conferences.includes(ref.title)),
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
      className="stack profile-form contact-editor"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="pair">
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
            placeholder="@username"
            maxLength={100}
            value={c.telegram}
            onChange={(e) => edit('telegram', profileInput(e.target.value))}
          />
        </Label>
      </div>
      <Label>
        Описание
        <TextArea
          rows={2}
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
      <div className="pair">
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
      </div>
      <CheckField isSelected={c.exportable} onChange={(selected) => set({ ...c, exportable: selected })}>
        Разрешить выгрузку карточки в JSON
      </CheckField>
      {err && <p className="error">{err}</p>}
      <Button type="submit" variant="primary" isDisabled={busy || readingLogo} className="primary">
        Сохранить
      </Button>
    </Form>
  )
}

function postDate(value: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === today.toDateString()) return 'Сегодня, ' + time
  if (date.toDateString() === yesterday.toDateString()) return 'Вчера, ' + time
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'short',
    year: today.getFullYear() === date.getFullYear() ? undefined : 'numeric',
  })
}

function ChannelCard({ c, demo, fail }: { c: Contact; demo: boolean; fail: (message: string) => void }) {
  const channel = channelDetails(c)
  if (!channel) return null
  const { title, username, label, post, postTarget } = channel
  const peer = c.channelState === 'available' && c.channelSource.startsWith('Профиль') &&
    c.channelPeerId && isGroupId(c.channelPeerId) ? c.channelPeerId : undefined
  const sample = demo && c.id === 'demo-0' && title === 'Пиксель в среду'
  const thumbnail = sample ? demoTransfer : channel.thumbnail
  const text = post?.text || 'Публикация с медиа'
  const date = post && postDate(post.date)
  async function open(target: string) {
    fail('')
    try {
      if (!target && peer) await invoke('telegram_web_group', {id:peer, broadcast:true})
      else await invoke('link', { target })
    } catch {
      fail(target && target === postTarget ? 'Не удалось открыть публикацию в Telegram.' : 'Не удалось открыть канал в Telegram.')
    }
  }
  const heading = (
    <>
      <span className="channel-icon" aria-hidden>
        {sample ? (
          <svg width="66%" height="66%" viewBox="0 0 20 20">
            <path fill="#d0eeff" d="M3 3 11 1 17 8 9 10Z" />
            <path fill="#84b4ff" d="M3 3 9 10 9 19 3 12Z" />
            <path fill="#dcff7d" d="M9 10 17 8 17 16 9 19Z" />
          </svg>
        ) : <Portrait c={{ name: title.replace(/^@/, ''), avatar: channel.avatar }} />}
      </span>
      <span className="channel-name">
        <strong>{title}</strong>
        {!post && username && username !== title && <small>{username}</small>}
      </span>
      {date && <time dateTime={post.date}>{date}</time>}
      {(username || peer) && !demo && <ArrowUpRight size={15} />}
    </>
  )
  return (
    <section className="profile-channel" aria-label={label}>
      <div className={'channel-card' + (post ? ' with-post' : '')}>
        <div className="channel-copy">
          {(username || peer) && !demo ? (
            <Button className="channel-heading" variant="ghost" aria-label={'Открыть канал ' + title}
              onPress={() => void open(username)}>{heading}</Button>
          ) : <div className="channel-heading">{heading}</div>}
          {post && (postTarget && !demo ? (
            <Button className="channel-post" variant="ghost" aria-label={'Открыть публикацию. ' + text}
              onPress={() => void open(postTarget)}>
              <span>{text}</span>
              {thumbnail && <img className="channel-thumbnail" src={thumbnail} alt="" />}
            </Button>
          ) : <p className="channel-post"><span>{text}</span>
            {thumbnail && <img className="channel-thumbnail" src={thumbnail} alt="" />}</p>)}
        </div>
      </div>
    </section>
  )
}

function CommonChats({ c, demo, photos, collecting, fail }: {
  c: Contact; demo: boolean; photos?: Record<string, string>; collecting?: boolean
  fail: (message: string) => void
}) {
  const operation = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState('')
  const [expanded, expand] = useState(false)
  const [resolved, remember] = useState<Map<string, WebChat>>(() => new Map())
  useEffect(() => () => { operation.current?.abort() }, [])
  const chats = commonChats(c)
  if (!chats.length) return null
  const telegram = !!(c.tgId || demo || c.chatRefs?.length)
  const label = telegram ? chats.length > 1 ? 'Общие чаты' : 'Общий чат' : 'Конференции'
  async function open(id: string, title: string) {
    if (operation.current) return
    const action = new AbortController()
    operation.current = action
    fail('')
    try {
      if (!id) {
        if (collecting) return fail('Для этого чата нужно уточнить адрес. Откройте его после сбора профилей.')
        setLoading(title)
        await connectWeb(action.signal, () => {})
        action.signal.throwIfAborted()
        const list = await invoke<ChatList>('telegram_web_groups')
        action.signal.throwIfAborted()
        const chat = lookupChat(title, list)
        if (!chat) return fail('Чат не найден или есть одноимённые группы. Повторно выберите чат через «+».')
        remember(old => new Map(old).set(title, chat))
        id = chat.id
      }
      await invoke('telegram_web_group', { id })
    } catch {
      if (!action.signal.aborted) fail('Не удалось открыть общий чат в Telegram Web.')
    } finally {
      if (!action.signal.aborted) setLoading('')
      operation.current = null
    }
  }
  return (
    <div className="profile-fact common-chats">
      <span>{label}</span>
      <div className="profile-groups" role="group" aria-label={label}>
        {(chats.length > 6 && !expanded ? chats.slice(0, 5) : chats).map(row => {
          const title = row.title
          const chat = !row.id ? resolved.get(title) : undefined
          const id = chat?.id ?? row.id
          const avatar = chat?.avatar ?? photos?.[id || chatPreviewId(c,row)]
          const preview = <>
            <Portrait c={{name:title.replace(/^[^\p{L}\p{N}]+/u,'') || title, avatar}} />
            <span className="chat-name" dir="auto">{title}</span>
          </>
          const key = row.id ? 'peer:' + row.id : 'name:' + title
          if (demo || (!id && !c.tgId)) return <span key={key} className="chat-bubble">{preview}</span>
          return <ChipButton key={key} size="sm" variant="secondary" className="chat-bubble"
            title={title.length > 30 ? title : undefined}
            aria-label={'Открыть чат ' + title} isPending={loading === title}
            onPress={() => void open(id, title)}>
            {preview}
          </ChipButton>
        })}
        {chats.length > 6 && <ChipButton size="sm" variant="secondary" className="chat-bubble chat-overflow"
          aria-expanded={expanded} aria-label={expanded ? 'Свернуть список' : 'Показать все ' + chats.length}
          onPress={() => expand(!expanded)}>
          {expanded ? 'Свернуть' : '+' + (chats.length - 5)}
        </ChipButton>}
      </div>
    </div>
  )
}

export function ProfilePane({
  c,
  chatPhotos,
  collecting,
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
  rejectCompany,
  confirmRole,
  rejectRole,
  photosOnly,
  review,
  move,
}: {
  c: Contact
  chatPhotos?: Record<string,string>
  collecting?: boolean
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
  rejectCompany?: () => void
  confirmRole?: (name: string) => void
  rejectRole?: () => void
  photosOnly?: boolean
  save: () => void
  warning?: string
}) {
  const [busy, wait] = useState(false)
  const [more, expand] = useState(false)
  const [webError, setWebError] = useState('')
  type Field = 'company' | 'role'
  const [confirming, setConfirming] = useState<Field>()
  const [details, setDetails] = useState<Field>()
  const role = insight?.role ?? c.role
  const company = insight ? companyBadge(insight) : c.company
  const canDecide = saved && !demo && !!insight
  const showCompany = company && !(canDecide && insight.confidence === 'medium')
  const showRole = role && (canDecide || !c.name.toLowerCase().includes(role.toLowerCase()))
  const pinned = canDecide && (company || insight.suggestion || insight.review)
    ? !company && insight.roleSuggestion && !insight.suggestion ? 'role' : 'company' : undefined
  const field = details ?? pinned
  const isRole = field === 'role'
  const suggested = isRole ? role || insight?.roleSuggestion : company || insight?.suggestion
  const confirm = isRole ? confirmRole : confirmCompany
  const reject = isRole ? rejectRole : rejectCompany
  const evidence = canDecide && field ? evidenceDetails(c, field) : undefined
  const manual = isRole ? c.manual.includes('role') : insight?.confidence === 'manual'
  const toggle = (choice: Field) => setDetails(details === choice ? undefined : choice)
  const username = !demo && handle(c.telegram)
  const webProfile = !demo && !c.telegram && c.source === 'Telegram Web' && /^[1-9]\d{0,15}$/.test(c.tgId)
  const restore = review?.archived ? move : undefined
  const query = canDecide && !restore && insight ? lookupKey(c, insight) : ''
  const lookup = query && confirmCompany && <EmployerLookup key={c.id + query} id={c.id} query={query}
    confirm={name=>{setConfirming('company'); setDetails(undefined); confirmCompany(name)}}/>
  const canWrite = username || webProfile
  const justConfirmed = confirming && c.manual.includes(confirming) && c[confirming]
  const missing = missingFields(c)

  async function message() {
    setWebError('')
    try {
      if (username) await invoke('link', { target: username })
      else if (webProfile) await invoke('telegram_web_person', { id: c.tgId })
    } catch {
      setWebError(webProfile ? 'Не удалось открыть Telegram Web.' : 'Не удалось открыть Telegram.')
    }
  }

  return (
    <article className="contact-profile">
      <div className="profile-identity">
        <div className="profile-portrait">
          <Portrait c={c} big />
          {company && canDecide ? (
            <Button className="profile-logo" isIconOnly variant="ghost"
              aria-label={'Источник компании ' + company} aria-expanded={details === 'company'}
              onPress={() => toggle('company')}>
              <CompanyLogo company={company} decorative />
            </Button>
          ) : <CompanyLogo company={company} demo={demo} />}
        </div>
        <h2>{c.name}{isPhoto(c.statusIcon) && <img className="premium-icon" src={c.statusIcon}
          alt={c.statusPackTitle ? 'Набор эмодзи «' + c.statusPackTitle + '»' : 'Статус Premium'}
          title={c.statusPackTitle}/>}</h2>
        {(showRole || showCompany) && (
          <p>
            {showRole && (canDecide ? (
              <Button variant="ghost" className="profile-company" aria-expanded={details === 'role'}
                aria-label={'Почему ' + role} onPress={() => toggle('role')}>
                {role}
              </Button>
            ) : role)}
            {showRole && showCompany && ', '}
            {showCompany && (canDecide ? (
              <Button variant="ghost" className="profile-company" aria-expanded={details === 'company'}
                aria-label={'Почему ' + company} onPress={() => toggle('company')}>
                {company}
              </Button>
            ) : company)}
          </p>
        )}
      </div>
      <div className="profile-controls">
        {!saved ? (
          <Button variant="primary" className="primary" onPress={save}>
            <Check size={17} /> Сохранить
          </Button>
        ) : restore ? (
          <Button variant="primary" className="primary" onPress={() => restore()}>
            <ArchiveRestore size={16}/> Вернуть в картотеку
          </Button>
        ) : canWrite && (
          <Button
            variant="primary"
            className="primary"
            aria-label={webProfile ? 'Открыть в Telegram Web' : 'Написать в Telegram'}
            onPress={message}
          >
            <Send size={16} /> {webProfile ? 'Открыть чат' : 'Написать'}
          </Button>
        )}
        {saved && (
          <>
            <Button
              variant={canWrite || restore ? 'secondary' : 'primary'}
              className={canWrite || restore ? 'secondary' : 'primary'}
              onPress={edit}
            >
              <Pencil size={15} /> Изменить
            </Button>
            <Button
              variant="secondary"
              className="profile-more secondary"
              isIconOnly
              aria-label="Другие действия"
              aria-expanded={more}
              onPress={() => expand(!more)}
            >
              <span title="Другие действия"><Ellipsis size={19} /></span>
            </Button>
          </>
        )}
      </div>
      {saved && more && (
        <div className="profile-commands" role="group" aria-label="Действия с контактом">
          {c.tgId && refresh && (
            <Button
              variant="ghost"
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
              <RefreshCw size={16} /> {photosOnly ? 'Обновить фото' : 'Обновить'}
            </Button>
          )}
          {move && !restore && (
            <>
              <Button variant="ghost" onPress={() => move('manual')}><Archive size={16}/> В архив</Button>
              <Button variant="ghost" onPress={() => move('personal')}><Heart size={16}/> Личное в архив</Button>
            </>
          )}
          <Button variant="ghost" className="danger" onPress={remove}><Trash2 size={16} /> Удалить контакт</Button>
          {!pinned && lookup}
        </div>
      )}
      {warning && <p className="error">{warning}</p>}
      {webError && <p className="error" role="alert">{webError}</p>}
      {evidence && insight && field && (
        <div className="profile-evidence">
          <Button variant="ghost" className="evidence-heading" aria-expanded={!!details}
            onPress={() => toggle(field)}>
            {!isRole && suggested ? <CompanyLogo company={suggested} decorative /> :
              <span className="evidence-icon">{isRole ? <BriefcaseBusiness size={19}/> : <Building2 size={19}/>}</span>}
            <span className="evidence-name">
              <strong>{suggested || (isRole ? 'Должность' : 'Компания')}</strong>
              <small>{evidence.label}</small>
            </span>
            <ChevronDown size={17} aria-hidden />
          </Button>
          {details && <div className="evidence-details">
          {evidence.lines.map((line, i) => {
            const link = !demo && citationLink(c, line)
            if (!link) return <small key={i}>{line.text}</small>
            return <Button key={i} variant="ghost" className="link evidence-source"
              aria-label={link.label + '. ' + line.text}
              onPress={async () => {
                setWebError('')
                try {
                  if (link.peer) await invoke('telegram_web_group', {id:link.peer, broadcast:true})
                  else await invoke('link', {target:link.target})
                } catch { setWebError('Не удалось открыть источник в Telegram.') }
              }}>
              {line.text}
            </Button>
          })}
          <div className="profile-decisions">
            {suggested && !manual && confirm && (
              <Button className="link" variant="ghost" onPress={() => {
                setConfirming(field)
                setDetails(undefined)
                confirm(suggested)
              }}>
                <Check size={16} /> {isRole ? 'Подтвердить должность' : 'Подтвердить компанию'}
              </Button>
            )}
            <Button className="link" variant="ghost" onPress={edit}>
              <Pencil size={14} /> Исправить
            </Button>
            {reject && !manual && (
              <Button className="link danger" variant="ghost" onPress={() => {
                setConfirming(undefined)
                setDetails(undefined)
                reject()
              }}>
                <X size={15} /> Отклонить
              </Button>
            )}
            {insight.roleSuggestion && !isRole && (
              <Button className="link" variant="ghost" onPress={() => setDetails('role')}>Проверить должность</Button>
            )}
          </div>
          {lookup}
          </div>}
        </div>
      )}
      {justConfirmed && confirming !== field && (
        <small role="status" className="profile-confirmed"><Check size={16} /> Подтверждено</small>
      )}
      <ChannelCard c={c} demo={demo} fail={setWebError} />
      <div className="profile-facts">
        {c.bio && <p className="profile-bio" dir="auto">{c.bio}</p>}
        {c.telegram && (
          <div className="profile-fact">
            <span>Telegram</span>
            <Jump demo={demo} value={c.telegram} />
          </div>
        )}
        {webProfile && (!saved || restore) && (
          <div className="profile-fact">
            <span>Telegram</span>
            <Button variant="ghost" className="link" aria-label="Открыть в Telegram Web" onPress={message}>
              Открыть в Web <ArrowUpRight size={14} />
            </Button>
          </div>
        )}
        <CommonChats key={c.id} c={c} demo={demo} photos={chatPhotos} collecting={collecting} fail={setWebError} />
        {openPost && (
          <div className="profile-fact">
            <span>Источник</span>
            <Button variant="ghost" className="link" onPress={openPost}>
              Открыть сообщение <ArrowUpRight size={14} />
            </Button>
          </div>
        )}
        <Disclosure className="profile-meta">
          <Disclosure.Trigger className="profile-fact">
            <span>Заполненность</span>
            <Battery c={c} detail />
            <Disclosure.Indicator />
          </Disclosure.Trigger>
          <Disclosure.Content>
            <Disclosure.Body className="profile-details">
              <p>{missing.length ? 'Не заполнены поля — ' + missing.join(', ') : 'Все пять полей заполнены.'}</p>
              {profileMissing(c) && <p>Профиль загружен частично. Личный канал не проверен.</p>}
              {insight && !evidence && <p>{insight.reason}</p>}
              {c.statusPackTitle && <p>Набор эмодзи «{c.statusPackTitle}»</p>}
              {c.channel && c.channelSource && <p>Источник канала — {c.channelSource.toLowerCase()}</p>}
              {saved && (
                <div>
                  <p>Источник — {c.source}{c.manual.length ? ', с ручными правками' : ''}</p>
                  <p>Обновлено {new Date(c.updatedAt).toLocaleDateString('ru-RU')}</p>
                  <p>{review?.codexRevision && review.analyzedAt
                    ? 'Проверено в Codex ' + new Date(review.analyzedAt).toLocaleDateString('ru-RU')
                    : 'Codex ещё не проверял этот контакт'}</p>
                </div>
              )}
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      </div>
    </article>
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
      className="stack profile-form password-form"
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
        Повторите пароль
        <Input
          type="password"
          autoComplete="new-password"
          value={again}
          required
          onChange={(e) => repeat(e.target.value)}
        />
      </Label>
      <p className="muted">Пароль действует на этом компьютере. Сбросить по почте его нельзя.</p>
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
        f.insight === 'missing' ? 'Профиль не загружен полностью' : f.insight === 'lookup' ? 'Уточнить через Codex' : '',
      f.hasChannel == null ? '' : f.hasChannel ? 'С каналом' : 'Канал не указан',
      f.minCompleteness ? 'От ' + f.minCompleteness + ' из 5' : '',
    ]
      .filter(Boolean)
      .join(', ') || 'Все доступные карточки'
  )
}
