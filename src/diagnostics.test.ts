import { describe, expect, it } from 'vitest'
import { empty, keyFor, type Contact, type Data } from './model'
import { inspect, timingSummary } from './diagnostics'

function card(id: number, fields: Partial<Contact> = {}): Contact {
  return {
    ...empty(),
    source: 'Telegram Web',
    tgId: String(id),
    id: 'row-' + id,
    profileState: 'checked',
    channelState: 'none',
    name: 'Test Sample',
    ...fields,
  }
}

describe('Offline diagnostics', () => {
  it('distinguishes a job claim from a name, vacancy, uncertain panel and topic-only match', async () => {
    const data = {
      contacts: [
        card(1, { name: 'Person | Product Designer в Т-Банке' }),
        card(2, { bio: 'Дизайнер в Альфа-Банке' }),
        card(3, { bio: 'Ищем дизайнера в Т-Банк' }),
        card(4, { channelState: 'unknown' }),
        card(5, { bio: 'Интересуюсь дизайном' }),
        card(6, { bio: 'Я работаю в неизвестном месте' }),
      ],
      deleted: {},
    }
    expect(await inspect(data)).toMatchObject({
      nameOnly: 1,
      employerNameOnly: 1,
      weakAccepted: 0,
      unconfirmedEmpty: 1,
      unknownChannel: 1,
      directBio: 1,
      directRole: 1,
      unassignedDirect: 0,
      historicalOrClient: 1,
      potentialMisses: 1,
      flaggedClaims: 1,
      unflaggedClaims: 0,
      unsupportedUnflagged: 0,
      unsupportedClaims: 1,
    })
  })
  it('measures agreement with edits without reading the saved answer as evidence', async () => {
    const data: Data = {
      contacts: [
        card(1, { bio: 'Дизайнер в Сбере', company:'Сбер', role:'дизайнер', manual:['company','role'] }),
        card(2, { bio: 'Аналитик в Сбере', company:'Т-Банк', role:'Разработчик', manual:['company','role'] }),
        card(3, { company:'Авито', role:'Дизайнер', manual:['company','role'] }),
        card(4, { bio: 'Дизайнер в Сбере', company:'', manual:['company','role'] }),
        card(5, { source:'Пример', company:'Сбер', manual:['company'] }),
        card(6, { bio: 'Работаю в Figma' }),
      ],
      deleted: {},
    }
    const before = structuredClone(data)
    const result = await inspect(data)
    expect(result).toMatchObject({
      companyMatches: 1, companyConflicts: 1, companyAbstentions: 1,
      roleMatches: 1, roleConflicts: 1, roleAbstentions: 1,
      potentialMisses: 1, flaggedClaims: 0, unflaggedClaims: 1, unflaggedContext: 1,
    })
    expect(result.flaggedClaims + result.unflaggedClaims).toBe(result.potentialMisses)
    expect(data).toEqual(before)
    expect(JSON.stringify(result)).not.toMatch(/Дизайнер|Сбер|Т-Банк|Авито/)
  })

  it('separates deliberate exclusions from unrecognized employment phrasing', async () => {
    const data: Data = {
      contacts: [
        card(1, { bio:'Работаю в Figma' }),
        card(2, { bio:'Работаю в небольшом бюро по контракту' }),
        card(3, { bio:'Я больше не работаю в студии' }),
        card(4, { bio:'Я работаю в Figma. Написать в личку' }),
      ],
      deleted: {},
    }
    const result = await inspect(data)
    expect(result).toMatchObject({
      potentialMisses: 4, unflaggedClaims: 4,
      unflaggedHistory:1, unflaggedContext:2, unflaggedExclusion:1,
      unflaggedPhrase:0, unflaggedDecision:0,
    })
  })

  it('distinguishes hints, model answers, deferred peers, hidden contacts and unverified emptiness', async () => {
    const [expert, blank, unknown, hidden, personal, deleted] = [
      card(1, { bio: 'Продуктовый дизайнер в Т-Банке', telegram: '@private_name' }),
      card(2),
      card(3, { channelState: 'unknown' }),
      card(4, { bio: 'Дизайнер в Яндексе' }),
      card(5, { bio: 'Associate', channel: '@private_channel' }),
      card(6),
    ]
    const data: Data = {
      contacts: [expert, blank, unknown, hidden, personal, deleted],
      deleted: { [keyFor(deleted)]: 'date' },
      reviews: {
        [keyFor(hidden)]: { archived: 'empty' },
        [keyFor(personal)]: { archived: 'personal' },
        [keyFor(expert)]: { analyzedAt: 'legacy' },
      },
      profileRun: {
        id: 'local',
        instruction: 'private prompt',
        effort: 'auto',
        items: [
          { id: 'row-1', tgId: '1', updatedAt: 'test', state: 'ready' },
          { id: 'row-2', tgId: '2', updatedAt: 'test', state: 'queued', retry: true },
        ],
      },
    }
    const original = structuredClone(data)
    const result = await inspect(data)
    expect(result).toMatchObject({
      contacts: 6,
      active: 3,
      archived: 2,
      protectedArchive: 1,
      archivedWithSignals: 1,
      deleted: 1,
      prepared: 1,
      reviewed: 0,
      ready: 1,
      pending: 1,
      deferred: 1,
      wouldArchive: 1,
    })
    expect(Object.values(result).every((v) => Number.isSafeInteger(v) && v >= 0)).toBe(true)
    expect(data).toEqual(original)
    expect(JSON.stringify(result)).not.toMatch(/private|@|Т-Банк|Яндекс|Sample|row-/)
  })
  it('separates posts for preview from eligible evidence', async () => {
    const post = { text: 'Я работаю в Т-Банке', date: new Date().toISOString(), authored: true }
    const profile = card(1, {
      channel: '@test_channel',
      channelState: 'available',
      channelSource: 'Профиль',
      channelPosts: [post, { ...post, authored: false }, { ...post, forwarded: true }],
    })
    expect(await inspect({ contacts: [profile], deleted: {} })).toMatchObject({
      posts: 3,
      authored: 2,
      eligiblePosts: 1,
      previewOnly: 2,
      linked: 1,
    })
  })
  it('reports the nearest rank in milliseconds without changing the order', () => {
    const times = [541, 10, 9, 47]
    expect(timingSummary(times)).toEqual({ p50Ms: 10, p95Ms: 541, maxMs: 541 })
    expect(times[0]).toBe(541)
    expect(timingSummary([])).toEqual({ p50Ms: 0, p95Ms: 0, maxMs: 0 })
  })
})
