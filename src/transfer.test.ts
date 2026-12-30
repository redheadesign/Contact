import { describe, expect, it } from 'vitest'
import { examples, keyFor, type Contact } from './model'
import { combine, validateTransfer } from './transfer'

const date = '2026-03-19T13:00:00.000Z'
const uuid = '726e49e1-01f3-4f4a-9bd3-c733b4235cb7'

function card(n: number, patch: Partial<Contact> = {}): Contact {
  return {
    id: 'demo-' + n,
    tgId: String(n),
    name: 'Человек ' + n,
    telegram: '@example_' + n,
    role: '',
    company: '',
    bio: '',
    channel: '',
    channelSource: '',
    conferences: ['Product Day'],
    updatedAt: date,
    manual: [],
    source: 'Профиль',
    exportable: false,
    ...patch,
  }
}

describe('Формат зашифрованного переноса', () => {
  it('принимает ручные карточки, кириллицу, закрытые каналы и демонстрацию без аватарок', () => {
    const contacts = [
      ...examples().map(({ avatar, ...clean }) => clean),
      card(10, { id: uuid, tgId: '', telegram: '', channel: 'О продукте', bio: 'Анна\n🎙 Спикер' }),
    ]
    const parsed = validateTransfer({ version: 1, contacts })
    expect(parsed).toEqual(contacts)
    parsed[0].conferences.push('Новый чат')
    expect(contacts[0].conferences).not.toContain('Новый чат')
  })

  it('отклоняет посторонние и скрытые поля, секреты сессии и повторяющиеся идентификаторы', () => {
    const original = card(1)
    const unsafe = JSON.parse(JSON.stringify(original).replace('{', '{"__proto__":{},'))
    const badFiles = [
      undefined,
      { version: 2, contacts: [] },
      { version: 1, contacts: [], api: {} },
      ...[
        [unsafe],
        [{ ...original, avatar: 'file:///local' }],
        [{ ...original, auth: {} }],
        [{ ...original, manual: ['exportable'] }],
        [{ ...original, manual: ['__proto__'] }],
        [original, card(2, { id: original.id })],
        [original, card(2, { tgId: original.tgId })],
        [{ ...original, exportable: 'false' }],
        [card(1, { name: ' ' })],
        [card(1, { id: 'constructor' })],
        [card(1, { tgId: '-1' })],
        [card(1, { tgId: '0001' })],
        [card(1, { telegram: '@name/path' })],
        [card(1, { channel: 'javascript:example' })],
        [card(1, { updatedAt: 'не дата' })],
        [card(1, { bio: 'a'.repeat(16_385) })],
        [card(1, { conferences: ['A', 'A'] })],
      ].map((contacts) => ({ version: 1, contacts })),
    ]
    for (const file of badFiles) expect(() => validateTransfer(file)).toThrow()
  })
})

