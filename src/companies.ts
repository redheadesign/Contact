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
employer('Ozon Банк', 'ozon', 'озон банк', 'ozon bank', 'ozon банке', 'озон банке', 'ozon банка', 'ozon bank atm')
employer('Ozon Tech', 'ozon', 'озон тех', 'ozontech')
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
employer('Альфа Инвестиции','alfa','альфа инвестициях','alfa investments','альфа-инвестиции')
employer('МТС Финтех','mts','mts fintech','мтс финтехе')
employer('МТС Банк','mts','mts bank','мтс банке','мтс-банк')
employer('Магнит','magnit','magnit','магните','магнита')
employer('Магнит Финтех','magnit','magnit omni fintech','magnit fintech','магнит омни финтех')
employer('ВТБ','vtb','vtb','втб банк','банк втб','vtb bank')
employer('Райффайзенбанк','raiffeisen','райффайзен','райффайзенбанке','райффайзен банк','райффайзен банке','raiffeisen','raiffeisen bank')
employer('Рокетбанк','rocketbank','рокетбанке','рокетбанка','rocketbank','rocket bank')
employer('ВкусВилл','vkusvill','вкусвилле','вкусвилла','vkusvill','вкусвилл.ру')
employer('Газпром нефть','gpn','газпромнефть','газпром нефти','gazprom neft','gpn')
employer('Tabby','tabby','tabby.ai')
employer('Navio','navio','navio.auto')
employer('Brand Analytics','brandanalytics','brandanalytics')
employer('Blue Ant','blueant','blue-ant')
employer('JAMI LUP','jamilup','jami.lup')
employer('Sputnik8','sputnik8','спутник8','sputnik8.com')
employer('Яндекс Доставка','yandex','yandex dostavka','yandex delivery','яндекс доставке')
employer('Яндекс Про','yandex','yandex pro','яндекс pro')
employer('Яндекс Недвижимость','yandex','yandex proptech','яндекс недвижимости')
employer('Яндекс Поиск','yandex','yandex search','яндекс поиске')
employer('Яндекс Алиса','alice','yandex alice','яндекс алисе','яндекс alice','yandex алиса')
employer('Яндекс Такси','yandex','yandex taxi','яндекс.такси')
employer('Яндекс Еда','yandex','яндекс еде','яндекс еде b2b','яндекс еда b2b','yandex eats')
employer('Россельхозбанк','rshb','рсхб','rosselkhozbank','rshb','россельхозбанке')
employer('Kokoc Group','kokoc','kokocgroup','кокос групп')
employer('Cloud.ru','cloudru','cloud ru')
employer('Газпромбанк','gpb','газпромбанке','газпромбанка','газпром банк','gazprombank','gpb.ru')
employer('Билайн','beeline','beeline','beeline.ru','билайне','вымпелком')
employer('МегаФон','megafon','megafon','мегафоне','megafon.ru')
employer('Т—Ж','tjournal','т-ж','т—журнал','тинькофф журнал','тинькофф-журнал','t-j.ru')
employer('Золотая Корона','koronapay','золотой короне','koronapay','korona pay')
employer('Битрикс24','bitrix24','битрикс 24','bitrix24','bitrix 24')
employer('Ipoteka Bank','ipoteka','ipotekabank','ipoteka-bank')
employer('Дзен','dzen','dzen','dzen.ru','дзене')
employer('Золотое Яблоко','goldapple','золотом яблоке','gold apple','goldapple.ru')
employer('ДОМ.РФ','domrf','дом рф','domrf','domrf.ru')
employer('Ситилинк','citilink','ситилинке','citilink','citilink.ru')
employer('Контур','kontur','скб контур','контур.ру','kontur.ru','kontur')
employer('Сетка','setka','setka.ru','сетка от hh.ru')
employer('Ренессанс Страхование','renins','ренессанс страховании','renins','renins.ru')
employer('X5 Tech','x5tech','x5tech','икс5 тех','х5 тех','х5 tech','x5 тех')
employer('t2','t2','т2','tele2','теле2','t2.ru')
employer('ПСБ','psb','промсвязьбанк','промсвязьбанке','банк псб','псб банк','psbank','psb bank')
employer('Ростелеком','rt','ростелекоме','ростелекома','rostelecom','rt.ru')
employer('СОГАЗ','sogaz','согазе','согаза','sogaz')
employer('СберЗдоровье','sber','сбер здоровье','сберздоровья','sberhealth','sber health')
employer('ВБ Банк','wb',...bankNames('вб','wb'),'wb bank','wildberries bank')
employer('Mercuryo','mercuryo','mercuryo.io')
employer('Purrweb','purrweb','purrweb.com')
employer('Selectel','selectel','селектел','селектеле','selectel.ru')
employer('Timeweb Cloud','timewebcloud','timeweb.cloud','таймвеб клауд')
employer('МТС Web Services','mws','mws','мтс веб сервисы','mts web services','mws.ru')
employer('Ucell','ucell','ucell.uz')
employer('aaa.design','aaadesign','aaa design')
employer('Webest','webest','webest.ru')
employer('YCLIENTS','yclients','yclients.com','айклиентс')
employer('Keys.so','keysso','keys so')
employer('KVADRA','kvadra','kvadra.tech')
employer('Краснодаргоргаз','krasgorgaz','краснодаргоргазе')

