import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { LockKeyhole } from 'lucide-react'
import '@fontsource-variable/inter/wght.css'
import './style.css'
import { Desk } from './Desk'
import type { Data } from './model'
import type { UpdatesInfo } from './Updates'

type Start = {
  data: Data | null
  protected: boolean
  executable: string
  locked: boolean
  updates?: UpdatesInfo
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
        <form
          className="stack connect"
          onSubmit={(e) => {
            e.preventDefault()
            void open(password)
          }}
        >
          <LockKeyhole size={27} />
          <h1>Contact</h1>
          {boot?.locked && (
            <label>
              Пароль
              <input
                autoFocus
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => pass(e.target.value)}
              />
            </label>
          )}
          {err && <p className="error">{err}</p>}
          <button disabled={busy} className="primary">
            {busy ? 'Открываем…' : boot ? 'Открыть' : 'Повторить'}
          </button>
        </form>
      </main>
    )
  return (
    <Desk
      data={boot.data || { contacts: [], deleted: {} }}
      protected={boot.protected}
      executable={boot.executable}
      updates={boot.updates}
      lock={() => set({ ...boot, data: null, locked: true })}
    />
  )
}
createRoot(document.getElementById('root')!).render(<App />)
