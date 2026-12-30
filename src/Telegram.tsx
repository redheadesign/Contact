import { useEffect, useRef, useState, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { QRCodeSVG } from 'qrcode.react'
import { ArrowUpRight, LockKeyhole, QrCode } from 'lucide-react'
import type { Data } from './model'

type Props = {
  data: Data
  save: (next: Data, backup?: boolean) => Promise<void>
  ready: (value: boolean) => void
  notify: (s: string) => void
}
type Session = {
  state: 'idle' | 'loading' | 'qr' | 'password' | 'ready' | 'closing'
  link?: string
  hint?: string
}

export function Telegram({ data, save, ready, notify }: Props) {
  const [apiId, setId] = useState(data.api?.apiId.toString() ?? '')
  const [apiHash, setHash] = useState(data.api?.apiHash ?? '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [session, setSession] = useState<Session>({ state: data.api ? 'loading' : 'idle' })
  const latest = useRef({ data, save, ready, notify })
  latest.current = { data, save, ready, notify }
  const generation = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const api = useRef(data.api)

  function cancelPolling() {
    window.clearTimeout(timer.current)
    return ++generation.current
  }

  async function request(op: 'start' | 'status' | 'password' | 'close', args: object = {}) {
    const current = cancelPolling()
    if (op !== 'status') setBusy(true)
    setError('')
    try {
      const state = await invoke<Session>('telegram', { op, args })
      if (current !== generation.current) return
      if (op === 'close') {
        setSession({ state: 'idle' })
        return
      }
      if (state.state === 'ready') {
        const credentials = api.current
        const prev = latest.current.data
        if (
          credentials &&
          (prev.api?.apiId !== credentials.apiId || prev.api.apiHash !== credentials.apiHash)
        ) {
          try {
            await latest.current.save({ ...prev, api: credentials })
          } catch {
            if (current === generation.current)
              latest.current.notify(
                'Telegram подключён, но ключи не сохранены. При следующем входе введите их ещё раз.',
              )
          }
        }
        if (current === generation.current) latest.current.ready(true)
        return
      }
      if (state.state === 'idle') {
        setError('Сессия завершена. Подключите Telegram ещё раз.')
      } else if (state.state !== 'password') {
        timer.current = window.setTimeout(() => void request('status'), 1000)
      }
      setSession(state)
    } catch (reason) {
      if (current !== generation.current) return
      setError(
        typeof reason === 'string' ? reason : 'Не удалось подключиться к Telegram. Попробуйте ещё раз.',
      )
      if (op !== 'password') setSession({ state: 'idle' })
    } finally {
      if (current === generation.current) setBusy(false)
    }
  }

  useEffect(() => {
    // Defer one tick to avoid duplicate client starts when React remounts in development.
    const stored = api.current
    if (stored) timer.current = window.setTimeout(() => void request('start', stored), 0)
    return () => {
      cancelPolling()
    }
  }, [])

  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (session.state === 'password') {
      if (!password) return
      void request('password', { password })
      setPassword('')
    } else if (session.state === 'idle') {
      if (!/^[1-9]\d{0,9}$/.test(apiId.trim()) || Number(apiId) > 2147483647) {
        setError('API ID должен быть положительным числом.')
        return
      }
      if (!/^[\da-f]{32}$/i.test(apiHash.trim())) {
        setError('API Hash состоит из 32 символов. Скопируйте его целиком.')
        return
      }
      api.current = { apiId: Number(apiId), apiHash: apiHash.trim() }
      setSession({ state: 'loading' })
      void request('start', api.current)
    }
  }

  return (
    <form
      className="connect stack"
      onSubmit={submit}
      autoComplete="off"
      style={{ width: 380, maxWidth: '100%', marginInline: 'auto' }}
    >
      {session.state === 'idle' ? (
        <>
          <h2>Подключить Telegram</h2>
          <p className="muted">
            Создайте приложение в разделе API development tools. Ключи сохранятся на этом компьютере
            после входа.
          </p>
          <button
            type="button"
            className="link"
            style={{ alignSelf: 'flex-start' }}
            onClick={() =>
              void invoke('link', { target: 'api' }).catch(() =>
                notify('Откройте my.telegram.org в браузере.'),
              )
            }
          >
            Получить ключи на my.telegram.org <ArrowUpRight size={14} aria-hidden />
          </button>
          <label>
            API ID
            <input
              value={apiId}
              onChange={(e) => setId(e.target.value)}
              inputMode="numeric"
              placeholder="Числовой идентификатор"
              autoComplete="off"
              disabled={busy}
              required
            />
          </label>
          <label>
            API Hash
            <input
              type="password"
              value={apiHash}
              onChange={(e) => setHash(e.target.value)}
              placeholder="32 символа"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              required
            />
          </label>
          <button className="primary" type="submit" disabled={busy}>
            <QrCode size={16} aria-hidden /> Показать QR-код
          </button>
        </>
      ) : session.state === 'password' ? (
        <>
          <h2>Облачный пароль</h2>
          <p className="muted">В Telegram включена двухэтапная проверка.</p>
          <label>
            Пароль Telegram
            <input
              type="password"
              autoComplete="off"
              value={password}
              autoFocus
              required
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {session.hint && (
            <p className="muted" style={{ overflowWrap: 'anywhere' }}>
              Подсказка — {session.hint}
            </p>
          )}
          <button type="submit" className="primary" disabled={busy || !password}>
            <LockKeyhole size={16} aria-hidden />
            {busy ? 'Проверяем…' : 'Войти'}
          </button>
        </>
      ) : (
        <>
          <h2>Вход в Telegram</h2>
          {session.state === 'qr' && session.link ? (
            <>
              <QRCodeSVG
                value={session.link}
                size={208}
                marginSize={4}
                level="M"
                title="QR-код для входа в Telegram"
                style={{ marginInline: 'auto', borderRadius: 12, maxWidth: '100%', height: 'auto' }}
              />
              <p className="muted">
                На телефоне откройте Telegram → Настройки → Устройства → Подключить устройство.
                Отсканируйте код.
              </p>
            </>
          ) : (
            <p className="muted" role="status">
              {session.state === 'closing' ? 'Завершаем сеанс…' : 'Подключаемся…'}
            </p>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {session.state !== 'idle' && (
        <button
          className="secondary"
          type="button"
          disabled={busy}
          onClick={() => {
            setPassword('')
            void request('close')
          }}
        >
          Назад
        </button>
      )}
    </form>
  )
}
