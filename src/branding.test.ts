import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CompanyLogo, CompanyLogos } from './CompanyLogo'
import { canonicalCompany, companyBrand, companyKey, companyLogoKey, companySearchTerms } from './companies'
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

  it.each(['', '  ', 'ООО «Маяк»', 'VK Partner', 'SuperGoogle', 'Яндекс и Сбер', '__proto__',
    'Альфа', 'ALFA', 'Альфа-Капитал', 'Участники Альфа-Банка', 'Т-Банк | Продукты'])(
    'does not guess a logo for "%s"',
    (name) => {
      const { icon, mark } = companyBrand(name)
      expect(icon).toBeUndefined()
      expect(mark).toBeUndefined()
    },
  )

  it.each([
    ['АО «АЛЬФА‑БАНК»', 'Альфа-Банк', 'alfa'],
    ['Альфа Банка', 'Альфа-Банк', 'alfa'],
    ['AlfaBank', 'Альфа-Банк', 'alfa'],
    ['Т‑Банке', 'Т-Банк', 'tbank'],
    ['Тинькофф Банка', 'Т-Банк', 'tbank'],
    ['TBank', 'Т-Банк', 'tbank'],
    ['T-Банк', 'Т-Банк', 'tbank'],
    ['Tinkoff', 'Т-Банк', 'tbank'],
  ])('links %s to the same company badge and quick filter', (name, canonical, slug) => {
    expect(canonicalCompany(name)).toBe(canonical)
    const markup = renderToStaticMarkup(createElement(CompanyLogo, { company: name }))
    expect(markup).toContain('data-brand="' + slug + '"')
    expect(markup).toContain('aria-label="Компания · ' + name + '"')
    expect(markup).toContain('<path')
    expect(markup).not.toContain('<text')
  })

  it('retains the original upload and avoids duplicate labels in a named filter', () => {
    const original = 'data:image/png;base64,AAAA'
    const value = { 'logo:тинькофф': original }
    expect(companyLogoKey('T‑Bank')).toBe('logo:т-банк')
    expect(companyLogoKey('Т‑Банк', value)).toBe('logo:тинькофф')
    expect(companyLogoKey('Т-Банк', { ...value, 'logo:т-банк': original })).toBe('logo:т-банк')
    const markup = renderToStaticMarkup(createElement(CompanyLogos.Provider, { value },
      createElement(CompanyLogo, { company: 'Т-Банк', decorative: true })))
    expect(markup).toContain('data-brand="custom"')
    expect(markup).toContain(original)
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).not.toContain('aria-label')
  })

  it('preserves independent filter names even when two teams use one badge', () => {
    expect(canonicalCompany('  Сбербанк  ')).toBe('Сбер')
    expect(canonicalCompany('Сбертех')).toBe('СберТех')
    expect(companyLogoKey('СберТех', { 'logo:сбер': 'first' })).toBe('logo:сбертех')
    expect(canonicalCompany('Яндекс.Маркет')).toBe('Яндекс Маркет')
    expect(canonicalCompany('  Studio One Ltd  ')).toBe('Studio One Ltd')
    expect(companySearchTerms('Т-Банк')).toContain('тинькофф')
    expect(companySearchTerms('Альфа-Банк')).toContain('alfa')
    expect(companySearchTerms('Альфа-Капитал')).toBe('')
  })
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
