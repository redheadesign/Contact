import { describe, expect, it } from 'vitest'
import { analyzeContact, directorySearch, indexContacts, lookupKey, matchesIndexed } from './insights'
import { completeness, empty, fromProfile, type Contact, type Filters } from './model'

const card = (values: Partial<Contact> = {}): Contact => ({
  ...empty(), name: 'Ирина Демо', source: 'Telegram Web', exportable: false, ...values,
})

describe('directory search', () => {
  it('finds an emoji set by its local title without counting generic sets as work',()=>{
    const rows=[card({statusPackTitle:'Коты Дизайна'}),card({statusPackTitle:'Т-Банк Design'})]
    const index=indexContacts(rows)
    const search=directorySearch(index)
    expect(index.companies).toEqual([{name:'Т-Банк',count:1}])
    expect(search(rows,{query:'дизайна коты'})).toEqual([rows[0]])
    expect(search(rows,{company:'Tinkoff'})).toEqual([rows[1]])
    expect(completeness(rows[1])).toBe(completeness(card()))
  })
  it('scopes web lookups to an exact alias or complete name and respects owner decisions', () => {
    const rows = [card({telegram:'@demo_user'}),card({name:'Демо Автор'}),card({name:'Алексей'}),
      card({name:'Андрей | Дизайнер'}),card({bio:'Designer at Avito'}),card({manual:['company']})]
    const index = indexContacts(rows)
    expect(rows.map(c=>lookupKey(c,index.byId.get(c.id)!))).toEqual(['@demo_user','Демо Автор','','','',''])
    expect(directorySearch(index)(rows,{insight:'lookup'})).toEqual(rows.slice(0,2))
  })
  it('uses the same companies and aliases in the summary, quick filters and directory', () => {
    const rows = ['Сбер','Т-Банк','Авито','Альфа-Банк','Яндекс'].map(statusBrand=>card({statusBrand}))
    const direct = card({bio:'Product designer at Сбер'})
    rows.push(direct,card({statusBrand:'Авито',manual:['company']}))
    const index = indexContacts(rows)
    expect(index.companies).toHaveLength(5)
    const search = directorySearch(index)
    for (const {name,count} of index.companies)
      expect(search(rows,{company:name})).toHaveLength(count)
    expect(search(rows,{company:'Sber'})).toEqual([rows[0],direct])
    expect(search(rows,{query:'Тинькофф'})).toEqual([rows[1]])
  })
  it('keeps the filtered order, aliases and unconfirmed evidence rules while typing', () => {
    const rows = [
      card({name:'Семён', bio:'Аналитик в Т-Банке', conferences:['DevFest'], channel:'@demo_channel'}),
      card({name:'Семён | Т-Банк', telegram:'@demo_tbank', conferences:['DevFest']}),
      card({name:'Семён', company:'Т-Банк', manual:['company'], channelState:'none', profileState:'checked'}),
      card({name:'Профиль', telegram:'@demo_tbank', channelState:'unknown'}),
    ]
    const index = indexContacts(rows)
    const search = directorySearch(index)
    expect(search(rows, {})).toBe(rows)
    expect(search(rows, {query:'   '})).toBe(rows)
    const sorted = rows.slice().reverse()
    expect(search(sorted, {query:'семен Tinkoff'})).toEqual([rows[2],rows[0]])
    expect(search(rows, {query:'DEVfest  семЁн   аналитик @demo_channel'})).toEqual([rows[0]])
    const filters: Filters[] = [
      {company:'Тинькофф'}, {role:'аналитик'}, {conference:'devfest'}, {hasChannel:true},
      {hasChannel:false}, {minCompleteness:3}, {insight:'review'}, {insight:'missing'}, {insight:'unknown'},
    ]
    for (const f of filters) for (const query of ['сем', 'Тинькофф', '@demo_tbank', '', '  ']) {
      const expected = sorted.filter(c => matchesIndexed(c, {...f,query}, index.byId.get(c.id)!))
      expect(search(sorted, {...f,query})).toEqual(expected)
    }
  })

  it('never carries an old search result over to a corrected profile with the same id', () => {
    const old = card({name:'Профиль', bio:'Работаю в Т-Банке'})
    const next = {...old, bio:'Работаю в Сбере'}
    const query = {query:'Tinkoff'}
    expect(directorySearch(indexContacts([old]))([old], query)).toEqual([old])
    const search = directorySearch(indexContacts([next]))
    expect(search([next], query)).toEqual([])
    expect(search([next], {query:'Сбер'})).toEqual([next])
  })
})

