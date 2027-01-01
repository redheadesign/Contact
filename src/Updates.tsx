import { Button } from '@heroui/react'
import { CheckField } from './Kit'
import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowDownCircle, CheckCircle2 } from 'lucide-react'
import { reason } from './api'
import './updates.css'

export type UpdatesInfo = { version: string; automatic: boolean; debug?: boolean; unattended?: boolean }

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
      if (!info || pending.current || (!manual && Date.now() - last.current < (info.debug ? 120000 : 30000))) return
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
    const restored = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    refresh()
    const timer = setInterval(refresh, info?.debug ? 300000 : 60000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', restored)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', restored)
    }
  }, [automatic, check, info?.debug])
  async function toggle(enabled: boolean) {
    await invoke('update_automatic', { enabled })
    setAutomatic(enabled)
  }
  return {
    version: info?.version,
    debug: !!info?.debug,
    unattended: !!info?.unattended,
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
                  : app.debug ? 'Нерабочая сборка до беты'
                  : app.message || app.next === undefined
                    ? 'Канал стабильных выпусков'
                    : 'У вас последняя версия'}
          </small>
        </div>
      </div>
      {app.message && !installing && <p className="error">{app.message}</p>}
      <CheckField
        isSelected={app.automatic}
        isDisabled={busy || installing}
        onChange={(selected) => {
          const value = selected
          void task(() => app.toggle(value))
        }}
      >
        {app.debug && app.unattended ? 'Обновлять Debug в трее' : 'Проверять обновления автоматически'}
      </CheckField>
      {app.next && !app.message ? (
        <>
          <small>Contact перезапустится. Картотека и настройки сохранятся.</small>
          <div className="actions">
            <Button
              variant="secondary"
              className="secondary"
              isDisabled={busy || installing}
              onPress={() => {
                app.defer()
                close()
              }}
            >
              Позже
            </Button>
            <Button
              variant="primary"
              className="primary"
              isDisabled={blocked}
              onPress={() => void task(run)}
            >
              {installing ? 'Обновляем…' : 'Обновить и перезапустить'}
            </Button>
          </div>
        </>
      ) : (
        <Button
          variant="secondary"
          className="secondary"
          isDisabled={blocked}
          onPress={() => void app.check(true)}
        >
          Проверить сейчас
        </Button>
      )}
    </div>
  )
}
