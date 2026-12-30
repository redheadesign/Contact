import { normalize } from './model'

// Match an entire normalized name. A partial match is not evidence that
// a company belongs to a particular brand. No external lookup.
import { logos } from './brandIcons'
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
const aliases = new Map(
  Object.entries({
    яндекс: 'yandex',
    'yandex.ru': 'yandex',
    'яндекс лавка': 'yandex',
    'яндекс маркет': 'yandex',
    'яндекс практикум': 'yandex',
    'яндекс go': 'yandex',
    вконтакте: 'vk',
    вк: 'vk',
    'vk.com': 'vk',
    'vk group': 'vk',
    сбербанк: 'sber',
    sberbank: 'sber',
    сбер: 'sber',
    сбертех: 'sber',
    'т-банк': 'tbank',
    'т банк': 'tbank',
    тинькофф: 'tbank',
    'тинькофф банк': 'tbank',
    't-bank': 'tbank',
    tinkoff: 'tbank',
    'tinkoff bank': 'tbank',
    озон: 'ozon',
    'озон банк': 'ozon',
    авито: 'avito',
    'авито тех': 'avito',
    'avito tech': 'avito',
    wildberries: 'wb',
    вайлдберриз: 'wb',
    'альфа-банк': 'alfa',
    'альфа банк': 'alfa',
    'alfa-bank': 'alfa',
    'alfa bank': 'alfa',
    мтс: 'mts',
    'мтс диджитал': 'mts',
    гугл: 'google',
    майкрософт: 'microsoft',
    хабр: 'habr',
    эпл: 'apple',
    телеграм: 'telegram',
    телеграмм: 'telegram',
    фигма: 'figma',
    касперский: 'kaspersky',
    'лаборатория касперского': 'kaspersky',
    'mail.ru group': 'maildotru',
    'яндекс облако': 'yandex',
    'amazon web services': 'amazon',
    aws: 'amazon',
    'vk tech': 'vk',
    'сбербанк россии': 'sber',
    'hh.ru': 'headhunter',
    hh: 'headhunter',
    хедхантер: 'headhunter',
  }),
)
const marks = new Map(
  Object.entries({
    yandex: ['#fc3f1d', 'Я'],
    sber: ['#11a452', ''],
    tbank: ['#ffdd2d', 'T'],
    ozon: ['#005bff', 'O'],
    avito: ['#ffffff', ''],
    wb: ['#be0ec6', 'wb'],
    alfa: ['#ef3124', 'A'],
    mts: ['#ff0032', 'мтс'],
    microsoft: ['#ffffff', ''],
    amazon: ['#232f3e', 'a'],
    headhunter: ['#e60019', 'hh'],
  }),
)
export function companyBrand(name: string) {
  const key = companyKey(name),
    slug = aliases.get(key) ?? key
  return { slug, icon: brands.get(slug), mark: marks.get(slug) }
}