describe('local affiliation evidence', () => {
  it.each([
    ['Ирина | Альфа-Банк', 'Альфа-Банк', ''],
    ['Ирина Т‑Банк', 'Т-Банк', ''],
    ['Ирина Т-Банк Product Designer', 'Т-Банк', 'Product Designer'],
    ['Денис Альфа-Банк команда платежей', 'Альфа-Банк', ''],
    ['Ирина | PM @Tinkoff', '', 'PM'],
    ['Ирина / Альфабанк / аналитик', 'Альфа-Банк', 'аналитик'],
    ['Ирина · CTO · Yandex', 'Яндекс', 'CTO'],
    ['Ирина (VK Tech)', 'VK Tech', ''],
    ['Ирина из Т-Банка', 'Т-Банк', ''],
    ['Ирина | QA (Сбер)', 'Сбер', 'QA'],
    ['Ирина — HR в Ozon', 'Ozon', 'HR'],
    ['Ирина | Дизайнер в Сбербанке', 'Сбер', 'Дизайнер'],
    ['Ирина | CTO at Forma', '', 'CTO'],
    ['Ира | Дизайнер', '', 'Дизайнер'],
  ])('keeps name labels out of confirmed fields for %s', (name, suggestion) => {
    const insight = analyzeContact(card({ name }))
    expect(insight).toMatchObject({ company: '', role: '', suggestion, confidence: 'low', review: true })
    expect(insight.reason).toMatch(/имен/)
  })

  it.each([
    ['Я продакт в Альфа-Банке. Пишу про дизайн.', 'Альфа-Банк', 'продакт'],
    ['I work at JetBrains', 'JetBrains', ''],
    ['Работаю в компании Яндекс Маркет', 'Яндекс Маркет', ''],
    ['CTO@Acme', 'Acme', 'CTO'],
    ['ex-CEO at Alfa Bank, сейчас PM в Т-Банке', 'Т-Банк', 'PM'],
    ['QA в Ozon Банк', 'Ozon Банк', 'QA'],
    ['Раньше работал в Tinkoff; теперь аналитик в Авито', 'Авито', 'аналитик'],
  ])('recognizes the current employer in %s', (bio, company, role) => {
    const insight = analyzeContact(card({ bio }))
    expect(insight).toMatchObject({ company, role, confidence: 'high', review: false })
    expect(insight.reason).toMatch(/описани/)
  })

  it.each([
    { name: 'Иван Альфа' },
    { name: 'Олег Тинькофф' },
    { name: 'Альфа-Банк' },
    { name: 'Мария | Альфа' },
    { name: 'Ирина | ex-Т-Банк' },
    { name: 'Ирина | ex-CEO | Т-Банк' },
    { bio: 'Меня интересует Т-Банк' },
    { bio: 'Ищем разработчика в Альфа-Банк' },
    { bio: 'Ищу работу в Т-Банке | Ozon' },
    { bio: 'Больше не работаю в Т-Банке' },
    { bio: 'Бывший CTO в Альфа-Банке' },
    { bio: 'Ex-CTO at T-Bank. Looking for a job' },
    { bio: 'Дизайнер в Москве' },
    { bio: 'Разработчик из Казани' },
    { name: 'Ирина | клиент Т-Банк' },
    { bio: 'Я продакт в финтехе' },
    { bio: 'Figma | Telegram | Notion' },
    { bio: 'Работаю в Альфе' },
    { telegram: '@ivan_alfabanker' },
    { telegram: '@firstname_alfa' },
    { channel: '@tbank' },
    { conferences: ['Встреча Т-Банк', 'Т-Банк', 'Tinkoff IT'] },
  ])('makes no employment claim from %o', (values) => {
    expect(analyzeContact(card(values))).toMatchObject({
      confidence: 'unknown', company: '', suggestion: '', review: false,
    })
  })
  it('keeps handles as review suggestions, regardless of chat count', () => {
    const row = card({ telegram: '@user_alfa_bank', conferences: ['Alfa Bank', 'День Альфа-Банка'] })
    expect(analyzeContact(row)).toMatchObject({
      confidence: 'low', review: true, company: '', suggestion: 'Альфа-Банк',
    })
    expect(indexContacts([row]).companies).toEqual([])
  })
  it('surfaces conflicting self-descriptions but treats spelling variants as one employer', () => {
    const c = card({ name: 'Ирина | Tinkoff', bio: 'CTO в Альфа-Банке' })
    const conflict = analyzeContact(c)
    expect(conflict).toMatchObject({ confidence: 'conflict', review: true, company: '' })
    expect(conflict.reason).toContain('Альфа-Банк')
    expect(conflict.reason).toContain('Т-Банк')
    expect(analyzeContact({ ...c, bio: 'CTO в Т-Банке' })).toMatchObject({
      company: 'Т-Банк', confidence: 'high', review: false,
    })
  })
  it('honors manual corrections, including explicitly blank company or role', () => {
    const c = card({ company: 'Сбербанк', manual: ['company', 'role'], bio: 'CTO at Alfa Bank' })
    expect(analyzeContact(c)).toMatchObject({ company: 'Сбер', confidence: 'manual', role: '' })
    expect(analyzeContact({ ...c, company: '' })).toMatchObject({ company: '', confidence: 'unknown' })
  })
  it('keeps former employers out of the directory even if the old parser extracted a label', () => {
    const old = fromProfile({ id: '1', name: 'Демо', username: '', bio: 'CTO в Москве' }, 'Форум')
    expect(old.company).toBe('')
    expect(analyzeContact(old).confidence).toBe('unknown')
    expect(analyzeContact(card({ company: 'ex-Яндекс' })).company).toBe('')
  })
})