// Several unrelated businesses have these names. Use a neutral monogram
// without turning them into a keyword for inferring employment.
const monograms = new Map([['aide','aide'],['lb group','lbgroup']])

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
    yandex: ['#fc3f1d', ''],
    alice: ['#7845ff', ''],
    sber: ['#11a452', ''],
    tbank: ['#ffdd2d', ''],
    ozon: ['#005bff', ''],
    avito: ['#ffffff', ''],
    wb: ['#be0ec6', ''],
    alfa: ['#ef3124', ''],
    mts: ['#ff0032', ''],
    vtb: ['#ffffff', ''],
    raiffeisen: ['#fee600', ''],
    rocketbank: ['#171717', ''],
    vkusvill: ['#2dbe64', ''],
    gpn: ['#0079c1', ''],
    magnit: ['#e30613', ''],
    tabby: ['#6cff93', ''],
    navio: ['#1a245b', ''],
    brandanalytics: ['#ffffff', ''],
    blueant: ['#2064f3', ''],
    jamilup: ['#f8ccf1', ''],
    sputnik8: ['#ff5828', ''],
    microsoft: ['#ffffff', ''],
    amazon: ['#232f3e', ''],
    headhunter: ['#e60019', ''],
    kokoc: ['#151515', ''],
    rshb: ['#027447', ''],
    cloudru: ['#222222', ''],
    gpb: ['#2b61ec', ''],
    beeline: ['#ffda00', ''],
    megafon: ['#00b956', ''],
    tjournal: ['#fff', ''],
    koronapay: ['#e31a3c', ''],
    bitrix24: ['#143aff', ''],
    ipoteka: ['#fff', ''],
    dzen: ['#1a1b22', ''],
    goldapple: ['#deff00', ''],
    domrf: ['#fff', ''],
    citilink: ['#ff5200', ''],
    kontur: ['#fff',''],
    setka: ['#1b1b1e',''],
    renins: ['#542489',''],
    x5tech: ['#161616',''],
    t2: ['#fff',''],
    psb: ['#fff',''],
    rt: ['#fff',''],
    sogaz: ['#fff',''],
    mercuryo: ['#fff',''],
    purrweb: ['#6236ff',''],
    selectel: ['#eb4247',''],
    timewebcloud: ['#454cee',''],
    mws: ['#ff0032',''],
    ucell: ['#662d91',''],
    aaadesign: ['#191919',''],
    webest: ['#202128',''],
    yclients: ['#ffcb00',''],
    keysso: ['#204a7f',''],
    kvadra: ['#202124',''],
    krasgorgaz: ['#1564ae',''],
    aide: ['#435787', ''],
    lbgroup: ['#614795', ''],
  }),
)
export function companyBrand(name: string) {
  const key = companyKey(name),
    entry = lookup(key),
    monogram = monograms.get(key),
    slug = entry?.slug ?? monogram ?? key
  return { slug, icon: brands.get(slug), mark: (entry || monogram) ? marks.get(slug) : undefined }
}
