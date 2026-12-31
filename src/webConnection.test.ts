import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { connectWeb } from './webConnection'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
const commands = () => invoke.mock.calls.map(([cmd]) => cmd)

beforeEach(() => {
  vi.useFakeTimers()
  invoke.mockReset().mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

it('waits for a cold, signed-in session without opening the window', async () => {
  const states = ['loading', 'loading', 'ready']
  invoke.mockImplementation(async cmd => cmd === 'telegram_web_status' ? states.shift() : undefined)
  const login = vi.fn()
  const ready = connectWeb(new AbortController().signal, login)
  await vi.runAllTimersAsync()
  await ready
  expect(login).not.toHaveBeenCalled()
  expect(commands()).toEqual(['telegram_web_background', ...Array(3).fill('telegram_web_status')])
})

it('shows login once, then hides it before the caller can start reading', async () => {
  const states = ['login', 'login', 'loading', 'ready']
  invoke.mockImplementation(async cmd => cmd === 'telegram_web_status' ? states.shift() : undefined)
  const login = vi.fn()
  const ready = connectWeb(new AbortController().signal, login)
  await vi.runAllTimersAsync()
  await ready
  expect(login).toHaveBeenCalledTimes(1)
  expect(commands().filter(cmd => cmd !== 'telegram_web_status')).toEqual([
    'telegram_web_background', 'telegram_web', 'telegram_web_hide',
  ])
})

it('does not open a late login after cancellation', async () => {
  const controller = new AbortController()
  invoke.mockImplementation(async cmd => {
    if (cmd === 'telegram_web_status') controller.abort()
    return 'login'
  })
  await expect(connectWeb(controller.signal, vi.fn())).rejects.toMatchObject({name:'AbortError'})
  expect(commands()).toEqual(['telegram_web_background', 'telegram_web_status'])
})

it('cancels the login poll and dismisses its window', async () => {
  const controller = new AbortController()
  invoke.mockResolvedValue('login')
  const ready = connectWeb(controller.signal, vi.fn())
  await vi.advanceTimersByTimeAsync(1)
  controller.abort()
  await expect(ready).rejects.toMatchObject({name:'AbortError'})
  expect(commands().at(-1)).toBe('telegram_web_hide')
  expect(vi.getTimerCount()).toBe(0)
})

it('does not hide the next login when a cancelled probe finishes late', async () => {
  const first = new AbortController()
  const next = new AbortController()
  let release!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  let attempts = 0
  invoke.mockImplementation(async cmd => {
    if (cmd === 'telegram_web' && ++attempts === 1) return delayed
    return 'login'
  })
  const pending = connectWeb(first.signal, vi.fn())
  await vi.advanceTimersByTimeAsync(1)
  first.abort()
  const retry = connectWeb(next.signal, vi.fn())
  await vi.advanceTimersByTimeAsync(1)
  release()
  await expect(pending).rejects.toMatchObject({name:'AbortError'})
  expect(commands()).not.toContain('telegram_web_hide')
  next.abort()
  await expect(retry).rejects.toMatchObject({name:'AbortError'})
  expect(commands().at(-1)).toBe('telegram_web_hide')
})

it('stops a stalled background startup without opening the web client', async () => {
  invoke.mockResolvedValue('loading')
  const failure = expect(connectWeb(new AbortController().signal, vi.fn())).rejects.toThrow('не загрузился')
  await vi.advanceTimersByTimeAsync(31_000)
  await failure
  expect(commands()).not.toContain('telegram_web')
  expect(vi.getTimerCount()).toBe(0)
})
