import { invoke } from '@tauri-apps/api/core'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { fields, keyFor, type Contact, type Data } from './model'
import { combine, validateTransfer } from './transfer'

interface Props {
  data: Data
  save: (next: Data, backup?: boolean) => Promise<void>
  close: () => void
  notify: (message: string) => void
  mode: 'import' | 'export'
}

function message(error: unknown) {
  if (typeof error === 'string') return error
  return error instanceof Error ? error.message : 'Операцию не удалось завершить.'
}

function ContactList({
  title,
  cards,
  render,
}: {
  title: string
  cards: Contact[]
  render: (card: Contact) => ReactNode
}) {
  const [limit, setLimit] = useState(20)
  if (!cards.length) return null
  return (
    <details>
      <summary style={{ cursor: 'pointer', fontWeight: 500 }}>
        {title} · {cards.length}
      </summary>
      <div style={{ maxHeight: 208, overflow: 'auto', overflowWrap: 'anywhere' }}>
        {cards.slice(0, limit).map((c) => (
          <div key={c.id} style={{ padding: '8px 0' }}>
            {render(c)}
          </div>
        ))}
        {limit < cards.length && (
          <button type="button" className="link" onClick={() => setLimit((n) => n + 20)}>
            Показать ещё
          </button>
        )}
      </div>
    </details>
  )
}

const labels = { ...fields, telegram: 'Telegram', conferences: 'Конференции' }
const fieldNames = Object.keys(labels) as (keyof typeof labels)[]

