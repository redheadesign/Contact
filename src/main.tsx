import { Form, Label, Input, Button } from '@heroui/react'
import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { LockKeyhole } from 'lucide-react'
import '@fontsource-variable/inter/wght.css'
import './style.css'
import { Desk } from './Desk'
import { diagnose } from './diagnostics'
import './workspace.css'
import './motion.css'
import type { Data } from './model'
import type { UpdatesInfo } from './Updates'

type Start = {
  data: Data | null
  protected: boolean
  executable: string
  locked: boolean
  updates?: UpdatesInfo
  telegramConfigured?: boolean
}
function App() {
  const [boot, set] = useState<Start>(),
    [password, pass] = useState(''),
    [err, error] = useState(''),
    [busy, wait] = useState(false)
  const open = async (p = '') => {
    wait(true)
    error('')
    try {
      const state = isTauri()
        ? await invoke<Start>('store_open', { password: p })
        : { data: null, locked: false, executable: '', protected: false }
      set(state)
      pass('')
    } catch (e) {
      error(String(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void open()
  }, [])
  if (!boot || boot.locked)
    return (
      <main className="center">
        <Form
          className="stack connect unlock"
          onSubmit={(e) => {
            e.preventDefault()
            void open(password)
          }}
        >
          <span className="unlock-mark"><LockKeyhole size={25} /></span>
          <h1>Contact</h1>
          {boot?.locked && (
            <Label>
              Пароль
              <Input
                autoFocus
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => pass(e.target.value)}
              />
            </Label>
          )}
          {err && <p className="error">{err}</p>}
          <Button type="submit" variant="primary" isDisabled={busy} className="primary">
            {busy ? 'Открываем…' : boot ? 'Открыть' : 'Повторить'}
          </Button>
        </Form>
      </main>
    )
  return (
    <Desk
      data={boot.data || { contacts: [], deleted: {} }}
      protected={boot.protected}
      executable={boot.executable}
      updates={boot.updates}
      telegramConfigured={boot.telegramConfigured}
      lock={() => set({ ...boot, data: null, locked: true })}
    />
  )
}
// Keep HeroUI portal and hover tokens in sync with the desktop's color scheme.
const darkMode = window.matchMedia('(prefers-color-scheme: dark)')
const syncTheme = () => {
  document.documentElement.dataset.theme = darkMode.matches ? 'dark' : 'light'
}
syncTheme()
darkMode.addEventListener('change', syncTheme)
declare const __CONTACT_DIAGNOSTICS__: boolean
if (__CONTACT_DIAGNOSTICS__ && isTauri() && location.hash === '#diagnostic') {
  void diagnose()
} else {
  createRoot(document.getElementById('root')!).render(<App />)
}
