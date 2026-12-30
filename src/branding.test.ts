import { describe, expect, it } from 'vitest'
import { companyBrand, companyKey } from './companies'
import { readTelegramPair } from './telegramSetup'

describe('local company marks', () => {
  it('uses the same key for spelling variants of a custom company', () => {
    expect(companyKey('  ООО «Ёлка   Медиа» ')).toBe('елка медиа')
    expect(companyKey('“Studio One”, Ltd.')).toBe(companyKey('STUDIO\tOne'))
    expect(companyKey('ОАО «»')).toBe('')
  })

  it.each([
    ['ПАО «Сбербанк»', 'Sberbank', 'sber'],
    ['Тинькофф Банк', 'T-Bank', 'tbank'],
    ['Яндекс   Маркет', 'Yandex.ru', 'yandex'],
  ])('looks up the built-in mark for %s and %s', (ru, en, slug) => {
    const result = companyBrand(ru)
    expect(result.slug).toBe(slug)
    expect(result.mark).toBeDefined()
    expect(result).toEqual(companyBrand(en))
  })

  it('resolves aliases and exact multi-word icon titles', () => {
    expect(companyBrand('ВКонтакте').icon?.slug).toBe('vk')
    expect(companyBrand('Гугл').icon?.slug).toBe('google')
    expect(companyBrand('Google Cloud, LLC').icon?.slug).toBe('googlecloud')
    expect(companyBrand('GitHub, Inc.').icon?.path).toBeTruthy()
  })

  it.each(['', '  ', 'ООО «Маяк»', 'VK Partner', 'SuperGoogle', 'Яндекс и Сбер', '__proto__'])(
    'does not guess a logo for "%s"',
    (name) => {
      const { icon, mark } = companyBrand(name)
      expect(icon).toBeUndefined()
      expect(mark).toBeUndefined()
    },
  )
})

describe('Telegram setup paste', () => {
  const hash = 'aB09'.repeat(8)

  it('picks only the application fields out of a copied settings page', () => {
    const page = [
      'Application configuration',
      'App api_id:',
      '12345',
      'App api_hash:',
      hash,
      'App title: Example',
    ].join('\r\n')
    expect(readTelegramPair(page)).toEqual({ apiId: 12345, apiHash: hash })
  })

  it('recognizes alternative labels in either order and the highest signed ID', () => {
    const page = 'API HASH = ' + hash + '\nAPI-ID: 2147483647'
    expect(readTelegramPair(page)).toEqual({ apiId: 2147483647, apiHash: hash })
  })

  it.each(['\r\n', '\t', ', ', ':', ';'])('reads a plain pair separated by %j', (separator) => {
    expect(readTelegramPair(' 1' + separator + hash + ' ')).toEqual({ apiId: 1, apiHash: hash })
  })

  it('rejects invalid IDs, malformed hashes, unrelated or oversized clipboard contents', () => {
    for (const invalid of [
      '',
      'api_id: 12345',
      'api_hash: ' + hash,
      '0 ' + hash,
      '-1 ' + hash,
      'api_id=2147483648\napi_hash=' + hash,
      'api_id=1.5\napi_hash=' + hash,
      'api_id=12345678901\napi_hash=' + hash,
      '12345 ' + hash.slice(1),
      'api_id=1\napi_hash=' + hash + 'a',
      '12345 ' + hash.slice(1) + 'z',
      'message 12345 ' + hash,
      'x'.repeat(12000) + '\napi_id=1\napi_hash=' + hash,
    ]) {
      expect(readTelegramPair(invalid)).toBeUndefined()
    }
  })
})
