import { invoke } from '@tauri-apps/api/core'
import type { Profile } from './model'
export type Hit = Profile & { warning?: string; channelState?: 'available' | 'none' | 'unknown' }
export type Page = {
  items: Hit[]
  limited: boolean
  next: string
  access?: 'hidden' | 'denied'
}
export const tg = <T>(op: string, args: object = {}) => invoke<T>('telegram', { op, args })
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))
