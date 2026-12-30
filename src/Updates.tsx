import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowDownCircle, CheckCircle2 } from 'lucide-react'
import { reason } from './api'
import './updates.css'

export type UpdatesInfo = { version: string; automatic: boolean }

export function useUpdates(info?: UpdatesInfo) {
  const [automatic, setAutomatic] = useState(!!info?.automatic)
  const [next, setNext] = useState<string | null>()
  const [checking, setChecking] = useState(false)
  const [message, showError] = useState('')
  const [later, defer] = useState('')
  const pending = useRef(false)
  const last = useRef(0)
  const check = useCallback(
    async (manual = false) => {
      if (!info || pending.current || (!manual && Date.now() - last.current < 30000)) return
      last.current = Date.now()
      pending.current = true
      setChecking(true)
      showError('')
      try {
        setNext(await invoke<string | null>('update_check'))
      } catch (e) {
        showError(reason(e))
      } finally {
        setChecking(false)
        pending.current = false
      }
    },
    [info],
  )
  useEffect(() => {
    if (!automatic) return
    const refresh = () => void check()
    refresh()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [automatic, check])
  async function toggle(enabled: boolean) {
    await invoke('update_automatic', { enabled })
    setAutomatic(enabled)
  }
  return {
    version: info?.version,
    automatic,
    toggle,
    next,
    checking,
    message,
    check,
    notice: next && next !== later,
    defer: () => defer(next || ''),
  }
}

type Task = (fn: () => Promise<void>, finish?: () => void) => Promise<void>

export function Updates({
  app,
  busy,
  task,
  close,
}: {
  app: ReturnType<typeof useUpdates>
  busy: boolean
  task: Task
  close: () => void
}) {
  const [installing, install] = useState(false)
  const blocked = busy || installing || app.checking
  const run = async () => {
    install(true)
    try {
      await invoke('update_install', { version: app.next })
    } catch (e) {
      install(false)
      throw e
    }
  }
  return (
    <div className="stack">
      <div className="version-line" role="status">
        {app.next ? <ArrowDownCircle size={26} /> : <CheckCircle2 size={26} />}
        <div>
          <strong>{app.next ? 'Доступна версия ' + app.next : 'Contact ' + app.version}</strong>
          <small>
            {installing
              ? 'Загрузка и проверка подписи…'
              : app.checking
                ? 'Проверяем GitHub…'
                : app.next
                  ? 'Сейчас установлена ' + app.version
                  : app.message || app.next === undefined
                    ? 'Канал стабильных выпусков'
                    : 'У вас последняя версия'}
          </small>
        </div>
      </div>
      {app.message && !installing && <p className="error">{app.message}</p>}
      <label className="check">
        <input
          type="checkbox"
          checked={app.automatic}
          disabled={busy || installing}
          onChange={(e) => {
            const value = e.currentTarget.checked
            void task(() => app.toggle(value))
          }}
        />
        Проверять обновления автоматически
      </label>
      {app.next && !app.message ? (
        <>
          <small>Contact перезапустится. Картотека и настройки сохранятся.</small>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy || installing}
              onClick={() => {
                app.defer()
                close()
              }}
            >
              Позже
            </button>
            <button className="primary" disabled={blocked} onClick={() => void task(run)}>
              {installing ? 'Обновляем…' : 'Обновить и перезапустить'}
            </button>
          </div>
        </>
      ) : (
        <button className="secondary" disabled={blocked} onClick={() => void app.check(true)}>
          Проверить сейчас
        </button>
      )}
    </div>
  )
}
