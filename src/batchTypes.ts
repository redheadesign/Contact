import type { Intent } from './matching'

export type Effort = 'auto' | 'low' | 'medium' | 'high' | 'xhigh'
export type Fragment = { id: number; source: string; date?: string; text: string }
export type Batch = {
  companies: string[]
  roles: string[]
  people: { id: number; fragments: Fragment[] }[]
  // Retry-only indices into the existing company and role dictionaries,
  // in the same order as people and each person's fragments.
  codes?: [number[], number[]][][]
  instruction?: string
}
export type Row = [number, number, number, number, number[], number[]]
export type Goal = { question: string; intent: Intent }

// Transient UI state. Never stored in the vault or included in a Codex request.
export type RunProgress = {
  runId: string
  phase: 'preparing' | 'waiting' | 'checking' | 'saving'
  batch: number
  size: number
  retry: boolean
}

export type RunItem = {
  id: string
  rev?: string
  state: 'waiting' | 'codex' | 'local' | 'empty' | 'changed' | 'review'
  reused?: boolean
}
export type Run = {
  profiles?: {
    loaded: number
    channels: number
    posts: number
    unavailable: string[]
    changed: string[]
    diagnostics?: Record<'probes' | 'retries' | 'peer' | 'panel' | 'changed' | 'unknown', number>
    throughput?: import('./profileReaders').Throughput
  }
  id: string
  created: string
  title: string
  notices: string[]
  effort: Effort
  cloud?: boolean
  model?: string
  stopped?: boolean
  instruction?: string
  items: RunItem[]
  calls: number
  tokens?: number
  versions: { rules: number; dictionary: number; decision: number }
}
