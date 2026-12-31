import { clock, handle, keyFor, type Contact } from './model'

const editable = ['name', 'telegram', 'role', 'company', 'bio', 'channel'] as const
const manualKeys: ReadonlySet<string> = new Set([...editable, 'conferences'])
const cardKeys = [
  'id',
  'tgId',
  ...editable,
  'channelSource',
  'conferences',
  'updatedAt',
  'manual',
  'source',
  'exportable',
]
const idPattern = /^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|demo-(?:0|[1-9]\d{0,8}))$/i
// Only project trusted, local cards. Incoming files always go directly to
// validateTransfer, where extra fields are rejected, including local metadata.
export function portable(c: Contact) {
  return Object.fromEntries(cardKeys.map(k => [k, c[k as keyof Contact]]))
}
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const maxContacts = 100_000
const maxConferences = 512

function invalid(reason: string): never {
  throw new Error('Файл Contact не принят. ' + reason)
}

// Only data properties from the v1 schema. Session data, settings, avatars and
// unknown future fields must never leak into a contact via an object spread.
function record(input: unknown, keys: string[]): Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(input)) ||
    Reflect.ownKeys(input).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(Object.getOwnPropertyDescriptor(input, k) ?? {}, 'value'))
  ) {
    invalid('Проверьте состав полей в файле.')
  }
  return input as Record<string, unknown>
}

function text(value: unknown, max = 512, multiline = false): string {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value) ||
    (!multiline && /[\t\r\n]/.test(value))
  )
    invalid('Недопустимый текст в карточке.')
  return value
}

function labels(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw) || raw.length > max) invalid('Некорректный список полей или конференций.')
  const values = Array.from(raw, (value) => text(value))
  if (values.some((v) => !v.trim()) || new Set(values).size !== values.length) {
    invalid('Есть пустые или повторяющиеся значения.')
  }
  return values
}

function contact(value: unknown): Contact {
  const c = record(value, cardKeys)
  const id = text(c.id, 36).toLowerCase()
  const tgId = text(c.tgId, 16)
  const name = text(c.name)
  const telegram = text(c.telegram, 33)
  const channel = text(c.channel)
  const updatedAt = text(c.updatedAt, 40)
  const manual = labels(c.manual, manualKeys.size)
  if (
    !idPattern.test(id) ||
    (tgId && (!/^[1-9]\d*$/.test(tgId) || !Number.isSafeInteger(Number(tgId))))
  ) {
    invalid('Некорректный идентификатор контакта.')
  }
  if (
    !name.trim() ||
    telegram !== handle(telegram) ||
    (channel.startsWith('@') && channel !== handle(channel)) ||
    /^(?:[a-z][a-z\d+.-]*:\/\/|javascript:|data:|file:|tg:)/i.test(channel.trim())
  ) {
    invalid('Проверьте имя, Telegram и канал контакта.')
  }
  if (
    typeof c.exportable !== 'boolean' ||
    manual.some((field) => !manualKeys.has(field)) ||
    !datePattern.test(updatedAt) ||
    !Number.isFinite(Date.parse(updatedAt))
  ) {
    invalid('Некорректные данные об изменениях или доступе.')
  }
  return {
    id,
    tgId,
    name,
    telegram,
    role: text(c.role),
    company: text(c.company),
    bio: text(c.bio, 16_384, true),
    channel,
    channelSource: text(c.channelSource),
    conferences: labels(c.conferences, maxConferences),
    updatedAt,
    manual,
    source: text(c.source),
    exportable: c.exportable,
  }
}

// A username can change or move to another person. Only stable keys identify
// a returning contact, even when two devices generated different card UUIDs.
function index(cards: Contact[]) {
  const byKey = new Map<string, Contact>()
  const byId = new Map<string, Contact>()
  for (const card of cards) {
    const key = keyFor(card)
    if (byKey.has(key) || byId.has(card.id)) invalid('Повторяется ID карточки или аккаунта Telegram.')
    byKey.set(key, card)
    byId.set(card.id, card)
  }
  return { byKey, byId }
}

export function validateTransfer(raw: unknown): Contact[] {
  const envelope = record(raw, ['version', 'contacts'])
  if (envelope.version !== 1) invalid('Эта версия файла не поддерживается.')
  if (!Array.isArray(envelope.contacts) || envelope.contacts.length > maxContacts) {
    invalid('Проверьте список карточек. Допустимо до 100 000 контактов.')
  }
  const cards = Array.from(envelope.contacts, contact)
  index(cards)
  return cards
}

