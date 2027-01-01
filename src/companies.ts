import { logos } from './brandIcons'
import { normalize } from './text'

// Keep the storage key compatible with logos uploaded in earlier versions.
export function companyKey(name: string) {
  return normalize(name)
    .replace(/^(?:ооо|зао|ао|пао|оао)\s+/, '')
    .replace(/[«»"“”]/g, '')
    .replace(/,?\s+(?:inc|llc|ltd|gmbh|corp)\.?$/, '')
    .trim()
}
const brands = new Map(
  logos.flatMap((icon) => [[companyKey(icon.title), icon] as const, [icon.slug, icon] as const]),
)

// An employer may share a logo with its parent without sharing its filter.
// Each alias must match a whole, explicitly named company.
type Employer = { name: string; slug: string; keys: string[] }
const employers = new Map<string, Employer>()
function employer(name: string, slug: string, ...aliases: string[]) {
  const keys = [...new Set([name, ...aliases].map(companyKey))]
  const entry = { name, slug, keys }
  for (const key of keys) employers.set(key, entry)
}

function bankNames(...prefixes: string[]) {
  return prefixes.flatMap((prefix) =>
    ['банк', 'банке', 'банка'].flatMap((suffix) =>
      ['-', ' ', ''].map((separator) => prefix + separator + suffix),
    ),
  )
}
employer(
  'Альфа-Банк', 'alfa', ...bankNames('альфа'),
  'alfa-bank', 'alfa bank', 'alfabank', 'alfabank.ru',
)
employer(
  'Т-Банк', 'tbank', ...bankNames('т', 't', 'тинькофф'),
  't bank', 't-bank', 'tbank', 'tbank.ru', 'тинькофф', 'тинькоффе', 'тинькоффа',
  'tinkoff', 'tinkoff bank', 'tinkoff.ru',
)
employer('Яндекс', 'yandex', 'yandex', 'yandex.ru', 'яндексе', 'яндекса')
employer('Яндекс Маркет', 'yandex', 'yandex market', 'яндекс.маркет', 'яндекс маркете', 'яндекс маркета')
employer('Яндекс Лавка', 'yandex', 'yandex lavka')
employer('Яндекс Практикум', 'yandex', 'yandex practicum')
employer('Яндекс Go', 'yandex', 'yandex go')
employer('Яндекс Облако', 'yandex', 'yandex cloud')
employer('VK', 'vk', 'вк', 'вконтакте', 'vk.com', 'vk group')
employer('VK Tech', 'vk', 'вк тех')
employer(
  'Сбер', 'sber', 'сбере', 'сбера', 'сбербанк', 'сбербанка', 'сбербанке',
  'сбербанк россии', 'sber', 'sberbank', 'sberbank.ru',
)
employer('СберТех', 'sber', 'sbertech', 'сбертехе', 'сбертеха')
employer('JetBrains', 'jetbrains')
employer('Ozon', 'ozon', 'озон', 'озоне', 'озона', 'ozon.ru')
employer('Ozon Банк', 'ozon', 'озон банк', 'ozon bank')
employer('Авито', 'avito', 'avito', 'avito.ru')
employer('Авито Тех', 'avito', 'avito tech')
employer('Wildberries', 'wb', 'вайлдберриз', 'wb', 'wildberries.ru')
employer('МТС', 'mts', 'mts')
employer('МТС Диджитал', 'mts', 'mts digital')
employer('Google', 'google', 'гугл')
employer('Microsoft', 'microsoft', 'майкрософт')
employer('Хабр', 'habr', 'habr')
employer('Apple', 'apple', 'эпл')
employer('Telegram', 'telegram', 'телеграм', 'телеграмм')
employer('Figma', 'figma', 'фигма')
employer('Kaspersky', 'kaspersky', 'касперский', 'лаборатория касперского')
employer('Mail.ru Group', 'maildotru')
employer('Amazon', 'amazon')
employer('AWS', 'amazon', 'amazon web services')
employer('HeadHunter', 'headhunter', 'hh.ru', 'hh', 'хедхантер')

function lookup(key: string) {
  return employers.get(key.replace(/\s*[-‐‑‒–—−]\s*/g, '-'))
}

export function canonicalCompany(name: string) {
  const key = companyKey(name)
  return lookup(key)?.name ?? brands.get(key)?.title ?? name.trim()
}

export function companySearchTerms(name: string) {
  return lookup(companyKey(name))?.keys.join(' ') ?? ''
}

// Exact, public organization names for masked evidence. Make the dictionary
// once instead of performing multiple logo searches for every token.
export const knownCompanies = new Map([
  ...logos.filter(icon => icon.title.length >= 3).map(icon => [companyKey(icon.title), icon.title] as const),
  ...Array.from(employers, ([key, entry]) => [key, entry.name] as const),
])

// Preserve existing custom badges when a quick filter uses the canonical
// spelling. An exact override always wins if multiple aliases were customized.
export function companyLogoKey(name: string, library: Record<string, string> = {}) {
  const key = companyKey(name)
  const own = 'logo:' + key
  if (library[own]) return own
  const entry = lookup(key)
  if (!entry) return own
  const alias = entry.keys.find((variant) => library['logo:' + variant])
  return 'logo:' + (alias ?? entry.keys[0])
}

const marks = new Map(
  Object.entries({
    yandex: ['#fc3f1d', 'Я'],
    sber: ['#11a452', ''],
    tbank: ['#ffdd2d', ''],
    ozon: ['#005bff', 'O'],
    avito: ['#ffffff', ''],
    wb: ['#be0ec6', 'wb'],
    alfa: ['#ef3124', ''],
    mts: ['#ff0032', 'мтс'],
    microsoft: ['#ffffff', ''],
    amazon: ['#232f3e', 'a'],
    headhunter: ['#e60019', 'hh'],
  }),
)
export function companyBrand(name: string) {
  const key = companyKey(name),
    entry = lookup(key),
    slug = entry?.slug ?? key
  return { slug, icon: brands.get(slug), mark: entry && marks.get(slug) }
}
