import type { Intent } from './matching'

export type Effort = 'auto' | 'low' | 'medium' | 'high' | 'xhigh'
export type Fragment = { id: number; source: string; date?: string; text: string }
export type Batch = {
  companies: string[]
  roles: string[]
  people: { id: number; fragments: Fragment[] }[]
  instruction?: string
}
export type Row = [number, number, number, number, number[], number[]]
export type Goal = { question: string; intent: Intent }

export type RunItem = {
  id: string
  rev?: string
  state: 'waiting' | 'codex' | 'local' | 'empty' | 'changed'
  reused?: boolean
}
export type Run = {
  id: string
  created: string
  title: string
  notices: string[]
  effort: Effort
  instruction?: string
  items: RunItem[]
  calls: number
  tokens?: number
  versions: { rules: number; dictionary: number; decision: number }
}
