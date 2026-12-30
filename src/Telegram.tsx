import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Button, Card, Form, Input, Label, Spinner } from '@heroui/react'
import { QRCodeSVG } from 'qrcode.react'
import { ArrowUpRight, LockKeyhole, QrCode, Send, UserRoundPlus } from 'lucide-react'
import { tg, reason } from './api'
import { readTelegramPair } from './telegramSetup'

type Props = {
  add: () => void
  configured: boolean
  configure: (value: boolean) => void
  ready: (value: boolean) => void
  notify: (message: string) => void
}
type Session = {
  state: 'idle' | 'loading' | 'qr' | 'password' | 'ready' | 'closing'
  link?: string
  hint?: string
}

export function Telegram(props: Props) {
  const [direct, setDirect] = useState(props.configured)
  if (direct) return <DirectLogin {...props} web={() => setDirect(false)} />
  return <WebLogin add={props.add} direct={() => setDirect(true)} />
}

function WebLogin({ add, direct }: { add: () => void; direct: () => void }) {
  const [busy, wait] = useState(false)
  const [opened, mark] = useState(false)
  const [error, fail] = useState('')
  async function launch(browser = false) {
    if (busy) return
    wait(true)
    fail('')
    try {
      if (browser) await invoke('link', { target: 'telegram-web' })
      else await invoke('telegram_web')
      // Only the window was opened. Contact cannot observe Telegram Web sign-in.
      mark(true)
    } catch (e) {
      fail(reason(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Card className="connect stack telegram-login web-login">
      <div className="web-symbol" aria-hidden>
        <Send size={25} />
      </div>
      <h2>Telegram Web</h2>
      <p className="muted">
        {opened
          ? 'Выберите человека в группе. Скопируйте его ник или ссылку и вставьте в карточку.'
          : 'На телефоне откройте Telegram → Настройки → Устройства → Подключить устройство.'}
      </p>
      <Button variant="primary" className="primary" isDisabled={busy} onPress={() => void launch()}>
        {busy ? <Spinner size="sm" /> : opened ? <ArrowUpRight size={17} /> : <QrCode size={17} />}
        {opened ? 'Открыть Telegram Web' : 'Войти по QR-коду'}
      </Button>
      <Button variant="secondary" className="secondary" onPress={add}>
        <UserRoundPlus size={16} /> Добавить контакт
      </Button>
      {!opened && <small>Участников смотрите в Telegram. В картотеку добавляйте вручную.</small>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="web-alternatives">
        {(opened || error) && (
          <Button
            variant="ghost"
            className="link"
            isDisabled={busy}
            onPress={() => void launch(true)}
          >
            Открыть в браузере
          </Button>
        )}
        <Button variant="ghost" className="link quiet" isDisabled={busy} onPress={direct}>
          Подключить через API
        </Button>
      </div>
    </Card>
  )
}

function DirectLogin({ configured, configure, ready, notify, web }: Props & { web: () => void }) {
  const [apiId, setId] = useState('')
  const [apiHash, setHash] = useState('')
  const [password, setPassword] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [reset, confirmReset] = useState(false)
  const [session, setSession] = useState<Session>({ state: configured ? 'loading' : 'idle' })
  const timer = useRef<number | undefined>(undefined)
  const generation = useRef(0)
  const active = useRef(false)

  function cancel() {
    window.clearTimeout(timer.current)
    return ++generation.current
  }
  async function request(op: 'start' | 'password' | 'status' | 'configure' | 'reset') {
    const current = cancel()
    if (op !== 'status') wait(true)
    fail('')
    try {
      if (op === 'reset') {
        await invoke('telegram_forget')
        configure(false)
        if (current !== generation.current) return
        setPassword('')
        confirmReset(false)
        setSession({ state: 'idle' })
        web()
        return
      }
      if (op === 'configure') {
        await invoke('telegram_configure', { apiId: Number(apiId), apiHash: apiHash.trim() })
        configure(true)
        setHash('')
        setId('')
        if (current !== generation.current) return
      }
      if (op === 'start' || op === 'configure') setSession({ state: 'loading' })
      const args = op === 'password' ? { password } : {}
      if (op === 'password') setPassword('')
      const state = await tg<Session>(op === 'configure' ? 'start' : op, args)
      if (current !== generation.current) return
      if (state.state === 'ready') {
        active.current = true
        ready(true)
        return
      }
      if (state.state === 'idle') {
        fail('Сессия завершена. Войдите ещё раз.')
      } else if (state.state !== 'password') {
        timer.current = window.setTimeout(() => void request('status'), 1000)
      }
      setSession(state)
    } catch (e) {
      if (current !== generation.current) return
      fail(reason(e))
      if (op !== 'password' && op !== 'reset') setSession({ state: 'idle' })
    } finally {
      if (current === generation.current) wait(false)
    }
  }

  useEffect(() => {
    if (configured) timer.current = window.setTimeout(() => void request('start'), 0)
    return () => {
      cancel()
      if (!active.current) void tg('close').catch(() => {})
    }
  }, [])

  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const raw = e.clipboardData.getData('text')
    const pair = readTelegramPair(raw)
    if (pair) {
      e.preventDefault()
      setId(String(pair.apiId))
      setHash(pair.apiHash)
      fail('')
    } else if (raw.trim().includes('\n') || raw.length > 64) {
      e.preventDefault()
      fail('Скопируйте две строки с API ID и API Hash.')
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || reset) return
    if (!configured) {
      if (!/^[1-9]\d{0,9}$/.test(apiId.trim()) || Number(apiId) > 2147483647)
        return fail('Проверьте API ID.')
      if (!/^[a-f\d]{32}$/i.test(apiHash.trim())) return fail('API Hash состоит из 32 символов.')
      void request('configure')
    } else if (session.state === 'password' && password) void request('password')
    else if (session.state === 'idle') void request('start')
  }

  return (
    <Form className="connect stack telegram-login" onSubmit={submit} autoComplete="off">
      {reset ? (
        <>
          <h2>Сбросить параметры?</h2>
          <p className="muted">
            Для подключения понадобятся ключи приложения. Действующие сеансы завершаются в Telegram
            → Устройства.
          </p>
          <Button className="primary red" isDisabled={busy} onPress={() => void request('reset')}>
            Сбросить параметры
          </Button>
          <Button
            variant="ghost"
            className="link"
            isDisabled={busy}
            onPress={() => {
              confirmReset(false)
              void request('start')
            }}
          >
            Отмена
          </Button>
        </>
      ) : !configured ? (
        <>
          <h2>Поиск через Telegram API</h2>
          <p className="muted">
            Для поиска участников внутри Contact один раз вставьте ключи своего приложения.
          </p>
          <Button
            variant="ghost"
            className="link"
            onPress={() =>
              void invoke('link', { target: 'api' }).catch(() =>
                notify('Откройте my.telegram.org в браузере.'),
              )
            }
          >
            Открыть my.telegram.org <ArrowUpRight size={14} />
          </Button>
          <Label>
            API ID
            <Input
              inputMode="numeric"
              autoComplete="off"
              disabled={busy}
              required
              value={apiId}
              onPaste={paste}
              onChange={(e) => setId(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="Номер приложения"
            />
          </Label>
          <Label>
            API Hash
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              required
              value={apiHash}
              onPaste={paste}
              onChange={(e) => setHash(e.target.value.trim())}
              placeholder="32 символа"
            />
          </Label>
          <Button className="primary" type="submit" isDisabled={busy}>
            <QrCode size={16} />
            Показать QR-код
          </Button>
        </>
      ) : session.state === 'password' ? (
        <>
          <h2>Облачный пароль</h2>
          <p className="muted">В Telegram включена двухэтапная проверка.</p>
          <Label>
            Пароль Telegram
            <Input
              autoFocus
              required
              autoComplete="off"
              type="password"
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Label>
          {session.hint && <p className="muted">Подсказка — {session.hint}</p>}
          <Button className="primary" type="submit" isDisabled={busy || !password}>
            <LockKeyhole size={16} />
            {busy ? 'Проверяем…' : 'Войти'}
          </Button>
        </>
      ) : (
        <>
          <h2>Вход в Telegram</h2>
          {session.state === 'qr' && session.link ? (
            <>
              <QRCodeSVG
                value={session.link}
                size={222}
                marginSize={4}
                level="M"
                title="QR-код для входа в Telegram"
                style={{ marginInline: 'auto', borderRadius: 14, maxWidth: '100%', height: 'auto' }}
              />
              <p className="muted">
                На телефоне откройте Telegram → Настройки → Устройства → Подключить устройство и
                отсканируйте код.
              </p>
            </>
          ) : session.state === 'idle' ? (
            <Button type="submit" className="primary" isDisabled={busy}>
              Показать QR-код
            </Button>
          ) : (
            <div className="login-progress" role="status">
              <Spinner size="sm" />
              Подключаемся…
            </div>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {configured && !reset && !busy && session.state !== 'loading' && (
        <Button
          variant="ghost"
          className="link quiet"
          onPress={() => {
            cancel()
            setPassword('')
            fail('')
            setSession({ state: 'idle' })
            confirmReset(true)
          }}
        >
          Изменить параметры приложения
        </Button>
      )}
      {!reset && (
        <Button
          type="button"
          variant="ghost"
          className="link quiet"
          isDisabled={busy}
          onPress={web}
        >
          К Telegram Web
        </Button>
      )}
    </Form>
  )
}
