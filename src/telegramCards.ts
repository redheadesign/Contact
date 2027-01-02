import { fromProfile, handle, uniq, type Contact, type Group, type Profile } from './model'
import type { Hit, Page } from './api'
import { isPhoto } from './photos'

export type Member = Pick<Hit, 'id' | 'name' | 'username' | 'avatar' | 'bio' | 'telegramContact'> & {
  chats: Map<string, string>
}
export type ImportOptions = {
  analyze?: (batch: Contact[], cloud: boolean, notices?: string[]) => void
  deleted?: Record<string, string>
}
export const isGroupId = (id: string) => /^-[1-9]\d{0,15}$/.test(id) && Number(id) > -(2 ** 52)

// An ID supplied by TDLib for searching is not necessarily a Web K peer ID.
export function withGroup(hit: Hit, group: Group & { webPeerId?: string }): Hit {
  const { webPeerId: id, title } = group
  return id && isGroupId(id) ? { ...hit, chatRefs: [{ id, title }] } : hit
}

// Never merge users by display name or username. Groups may have identical
// titles too, so retain their IDs separately, even if they share a filter.
export function mergeMembers(people: Map<string, Member>, chat: Group, page: Omit<Page, 'next'>) {
  if (page.access === 'denied') return 'Список участников недоступен'
  for (const { id, name, username, avatar, bio, telegramContact } of page.items) {
    let member = people.get(id)
    if (!member) {
      member = { id, name, username: handle(username), chats: new Map() }
      people.set(id, member)
    }
    if (!member.username) member.username = handle(username)
    if (!member.avatar && avatar) member.avatar = avatar
    if (!member.bio && bio) member.bio = bio
    if (telegramContact !== undefined) member.telegramContact = telegramContact
    member.chats.set(chat.id, chat.title)
  }
  if (page.access === 'hidden') return 'Telegram скрывает часть участников'
  if (page.avatarsLimited && page.limited) return 'Получена часть списка и фотографий'
  if (page.avatarsLimited) return 'Не все фотографии загрузились'
  if (page.limited) return 'Получена только часть списка'
  if (!page.items.length) return 'Нет доступных участников'
}

export function webCard(member: Member): Contact {
  const { chats, avatar, ...fields } = member
  const profile: Profile = {
    ...fields,
    profileState: 'unavailable',
    channelState: 'unknown',
    chatRefs: Array.from(chats, ([id, title]) => ({ id, title })).filter(ref => isGroupId(ref.id)),
  }
  return {
    ...fromProfile(profile, ''),
    avatar,
    conferences: uniq([...chats.values()]),
    source: 'Telegram Web',
  }
}

export function excludeDeleted<T extends { id: string }>(members: T[], deleted?: ImportOptions['deleted']) {
  if (!deleted) return members
  return members.filter(({ id }) => !Object.hasOwn(deleted, 'tg:' + id))
}

function postLink(target?: string, peer?: string) {
  const parts = target?.match(/^post:([1-9]\d{0,15}):([1-9]\d{0,9})$/)
  return parts && Number(parts[1]) < 2 ** 52 && Number(parts[2]) <= 2147483647 &&
    (!peer || peer === '-' + parts[1]) ? parts[0] : ''
}

export function channelDetails(c: Contact) {
  const title = c.channelTitle?.trim() || c.channel.trim()
  if (!title) return
  const profile = c.channelSource === 'Профиль' || c.channelSource === 'Профиль и описание'
  const label = profile ? 'Канал'
    : c.channelSource === 'Описание' ? 'Канал из описания' : 'Личный канал'
  // An old title may look like a username. Only use an explicit handle, and
  // never turn a title that simply happens to start with @ into a deep link.
  const username = c.channel.startsWith('@') && c.channel !== c.channelTitle ? handle(c.channel) : ''
  const post = profile && c.channelState !== 'unknown' && c.channelState !== 'none'
    ? c.channelPreview ?? c.channelPosts?.[0] : undefined
  const postTarget = postLink(post?.target, c.channelPeerId)
  const thumbnail = isPhoto(post?.thumbnail) ? post.thumbnail : ''
  const avatar = profile && c.channelState === 'available' && isPhoto(c.channelAvatar) ? c.channelAvatar : undefined
  return { title, label, username, avatar, post: post?.text.trim() || thumbnail ? post : undefined, postTarget, thumbnail }
}

// Telegram Web sometimes only supplies the channel, TDLib may also give an
// exact message. Keep the two destinations distinct in the accessible label.
export function citationLink(c: Contact, line: {source?:string; target?:string}) {
  if (line.source !== 'post' && line.source !== 'channel') return
  if (!['Профиль','Профиль и описание'].includes(c.channelSource) ||
      c.channelState === 'unknown' || c.channelState === 'none') return
  if (line.source === 'post' && line.target) {
    const target = postLink(line.target, c.channelPeerId)
    if (target && c.channelPosts?.some(p => p.target === target && p.authored && !p.forwarded))
      return {label:'Открыть публикацию', target}
    return
  }
  if (c.channelPeerId && isGroupId(c.channelPeerId)) return {label:'Открыть канал', peer:c.channelPeerId}
  const username = channelDetails(c)?.username
  if (username) return {label:'Открыть канал', target:username}
}
