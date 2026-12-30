import { it, expect } from 'vitest'
import {
  identify,
  fromProfile,
  addMany,
  findChannel,
  completeness,
  empty,
  matches,
  jsonRows,
} from './model'
it('does not infer job from a recruiting post', () => {
  expect(identify('Ищем CTO в Forma').role).toBe('')
  expect(identify('Я CTO в Forma', true)).toEqual({ role: 'CTO', company: 'Forma' })
  expect(identify('CTO at Flow')).toEqual({ role: 'CTO', company: 'Flow' })
  expect(identify('CEO в Forma', true).role).toBe('')
  expect(
    fromProfile(
      { id: '127', name: 'А', username: '', snippet: 'Я CTO в Forma', forwarded: true },
      'Test',
    ).role,
  ).toBe('')
})
it('counts channel once only with evidence', () => {
  expect(findChannel('Читаю @flow_demo').channel).toBe('')
  expect(findChannel('Мой канал — https://t.me/flow_demo', 'flow_demo')).toEqual({
    channel: '@flow_demo',
    channelSource: 'Профиль и описание',
  })
  const c = fromProfile(
    { id: '12', name: 'A', username: 'nick', bio: 'CTO. Мой канал — @flow_demo', channel: 'flow_demo' },
    'Conf',
  )
  expect(completeness(c)).toEqual(4)
  expect(matches(c, { hasChannel: true, query: 'a CTO', conference: 'conf', minCompleteness: 4 })).toBe(
    true,
  )
  expect(matches(c, { minCompleteness: 5 })).toBe(false)
})
it('does not overwrite manual corrections, or duplicate accounts', () => {
  const p = { id: '761', name: 'Анна', username: 'someone', bio: 'CTO в Forma' }
  const c = fromProfile(p, 'One')
  c.company = 'Orbit'
  c.manual = ['company']
  const d = fromProfile(p, 'Two', c)
  expect(d.company).toBe('Orbit')
  const s = addMany({ contacts: [c], deleted: {} }, [d])
  expect(s.contacts).toHaveLength(1)
  expect(s.contacts[0].conferences).toEqual(['One', 'Two'])
  expect(jsonRows(s.contacts, {})).toEqual([])
})
it('exports only the agreed set of fields', () => {
  const [row] = jsonRows([{ ...empty(), name: 'Тест', source: 'hidden', telegram: '@demo' }], {})
  expect(row.company).toBeNull()
  expect(Object.keys(row)).toEqual([
    'id',
    'name',
    'telegram',
    'role',
    'company',
    'bio',
    'channel',
    'conferences',
    'completeness',
    'updatedAt',
  ])
})
