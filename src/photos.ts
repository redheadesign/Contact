import type { Contact, Data } from './model'

// Only the native reader produces photos. Reject file URLs, network paths,
// SVG, and large data URLs even if a stale or malformed record reaches the UI.
export function isPhoto(value?: string): value is string {
  return !!value && value.length <= 4096 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value)
}

export type Photo = { id: string; avatar?: string }
export function collectPhotos(data: Data, incoming: Iterable<Photo> = []) {
  const valid = new Set(data.contacts.map(c => c.tgId).filter(Boolean))
  const avatars: Record<string, string> = {}
  let bytes = 0, changed = 0, skipped = 0
  for (const [id, src] of Object.entries(data.avatars || {})) {
    if (valid.has(id) && isPhoto(src)) {
      avatars[id] = src
      bytes += src.length
    }
  }
  for (const { id, avatar } of incoming) {
    if (!valid.has(id) || !isPhoto(avatar) || avatars[id] === avatar) continue
    const next = bytes + avatar.length - (avatars[id]?.length || 0)
    if (next > 16 * 1024 * 1024) {
      skipped++
      continue
    }
    bytes = next
    avatars[id] = avatar
    changed++
  }
  return { avatars, changed, skipped }
}

export function sourceChats(contacts: Contact[], selected?: string) {
  return new Set(contacts.filter(c => selected ? c.tgId === selected : !!c.tgId)
    .flatMap(c => c.conferences))
}