describe('directory recommendations', () => {
  it('ranks facets by distinct contacts and keeps unknown and review separate', () => {
    const rows = [
      card({ bio: 'Работаю в Tinkoff', conferences: ['DevFest', 'devfest'] }),
      card({ company: 'Т-Банк', role: 'PM', manual: ['company','role'], conferences: ['DevFest', 'Quant'] }),
      card({ bio: 'pm в Альфа Банке' }),
      card({ bio: 'Работаю в Яндекс Маркет' }),
      card({ bio: 'Работаю в Яндекс' }),
      card({ conferences: ['Альфа-Банк'] }),
      card({ telegram: '@alex_tbank' }),
    ]
    const original = structuredClone(rows)
    const index = indexContacts([...rows, rows[1]])
    expect(index.byId.size).toBe(rows.length)
    expect(index.companies.length).toBe(4)
    expect(index.companies[0]).toEqual({ name: 'Т-Банк', count: 2 })
    expect(index.groups[0]).toEqual({ name: 'DevFest', count: 2 })
    expect(index.roles).toEqual([{ name: 'PM', count: 2 }])
    expect(index.unknown).toBe(1)
    expect(index.review).toBe(1)
    expect(rows).toEqual(original)
  })
  it('applies alias searches and filters without inflating battery or changing stored fields', () => {
    const c = card({ name: 'Ирина | Т-Банк | аналитик', conferences: ['DevFest'] })
    const row = analyzeContact(c)
    expect(matchesIndexed(c, { query: 'tinkoff аналитик', company: 'T Bank', role: 'аналитик' }, row)).toBe(false)
    const confirmed = {...c, bio: 'аналитик в Т-Банке'}
    expect(matchesIndexed(confirmed, { query: 'tinkoff аналитик', company: 'T Bank', role: 'аналитик' },
      analyzeContact(confirmed))).toBe(true)
    expect(matchesIndexed(c, { query: 'тинькофф', conference: 'другое' }, row)).toBe(false)
    expect(matchesIndexed(c, { minCompleteness: 2 }, row)).toBe(false)
    expect(completeness(c)).toBe(1)
    expect(c.company).toBe('')
    expect(c.role).toBe('')
    expect(c.exportable).toBe(false)
  })
  it('does not advertise a weak suggestion as confirmed', () => {
    const c = card({ telegram: '@anna_tbank' })
    const row = analyzeContact(c)
    expect(matchesIndexed(c, { insight: 'review' }, row)).toBe(true)
    expect(matchesIndexed(c, { insight: 'unknown' }, row)).toBe(false)
    expect(matchesIndexed(c, { company: 'Т-Банк' }, row)).toBe(false)
  })
})