describe('Слияние и замена картотеки', () => {
  const local = Array.from({ length: 80 }, (_, i) => card(i + 1))
  const incoming = Array.from({ length: 100 }, (_, i) => card(i + 21, { id: 'demo-' + (1000 + i) }))
  const deleted = { 'tg:81': date, 'tg:900': date }

  it('80 и 100 с 60 общими и одним ранее удалённым дают 119, 120 или 100', () => {
    const skip = combine(local, incoming, deleted, 'merge', [], [])
    expect(skip).toMatchObject({
      added: 39,
      changed: 0,
      removed: 0,
      deleted,
      restorable: [incoming[60]],
    })
    expect(skip.contacts).toHaveLength(119)
    expect(skip.contacts[20].id).toBe(local[20].id)

    const restore = combine(local, incoming, deleted, 'merge', [incoming[60].id], [])
    expect(restore.contacts).toHaveLength(120)
    expect(restore).toMatchObject({ added: 40, changed: 0, removed: 0 })
    expect(restore.deleted).toEqual({ 'tg:900': date })
    expect(restore.restorable).toEqual([incoming[60]])

    const replace = combine(local, incoming, deleted, 'replace', [], [])
    expect(replace.contacts).toEqual(incoming)
    expect(replace).toMatchObject({ added: 40, removed: 20, restorable: [incoming[60]] })
    expect(replace.deleted['tg:81']).toBeUndefined()
    expect(replace.deleted['tg:900']).toBe(date)
    expect(replace.deleted['tg:1']).toBeTruthy()
    expect(local).toHaveLength(80)
    expect(deleted).toEqual({ 'tg:81': date, 'tg:900': date })
  })

  it('повторный импорт не создаёт дубли и не меняет счётчики или дату', () => {
    for (const mode of ['merge', 'replace'] as const) {
      const first = combine(local, incoming, deleted, mode, [], [])
      const again = combine(first.contacts, incoming, first.deleted, mode, [], [])
      expect(again).toMatchObject({ added: 0, changed: 0, removed: 0 })
      expect(again.contacts).toEqual(first.contacts)
      expect(again.deleted).toEqual(first.deleted)
    }
  })

  it('ручные исправления и очищенные поля меняются только по решению для входящего ID', () => {
    const here = card(1, { manual: ['role', 'company'], role: 'CEO', avatar: '/example/1.jpeg' })
    const there = card(1, {
      id: uuid,
      role: 'CTO',
      company: 'Orbit',
      bio: 'Слушаю подкасты',
      conferences: ['Design Weekend'],
      updatedAt: '2026-03-21T09:00:00.000Z',
    })
    const keep = combine([here], [there], {}, 'merge', [], [])
    expect(keep.conflicts).toEqual([there])
    expect(keep.contacts[0]).toMatchObject({
      id: here.id,
      role: 'CEO',
      company: '',
      bio: there.bio,
      manual: here.manual,
      conferences: ['Product Day', 'Design Weekend'],
      avatar: here.avatar,
    })
    expect(keep.changed).toBe(1)
    const take = combine([here], [there], {}, 'merge', [], [there.id])
    expect(take.conflicts).toEqual([there])
    expect(take.contacts[0]).toMatchObject({ id: here.id, role: 'CTO', company: 'Orbit', manual: [] })
    expect(here.bio).toBe('')
    expect(here.conferences).toEqual(['Product Day'])
  })

  it('не объединяет по имени или нику, ручные карточки восстанавливает по UUID', () => {
    const manual = card(1, { id: uuid, tgId: '' })
    const different = card(1)
    const result = combine([manual], [different], {}, 'merge', [], [])
    expect(result.contacts).toHaveLength(2)
    const skipped = combine([], [manual], { [keyFor(manual)]: date }, 'merge', [], [])
    expect(skipped.contacts).toEqual([])
    expect(skipped.restorable).toEqual([manual])
    expect(() => combine([manual], [{ ...different, id: uuid }], {}, 'merge', [], [])).toThrow()
  })

  it('объединяет конференции, но сохраняет осознанно очищенный список', () => {
    const here = card(1, { manual: ['conferences'] })
    const there = card(1, { manual: ['conferences'], conferences: ['Design Weekend'] })
    const joined = combine([here], [there], {}, 'merge', [], [])
    expect(joined.contacts[0].conferences).toEqual(['Product Day', 'Design Weekend'])
    expect(joined.conflicts).toEqual([])
    const cleared = combine([{ ...here, conferences: [] }], [there], {}, 'merge', [], [])
    expect(cleared.contacts[0].conferences).toEqual([])
    expect(cleared.conflicts).toEqual([there])
  })

  it('импорт с объединением не разрешает выгрузку новых, изменённых или заблокированных записей', () => {
    const yes = card(1, { exportable: true })
    const no = card(1)
    const updated = { ...yes, bio: 'Новые данные' }
    const imported = (here: Contact[], there: Contact) =>
      combine(here, [there], {}, 'merge', [], [there.id]).contacts[0].exportable
    expect(imported([], yes)).toBe(false)
    expect(imported([no], yes)).toBe(false)
    expect(imported([yes], no)).toBe(false)
    expect(imported([yes], updated)).toBe(false)
    expect(imported([yes], yes)).toBe(true)
    expect(combine([no], [yes], {}, 'replace', [], []).contacts).toEqual([yes])
  })
})