function sameList(a: string[], b: string[]) {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

function sameFields(a: Contact, b: Contact) {
  return (
    editable.every((key) => a[key] === b[key]) &&
    a.channelSource === b.channelSource &&
    a.source === b.source &&
    sameList(a.conferences, b.conferences) &&
    sameList(a.manual, b.manual)
  )
}

function mergeCard(current: Contact, next: Contact, preferFile: boolean) {
  const result = { ...current }
  const manual = new Set(current.manual)
  let conflict = false
  for (const key of editable) {
    const incomingManual = next.manual.includes(key)
    if (current[key] === next[key]) {
      if (incomingManual) manual.add(key)
      continue
    }
    // A manually cleared field is an explicit choice, not a missing value.
    if (!next[key] && !incomingManual) continue
    if (current[key] || manual.has(key)) {
      conflict = true
      if (!preferFile) continue
    }
    result[key] = next[key]
    if (incomingManual) manual.add(key)
    else manual.delete(key)
    if (key === 'channel') result.channelSource = next.channelSource
    if (key === 'role' || key === 'company') result.source = next.source || current.source
  }
  if (result.channel && result.channel === next.channel && !result.channelSource) {
    result.channelSource = next.channelSource
  }
  if (!result.source) result.source = next.source
  const editedHere = manual.has('conferences')
  const editedThere = next.manual.includes('conferences')
  if (
    (editedHere && !current.conferences.length && next.conferences.length) ||
    (editedThere && !next.conferences.length && current.conferences.length)
  ) {
    conflict = true
    if (preferFile) {
      result.conferences = [...next.conferences]
      if (editedThere) manual.add('conferences')
      else manual.delete('conferences')
    }
  } else {
    result.conferences = [...new Set([...current.conferences, ...next.conferences])]
    if (editedThere) manual.add('conferences')
  }
  result.manual = [...manual]
  const fieldsChanged = !sameFields(current, result)
  // Permission cannot be granted by an import. A changed card needs new consent.
  result.exportable = current.exportable && next.exportable && !fieldsChanged
  const changed = fieldsChanged || result.exportable !== current.exportable
  if (changed && Date.parse(next.updatedAt) > Date.parse(current.updatedAt))
    result.updatedAt = next.updatedAt
  return { result, conflict, changed }
}

/** Preview and commit use the same decisions. The supplied arrays and tombstones
 * stay intact so cancelling the import leaves the local collection untouched. */
export function combine(
  local: Contact[],
  incoming: Contact[],
  deleted: Record<string, string>,
  mode: 'merge' | 'replace',
  restore: string[],
  preferIncoming: string[],
) {
  const before = index(local)
  const file = index(incoming)
  const restoreIds = new Set(restore)
  const preferIds = new Set(preferIncoming)
  const markers = { ...deleted }
  const conflicts: Contact[] = []
  const restorable: Contact[] = []
  const replace = mode === 'replace'
  const after = replace ? new Map<string, Contact>() : new Map(before.byKey)
  let added = 0,
    changed = 0,
    removed = 0

  for (const [key, card] of file.byKey) {
    const existing = before.byKey.get(key)
    const collision = before.byId.get(card.id)
    if (!replace && collision && keyFor(collision) !== key) {
      invalid('ID карточки уже связан с другим аккаунтом на этом устройстве.')
    }
    if (!existing && Object.hasOwn(markers, key)) {
      restorable.push(card)
      if (!replace && !restoreIds.has(card.id)) continue
    }
    delete markers[key]
    if (!existing) {
      after.set(key, replace ? card : { ...card, exportable: false })
      added++
      continue
    }
    const merged = mergeCard(existing, card, preferIds.has(card.id))
    if (merged.conflict) conflicts.push(card)
    if (replace) {
      after.set(key, card)
      if (
        !sameFields(existing, card) ||
        existing.exportable !== card.exportable ||
        existing.updatedAt !== card.updatedAt ||
        existing.id !== card.id
      )
        changed++
    } else {
      if (merged.result.conferences.length > maxConferences)
        invalid('Слишком много конференций у одного контакта.')
      after.set(key, merged.result)
      if (merged.changed) changed++
    }
  }
  if (replace) {
    const deletedAt = clock()
    for (const key of before.byKey.keys()) {
      if (!file.byKey.has(key)) {
        markers[key] = deletedAt
        removed++
      }
    }
  }
  if (after.size > maxContacts) invalid('После объединения будет больше 100 000 контактов.')
  return {
    contacts: [...after.values()],
    deleted: markers,
    added,
    changed,
    removed,
    conflicts,
    restorable,
  }
}
