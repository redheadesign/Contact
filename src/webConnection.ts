import { invoke } from '@tauri-apps/api/core'

type SessionState = 'loading' | 'login' | 'ready'
let connecting: AbortSignal | undefined

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    function stop() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', stop, { once: true })
  })
}

// Probe the session without reading any conversations. A cold WebView may
// still be loading the user's existing session and must not flash on screen.
export async function connectWeb(signal: AbortSignal, onLogin: () => void): Promise<void> {
  signal.throwIfAborted()
  if (connecting && !connecting.aborted) throw new Error('Telegram уже подключается.')
  connecting = signal
  let shown = false
  try {
    await invoke('telegram_web_background')
    let deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      const state = await invoke<SessionState>('telegram_web_status')
      signal.throwIfAborted()
      if (state === 'ready') {
        if (shown) {
          await invoke('telegram_web_hide')
          shown = false
        }
        signal.throwIfAborted()
        return
      }
      if (state === 'login' && !shown) {
        onLogin()
        signal.throwIfAborted()
        shown = true
        await invoke('telegram_web')
        signal.throwIfAborted()
        deadline = Date.now() + 300_000
      }
      await pause(shown ? 800 : 350, signal)
    }
    throw new Error(shown ? 'Время входа истекло. Попробуйте ещё раз.' : 'Telegram не загрузился. Проверьте соединение и повторите.')
  } finally {
    // An aborted probe may finish after a retry has opened its own QR.
    if (connecting === signal) {
      connecting = undefined
      if (shown) await invoke('telegram_web_hide').catch(() => {})
    }
  }
}
