import { describe, expect, it } from 'vitest'
import { empty } from './model'
import { channelDetails, excludeDeleted, mergeMembers, webCard, withGroup, type Member } from './telegramCards'

describe('Telegram import', () => {
  const person = { id: '36', name: 'Ирина Демо', username: '' }
  it('merges by peer ID, keeps distinct groups with equal titles and skips tombstones', () => {
    const people = new Map<string, Member>()
    const group = { id: '-71', title: 'Закрытый форум' }
    mergeMembers(people, group, { items: [person, { ...person, id: '48' }], limited: false })
    mergeMembers(people, { ...group, id: '-73' }, { items: [
      { ...person, username: 'test_ira', bio: 'Мой канал — @test_channel' },
    ], limited: false })
    mergeMembers(people, { id: '-77', title: 'Невидимый' }, { items: [person], limited: true, access: 'denied' })
    const cards = excludeDeleted([...people.values()], { 'tg:48': '2026-01-01' }).map(webCard)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({
      tgId: '36', telegram: '@test_ira', source: 'Telegram Web', exportable: false,
      channel: '@test_channel', channelSource: 'Описание', profileState: 'unavailable',
      conferences: [group.title], chatRefs: [group, { ...group, id: '-73' }],
    })
  })

  it('never treats a search identifier or group title as a Web K link', () => {
    const group = { id: '-1000123456789', title: '@looks_public' }
    expect(withGroup(person, group).chatRefs).toBeUndefined()
    for (const webPeerId of ['1', '-0', '-1?x', '-01', '-4503599627370496']) {
      expect(withGroup(person, { ...group, webPeerId }).chatRefs).toBeUndefined()
    }
    expect(withGroup(person, { ...group, webPeerId: '-123456789' }).chatRefs)
      .toEqual([{ id: '-123456789', title: group.title }])
  })
})

describe('Channel data', () => {
  const posts = [{ text: 'Текст поста', date: '2026-01-01', target: 'post:63:11' }]
  const profile = {
    ...empty(), channelSource: 'Профиль', channel: '@pixel_example',
    channelTitle: 'Пиксель', channelPosts: posts,
  }
  it('shows only profile posts, keeping bio references separate', () => {
    expect(channelDetails(profile)).toMatchObject({
      username: profile.channel, title: 'Пиксель', post: posts[0], postTarget: 'post:63:11',
    })
    for (const channelSource of ['Описание', 'Вручную', 'Не проверен']) {
      const channel = channelDetails({ ...profile, channelSource })
      expect(channel?.post).toBeUndefined()
      expect(channel?.postTarget).toBe('')
    }
    expect(channelDetails({ ...profile, channelState: 'unknown' })?.post).toBeUndefined()
  })
  it('falls back to old titles or a validated handle, never invents post links', () => {
    expect(channelDetails(empty())).toBeUndefined()
    expect(channelDetails({ ...empty(), channel: 'Demo' })).toMatchObject({ title: 'Demo', username: '' })
    expect(channelDetails({ ...profile, channel: '@title', channelTitle: '@title' })?.username).toBe('')
    expect(channelDetails({ ...profile, channelPosts: [] })?.post).toBeUndefined()
    for (const target of ['file:///x', 'post:0:1', 'post:1:2147483648', 'post:1:99?x']) {
      expect(channelDetails({ ...profile, channelPosts: [{ ...posts[0], target }] })?.postTarget).toBe('')
    }
  })
  it('only accepts local, size-bounded JPEG previews and hides them for unavailable channels', () => {
    const picture = 'data:image/jpeg;base64,/9j/AAAA'
    const withImage = (thumbnail: string) => ({ ...profile, channelPosts: [{ ...posts[0], thumbnail }] })
    expect(channelDetails(withImage(picture))?.thumbnail).toBe(picture)
    expect(channelDetails({ ...withImage(picture), channelState: 'unknown' })?.thumbnail).toBe('')
    for (const value of ['file:///x.jpg', 'https://example.invalid/x', 'data:image/svg+xml;base64,/9j/AAAA',
      picture + 'A'.repeat(4096)]) expect(channelDetails(withImage(value))?.thumbnail).toBe('')
  })
})
