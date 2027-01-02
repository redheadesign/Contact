import type { Contact, Data, Group } from './model'
import { isPhoto, type Photo } from './photos'
import { isGroupId } from './telegramCards'

export type WebChat = Group & { avatar?: string; uncertain?: boolean }
export type ChatList = { state: 'loading' | 'login' | 'ready'; groups: WebChat[]; limited?: boolean }

// A conference title is a filter, not an identifier. Two private groups
// with the same title must still open different peers.
export function commonChats(c: Contact): Group[] {
  const refs = new Map<string, Group>()
  for (const ref of c.chatRefs ?? []) {
    if (isGroupId(ref.id)) refs.set(ref.id, ref)
  }
  const titles = new Map<string, Group[]>()
  for (const ref of refs.values()) {
    const sameName = titles.get(ref.title)
    if (sameName) sameName.push(ref)
    else titles.set(ref.title,[ref])
  }
  const result: Group[] = []
  for (const title of new Set(c.conferences)) {
    if (!title.trim()) continue
    const matches = titles.get(title)
    if (matches) result.push(...matches)
    else result.push({title, id: ''})
  }
  return result
}

// Old vaults and portable cards have titles only. Resolve on explicit tap
// against a complete, fresh folder. Never persist membership inferred from
// a title, open a search result or select the first of several matches.
export function lookupChat(title: string, list: ChatList) {
  if (list.state !== 'ready' || list.limited) return
  const matches = list.groups.filter(row => row.title === title && isGroupId(row.id))
  if (matches.length === 1) return matches[0]
}

export function chatPreviewId(c: Contact, row: Group) {
  if(row.id)return row.id
  const ref=c.chatArt?.find(r=>r.title===row.title)
  return ref && isGroupId(ref.id) ? ref.id : ''
}

// Store one small local preview per referenced group, never one per person.
// Drop previews when their last contact disappears, including on replacement.
export function chatPhotos(data: Data, incoming: Photo[] = []) {
  const linked = new Set<string>()
  for (const c of data.contacts) {
    for (const {id, title} of c.chatRefs ?? []) {
      if (isGroupId(id) && c.conferences.includes(title)) linked.add(id)
    }
  }
  const result: Record<string, string> = {}
  let bytes = 0
  function add(id: string, avatar?: string) {
    if (!linked.has(id) || !isPhoto(avatar) || result[id]) return
    if (bytes + avatar.length > 1024 * 1024) return
    result[id] = avatar
    bytes += avatar.length
  }
  for (const row of incoming) add(row.id, row.avatar)
  for (const [id, photo] of Object.entries(data.chatPhotos ?? {})) add(id, photo)
  return Object.keys(result).length ? result : undefined
}