function Differences({ here, file }: { here: Contact; file: Contact }) {
  return (
    <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
      {fieldNames.map((key) => {
        const before = here[key].toString()
        const after = file[key].toString()
        if (
          before === after ||
          (!before && !here.manual.includes(key)) ||
          (!after && !file.manual.includes(key))
        )
          return null
        return (
          <div key={key}>
            <div className="muted">{labels[key]}</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>
              {before || 'Пусто'} → {after || 'Пусто'}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
}

export function TransferDialog({ data, save, close, notify, mode }: Props) {
  const importing = mode === 'import'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [incoming, setIncoming] = useState<Contact[] | null>(null)
  const [choice, setChoice] = useState<'merge' | 'replace'>('merge')
  const [restore, setRestore] = useState<string[]>([])
  const [preferIncoming, setPreferIncoming] = useState<string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const replacing = choice === 'replace'
  const current = useMemo(() => new Map(data.contacts.map((c) => [keyFor(c), c])), [data.contacts])
  const preview = useMemo(() => {
    if (!incoming) return null
    try {
      const result = combine(data.contacts, incoming, data.deleted, choice, restore, preferIncoming)
      const keys = new Set(result.contacts.map(keyFor))
      const missing = result.removed ? data.contacts.filter((c) => !keys.has(keyFor(c))) : []
      return { result, missing }
    } catch (e) {
      return { error: message(e) }
    }
  }, [incoming, data.contacts, data.deleted, choice, restore, preferIncoming])

  async function selectFile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const values = new FormData(form)
    const password = String(values.get('password') ?? '')
    if (Array.from(password.trim()).length < 12) return setError('Введите не менее 12 символов.')
    if (!importing && password !== values.get('repeat')) return setError('Пароли не совпадают.')
    setBusy(true)
    setError('')
    try {
      const raw = await invoke<unknown>('transfer', { password, import: importing })
      if (raw === null) return
      if (importing) {
        const cards = validateTransfer(raw)
        form.reset()
        setIncoming(cards)
      } else {
        if (raw !== true) throw new Error('Не удалось сохранить файл.')
        form.reset()
        close()
        notify('Картотека сохранена в зашифрованном файле.')
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !preview?.result || (replacing && !confirmed)) return
    const { contacts, deleted, added, changed } = preview.result
    if (!replacing && !added && !changed) return close()
    setBusy(true)
    setError('')
    try {
      await save({ ...data, contacts, deleted }, true)
      close()
      notify('Картотека обновлена.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  if (!preview)
    return (
      <form className="stack" onSubmit={selectFile} noValidate>
        <p className="muted">
          {importing
            ? 'Перед импортом вы увидите изменения.'
            : 'В файле будут только контакты. Сохраните пароль отдельно.'}
        </p>
        <label>
          Пароль файла
          <input
            type="password"
            name="password"
            required
            minLength={12}
            autoFocus
            disabled={busy}
            autoComplete={importing ? 'current-password' : 'new-password'}
            placeholder="От 12 символов"
          />
        </label>
        {!importing && (
          <label>
            Повторите пароль
            <input type="password" name="repeat" required autoComplete="new-password" disabled={busy} />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Подождите…' : importing ? 'Выбрать файл' : 'Выбрать место сохранения'}
        </button>
      </form>
    )

  const { result, missing } = preview
  const noChanges = !replacing && result && !result.added && !result.changed
  return (
    <form className="stack" onSubmit={apply}>
      <div
        role="group"
        aria-label="Способ импорта"
        style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}
      >
        {(['merge', 'replace'] as const).map((method) => (
          <button
            key={method}
            type="button"
            aria-pressed={choice === method}
            className={choice === method ? 'primary' : 'secondary'}
            disabled={busy}
            onClick={() => {
              setChoice(method)
              setConfirmed(false)
              setError('')
            }}
          >
            {method === 'merge' ? 'Объединить' : 'Заменить'}
          </button>
        ))}
      </div>
      {result && (
        <>
          <div
            aria-live="polite"
            style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}
          >
            <div>
              Добавится <strong>{result.added}</strong>
            </div>
            <div>
              Изменится <strong>{result.changed}</strong>
            </div>
            <div>
              Удалится <strong>{result.removed}</strong>
            </div>
          </div>
          <p className="muted">
            {replacing
              ? 'Карточки и права выгрузки будут взяты из файла. Перед заменой сохраним резервную копию.'
              : 'Выгрузку новых и изменённых карточек нужно разрешить заново.'}
          </p>
          <ContactList
            title={replacing ? 'Вернутся в картотеку' : 'Восстановить удалённые'}
            cards={result.restorable}
            render={(c) =>
              replacing ? (
                c.name
              ) : (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={restore.includes(c.id)}
                    disabled={busy}
                    onChange={() => setRestore((ids) => toggle(ids, c.id))}
                  />
                  {c.name}
                </label>
              )
            }
          />
          {replacing && (
            <ContactList title="Исчезнут с устройства" cards={missing} render={(c) => c.name} />
          )}
          <ContactList
            title={replacing ? 'Различия' : 'Выбрать версию из файла'}
            cards={result.conflicts}
            render={(c) => {
              const here = current.get(keyFor(c))!
              return (
                <>
                  {replacing ? (
                    <strong>{here.name}</strong>
                  ) : (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={preferIncoming.includes(c.id)}
                        disabled={busy}
                        onChange={() => setPreferIncoming((ids) => toggle(ids, c.id))}
                      />
                      {here.name}
                    </label>
                  )}
                  <Differences here={here} file={c} />
                </>
              )
            }}
          />
          {replacing && (
            <label className="check">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              Подтверждаю полную замену
            </label>
          )}
        </>
      )}
      {(preview.error || error) && <p role="alert">{preview.error || error}</p>}
      <button className="primary" type="submit" disabled={busy || !result || (replacing && !confirmed)}>
        {busy
          ? 'Сохраняем…'
          : noChanges
            ? 'Готово без изменений'
            : (replacing ? 'Заменить картотеку' : 'Объединить') + ' · ' + (result?.contacts.length ?? 0)}
      </button>
      <button className="link" type="button" onClick={close} disabled={busy}>
        Отмена
      </button>
    </form>
  )
}
