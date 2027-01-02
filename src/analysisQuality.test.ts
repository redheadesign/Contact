import { describe, expect, it, vi } from 'vitest'
import { acceptRow, analyzeContact, companyBadge, makeBatch, evidenceDetails } from './evidence'
import { citationLink } from './telegramCards'
import { indexContacts } from './insights'
import { localIntent, recommend } from './matching'
import { empty, type Contact } from './model'

const card = (extra: Partial<Contact>): Contact => ({
  ...empty(), name: 'Тест', source: 'Telegram Web', ...extra,
})
describe('visible employer evidence', () => {
  const stated = card({bio:'Product designer at Сбер — мобильные продукты, UX designer, UI Designer'})
  const saved = (c: Contact, relation: number): Contact => ({...c,
    proof:{relation,review:'Прямое подтверждение не найдено.',basis:makeBatch([c]).people[0].fragments}})
  it('recovers the badge in older model reviews and leaves a manual rejection alone', () => {
    const c = saved(stated,1)
    expect(companyBadge(analyzeContact(c))).toBe('Сбер')
    expect(evidenceDetails(c).lines.map(l=>l.text).join(' ')).not.toContain('не найдено')
    expect(companyBadge(analyzeContact({...c,manual:['company']}))).toBe('')
    expect(companyBadge(analyzeContact({...c,manual:['company'],company:'Ozon'}))).toBe('Ozon')
  })
  it('distinguishes a current employer from unrelated history outside the catalog', () => {
    const current = card({bio:'Product designer at Сбер CRM, ex-Designer at DemoStudio'})
    expect(companyBadge(analyzeContact(saved(current,1)))).toBe('Сбер')
    expect(companyBadge(analyzeContact(saved(card({bio:'Product designer at Сбер CRM, ex: UI Designer, ex – Brand Designer'}),1)))).toBe('Сбер')
    expect(companyBadge(analyzeContact(card({bio:'Product designer at Сбер CRM, ex-Sber'})))).toBe('')
    expect(companyBadge(analyzeContact(card({bio:'Ex-Product designer at Сбер CRM, Designer'})))).toBe('')
    expect(companyBadge(analyzeContact(card({bio:'Ex. Product designer at Сбер CRM'})))).toBe('')
  })
  it('separates a Premium hint from employment and treats matching evidence as corroboration', () => {
    const c = card({statusBrand:'Сбер'})
    const row = analyzeContact(c)
    expect(row).toMatchObject({confidence:'medium',review:true,company:'',badgeSource:'status'})
    expect(companyBadge(row)).toBe('Сбер')
    expect(makeBatch([c]).companies).toEqual([])
    expect(evidenceDetails({...c,bio:'Product designer at Сбер'}).lines.some(l=>l.text.includes('Premium'))).toBe(true)
    expect(companyBadge(analyzeContact({...c,bio:'Дизайнер в Авито'}))).toBe('Авито')
  })
  it.each(['ex Product designer at Сбер','Product designer at Сбер, проект завершён',
    'Хочу работать в Сбере','Клиент — Сбер','Ищу дизайнера в Сбер',
    'Product designer at Сбер | Designer at Avito','Не работаю в Сбере',
  ])('does not turn a status into a badge when contradicted by %s', bio => {
    expect(companyBadge(analyzeContact(card({bio,statusBrand:'Сбер'})))).toBe('')
  })
  it.each([2,3,4,6])('honors negative conclusions (%i) for the same evidence', relation => {
    expect(companyBadge(analyzeContact(saved({...stated,statusBrand:'Сбер'},relation)))).toBe('')
  })
  it('does not promote a profession or brand in a nickname or a generic star', () => {
    expect(companyBadge(analyzeContact(card({name:'Дизайнер | Сбер',statusBrand:'⭐'})))).toBe('')
  })
  it.each([['Т-Банк Design 2026','Т-Банк'],['Сбер • команда','Сбер'],['AlfaBank emoji','Альфа-Банк'],
    ['SberTech Team','СберТех'],['Яндекс Маркет — эмодзи','Яндекс Маркет'],['Tinkoff', 'Т-Банк']])(
    'uses the whole name in %s for discovery only',(statusPackTitle,company)=>{
      const c=card({statusPackTitle})
      const row=analyzeContact(c)
      expect(row).toMatchObject({confidence:'medium',review:true,company:'',badgeSource:'pack'})
      expect(companyBadge(row)).toBe(company)
      expect(evidenceDetails(c).lines.some(l=>l.text.includes(statusPackTitle))).toBe(true)
      expect(makeBatch([c])).toEqual(makeBatch([{...c,statusPackTitle:undefined}]))
      expect(companyBadge(analyzeContact({...c,manual:['company']}))).toBe('')
      expect(companyBadge(analyzeContact({...c,statusBrand:'Авито'}))).toBe('')
      expect(companyBadge(analyzeContact({...c,bio:'Product designer at Avito'}))).toBe('Авито')
    })
  it.each(['Telegram','Сбер и Яндекс','Apple','Alfa','Sber Fans','Avito / Сбер','Вакансии Сбера',
    'Т-Банк для клиентов','ex Sber','❌ Сбер','@Sber','NotSber','https://sber.ru','❤️'])(
    'does not guess from %s',statusPackTitle=>{
      expect(companyBadge(analyzeContact(card({statusPackTitle})))).toBe('')
    })
  it('respects contradictory text and past decisions even for a brand-specific set',()=>{
    for (const bio of ['ex designer at Sber','Ищу дизайнера в Сбер','Не работаю в Сбере'])
      expect(companyBadge(analyzeContact(card({bio,statusPackTitle:'Сбер'})))).toBe('')
    for (const relation of [2,3,4,6])
      expect(companyBadge(analyzeContact(saved({...stated,statusPackTitle:'Сбер'},relation)))).toBe('')
  })
  it('only shows evidence for the proposed company in the pinned card',()=>{
    const c=card({bio:'Продуктовый дизайнер',channelBio:'Личный канал о дизайне продуктов',
      statusPackTitle:'Сбер Design'})
    expect(evidenceDetails(c).lines).toEqual([{text:'Набор эмодзи «Сбер Design»'}])
    expect(evidenceDetails(c,'role').lines.some(l=>l.source==='bio')).toBe(true)
    const direct=saved({...stated,channelBio:c.channelBio},1)
    expect(evidenceDetails(direct).lines.some(l=>l.source==='bio')).toBe(true)
    expect(evidenceDetails(direct).lines.some(l=>l.source==='channel')).toBe(false)
  })
  it('uses the set title before an explicit artist credit and never credits the artist as the employer',()=>{
    for (const statusPackTitle of ['Сбер Design by @artist','Сбер • @art','Эмодзи команды Сбера от @demo']) {
      const c=card({statusPackTitle})
      expect(companyBadge(analyzeContact(c))).toBe('Сбер')
      expect(evidenceDetails(c).lines).toEqual([{text:'Набор эмодзи «'+statusPackTitle+'»'}])
      expect(JSON.stringify(makeBatch([c]))).not.toContain('@')
    }
    for (const statusPackTitle of ['Коты by @sber','@sber Design','Логотипы от @avito',
      'Сбер by @avito','Сбер by @t_bank','Сбер | @tbank','Сбер @user','Сбер и Яндекс by @demo'])
      expect(companyBadge(analyzeContact(card({statusPackTitle})))).toBe('')
  })
})

const post = (text: string, days = 1) => ({
  text, authored: true, date: new Date(Date.now() - days * 86400000).toISOString(),
})

describe('current employment, synthetic controls', () => {
  it.each([
    ['Аналитик в Ozon. Ищу новые знакомства', 'Ozon', 'Аналитик'],
    ['Я работаю в Альфа-Банке. Открыта для нетворкинга', 'Альфа-Банк', ''],
    ['Продуктовый дизайнер в Т-Банке | Ищу единомышленников', 'Т-Банк', 'Продуктовый дизайнер'],
    ['Аналитик в Сбере. Открыт для новых знакомств', 'Сбер', 'Аналитик'],
    ['Designer at Avito. Open for networking', 'Авито', 'Designer'],
  ])('keeps a separate networking note from obscuring a current job for %s', (bio, company, role) => {
    const c = card({bio})
    expect(analyzeContact(c)).toMatchObject({company, role, confidence:'high'})
    const batch = makeBatch([c])
    const ci = batch.companies.indexOf(company) + 1
    const ri = batch.roles.indexOf(role) + 1
    expect(ci).toBeGreaterThan(0)
    expect(acceptRow(c, batch, [1,1,ci,ri,[1],ri ? [1] : []])).toMatchObject({company,role})
  })
  it.each([
    "Аналитик в Альфа-Банке | это моя подруга",
    "Дизайнер в Авито | проект завершён",
    "Designer at Ozon. Project ended",
    "Дизайнер в Т-Банке — это мой друг",
    "UX/UI дизайнер в Т-Банке. Это про моего коллегу",
    "Разработчик в Сбере | проект закончился",
    "Я аналитик в Т-Банке. Открыта для работы в другой компании",
    "Product Designer at Ozon. That's my friend",
    "Дизайнер в Сбере. Ищу работу и новые знакомства",
    "Я работаю в Авито. Открыт для проектов и нетворкинга",
    "Я работаю в Ozon. Ищу новые знакомства для клиента",
  ])('rejects misattributed and ambiguous claims in %s even with a model vote', bio => {
    const c = card({bio})
    expect(analyzeContact(c)).toMatchObject({company:'',role:''})
    const batch = makeBatch([c])
    expect(batch.companies.length).toBeGreaterThan(0)
    const ri = Number(batch.roles.length > 0)
    expect(acceptRow(c, batch, [1,1,1,ri,[1],ri ? [1] : []])).toMatchObject({company:'',role:''})
  })
  it('keeps job qualifiers visible in the masked fragments without restoring personal names', () => {
    const rows = makeBatch([
      card({bio:'Аналитик в Сбере. Открыта для нетворкинга'}),
      card({bio:'Аналитик в Сбере. Это моя подруга Лидия'}),
      card({bio:'Аналитик в Сбере. Проект завершён'}),
    ]).people.map(p => p.fragments[0].text)
    expect(rows[0]).toContain('нетворкинга')
    expect(rows[1]).toMatch(/это моя подруга/iu)
    expect(rows[1]).not.toContain('Лидия')
    expect(rows[2]).toMatch(/проект завершён/iu)
  })
  it.each([
    'Привет 👋 я работаю в небольшой студии интерфейсов',
    'Сейчас работаю на местном производстве',
    'Я работаю в небольшой студии. Для связи пишите в личку',
    '🌀 Бренд-дизайнер в небольшой студии',
    'Работаю в студии. Открыта для нетворкинга',
  ])('flags an unresolved statement locally without guessing a logo for %s', bio => {
    expect(analyzeContact(card({bio}))).toMatchObject({company:'',review:true})
  })

  it.each([
    'Не работаю в студии',
    'Работаю в Figma.',
    'Работаю на себя',
    'Работаю в свободное время',
    'Я работаю в студии для клиентов',
    'Ищу работу в студии',
  ])('does not request a brand check for %s', bio => {
    expect(analyzeContact(card({bio}))).toMatchObject({company:'',review:false})
  })

  it('only asks for review when a later topic hides an unresolved work cue', () => {
    const c = card({bio:'Работаю в маленькой студии. Сейчас выступаю на встречах'})
    expect(analyzeContact(c)).toMatchObject({company:'', role:'', review:true})
    expect(makeBatch([c]).people).toEqual([])
    for (const bio of ['Работаю в Figma. Сейчас изучаю типографику',
      'Раньше работал в студии. Сейчас пишу заметки', 'Я не работаю в студии',
      'Связь designer@example.org', 'Мой друг сейчас дизайнер в Сбере']) {
      const row = card({bio})
      expect(analyzeContact(row).company).toBe('')
      if (!makeBatch([row]).people.length) expect(analyzeContact(row).review).toBe(false)
    }
  })

  it('keeps an unresolved workplace in review when Codex confirmed only the role', () => {
    const c = card({bio:'Я дизайнер. Работаю в небольшой студии интерфейсов'})
    const batch = makeBatch([c])
    expect(batch.roles).toHaveLength(1)
    const voted = acceptRow(c, batch, [1,0,0,1,[],[1]])!
    expect(voted.proof?.role?.value).toBe('дизайнер')
    expect(analyzeContact(voted)).toMatchObject({role:'дизайнер', company:'', review:true})
    expect(analyzeContact({...voted, manual:['company']})).toMatchObject({company:'',review:false})
    expect(makeBatch([voted]).people).toEqual(batch.people)
    for (const relation of [2,3,4]) {
      const other = acceptRow(c, batch, [1,relation,0,1,[],[1]])!
      expect(analyzeContact(other)).toMatchObject({company:'',review:false})
    }
  })

  it.each(['Я дизайнер', 'Я дизайнер. Работаю на себя', 'Я дизайнер. Работаю в Figma'])(
    'does not create workplace review from an ordinary role-only answer for %s', bio => {
      const c = card({bio})
      const voted = acceptRow(c, makeBatch([c]), [1,0,0,1,[],[1]])!
      expect(analyzeContact(voted)).toMatchObject({role:'дизайнер', company:'', review:false})
    })

  it('keeps negative cues and distinguishes a third party or channel title from a direct claim',()=>{
    const batch=makeBatch([
      card({bio:'Дизайнер в Т-Банке ❌'}),
      card({bio:'Моя подруга перешла из Сбера в Т-Банк'}),
      card({channelTitle:'Я дизайнер в Сбере',channelSource:'Профиль',channelState:'available'}),
    ])
    const texts=batch.people.map(p=>p.fragments[0].text)
    expect(texts[0]).toContain('❌')
    expect(texts[1]).toContain('подруга')
    expect(texts[2]).toMatch(/^Название канала: /)
  })
  it.each([
    ['Работаю продуктовым дизайнером в Т-Банке', 'Т-Банк', 'продуктовый дизайнер'],
    ['Я работаю в Альфа-Банке аналитиком', 'Альфа-Банк', 'аналитик'],
    ['Я работаю в Сбере менеджером продукта', 'Сбер', 'менеджер продукта'],
    ['Я — UX/UI Designer at T-Bank', 'Т-Банк', 'UX/UI Designer'],
    ['🎨 Product Designer в Т-Банке', 'Т-Банк', 'Product Designer'],
    ['UX/UI-дизайнер в Альфа-Банке', 'Альфа-Банк', 'UX/UI-дизайнер'],
    ['💼 Я работаю в Сбере аналитиком', 'Сбер', 'аналитик'],
    ['👩‍💻 Senior Product Designer at T-Bank', 'Т-Банк', 'Senior Product Designer'],
    ['Product Designer @ Т-Банк 🎨', 'Т-Банк', 'Product Designer'],
    ['Продуктовый дизайнер в Т-Банке. Ex-аналитик в Сбере', 'Т-Банк', 'Продуктовый дизайнер'],
    ['CTO at Ozon | ex-Yandex', 'Ozon', 'CTO'],
    ['CEO в Яндексе. Ранее работала в Т-Банке', 'Яндекс', 'CEO'],
    ['Я перешла из Сбера в Т-Банк', 'Т-Банк', ''],
    ['I work at Figma', 'Figma', ''],
    ['Работаю в компании Figma', 'Figma', ''],
  ])('keeps the active job and a verifiable citation for %s', (bio, company, role) => {
    const c = card({bio})
    expect(analyzeContact(c)).toMatchObject({company, role, confidence: 'high'})
    const batch = makeBatch([c])
    const ci = batch.companies.indexOf(company) + 1
    const ri = batch.roles.indexOf(role) + 1
    expect(ci).toBeGreaterThan(0)
    if (role) expect(ri).toBeGreaterThan(0)
    expect(acceptRow(c, batch, [1,1,ci,ri,[1],ri ? [1] : []])).toMatchObject({company, role})
  })

  it.each([
    'Моя подруга перешла из Сбера в Т-Банк',
    '❌ Дизайнер в Сбере',
    '🎨 Вакансия — дизайнер в Т-Банке',
    '💼 Экс-дизайнер в Т-Банке',
    '👩‍💻 Ищу работу в Т-Банке',
    '🎨 UX/UI-дизайнер для Альфа-Банка',
    'Product Designer @unverified.handle',
    'Дизайнер в Т-Банке ❌',
    '💼 Не работаю в Сбере',
    'Коллега теперь CTO в Альфа-Банке',
    'Мой друг сейчас дизайнер в Сбере',
    'She now works at Ozon',
    'Мои коллеги перешли из Ozon в Т-Банк',
    'Работаю в Figma',
    'Дизайнер в Figma',
    'Работаю в Telegram',
    'Работаю в Notion',
    'Работаю в Т-Банке. Уволилась',
    'Я PM в Т-Банке | ex-Т-Банк',
    'Работала аналитиком в Т-Банке',
    'Ищу работу продуктовым дизайнером в Т-Банке',
    'Работаю продуктовым дизайнером для Т-Банка',
    'CTO в Сбере | 2019–2023',
  ])('cannot promote an unrelated or ambiguous mention, even with a model vote, for %s', bio => {
    const c = card({bio})
    expect(analyzeContact(c).company).toBe('')
    const batch = makeBatch([c])
    batch.companies.forEach((_, i) => {
      expect(acceptRow(c, batch, [1,1,i+1,0,[1],[]])?.company).toBe('')
    })
  })

  it('prefers an authored post over a duplicate channel title, without counting it twice', () => {
    const text = 'Я CTO в Т-Банке'
    const c = card({channelTitle:text, channelPosts:[post(text)]})
    expect(analyzeContact(c).company).toBe('Т-Банк')
    const batch = makeBatch([c])
    expect(batch.people[0].fragments).toMatchObject([{id:1,source:'post'}])
    expect(acceptRow(c, batch, [1,1,1,1,[1],[1]])).toMatchObject({company:'Т-Банк', role:'CTO'})
    expect(analyzeContact({...c,channelPosts:[]}).company).toBe('')
  })

  it('does not erase a self-introduction when a later post describes a colleague', () => {
    const c = card({channelPosts:[post('Моя подруга перешла из Сбера в Т-Банк'), post('Я CTO в Ozon', 4)]})
    expect(analyzeContact(c)).toMatchObject({company:'Ozon', role:'CTO'})
  })

  it('distinguishes a first-person update from an unclaimed title in a channel', () => {
    const c = card({channelPosts:[post('Я сейчас CTO в Сбере')]})
    expect(analyzeContact(c)).toMatchObject({company:'Сбер', role:'CTO'})
    expect(analyzeContact({...c,channelPosts:[post('Сейчас CTO в Сбере')]})).toMatchObject({company:'',role:''})
  })

  it('treats a translation as the same job but still flags a different role or seniority', () => {
    const c = card({bio:'Продуктовый дизайнер в Т-Банке', channelPosts:[post('Я Product Designer at T-Bank')]})
    expect(analyzeContact(c)).toMatchObject({company:'Т-Банк',role:'Продуктовый дизайнер',review:false})
    expect(analyzeContact({...c,manual:['role'],role:'Product Designer'})).toMatchObject({review:false})
    for (const role of ['Product Manager', 'Lead Product Designer']) {
      expect(analyzeContact({...c,channelPosts:[post('Я ' + role + ' at T-Bank')]}))
        .toMatchObject({company:'Т-Банк',role:'',review:true})
    }
  })
})

describe('details next to an employment statement', () => {
  it.each([
    ['Я работаю в Сбере и веду канал о дизайне', 'Сбер'],
    ['Работаю в Альфа-Банке (малый бизнес)', 'Альфа-Банк'],
    ['Я в Т-Банке отвечаю за дизайн', 'Т-Банк'],
    ['Работаю дизайнером в Т-Банке с 2023 года', 'Т-Банк'],
    ['Веду продуктовую аналитику в Яндексе', 'Яндекс'],
    ['Product Designer at T-Bank (ex-Yandex)', 'Т-Банк'],
    ['Продуктовый дизайнер в Авито. Ищу стажёра в свою команду', 'Авито'],
    ['Я работаю в Альфа-Банке. Для связи пишите в личку', 'Альфа-Банк'],
    ['Клиент — Т-Банк. Дизайнер в Ozon', 'Ozon'],
    ['Product Designer at Yandex Market since 2020', 'Яндекс Маркет'],
    ['Я аналитик в Сбере, отдел мониторинга рисков. Раньше занимался логистикой.', 'Сбер'],
    ['Сейчас я продакт в Авито, до этого делал игры.', 'Авито'],
    ['После трёх лет в Сбере перешла в Яндекс. Сейчас здесь проектирую карты.', 'Яндекс'],
    ['Инженер данных в штате Сбера, сейчас занимаюсь качеством витрин.', 'Сбер'],
    ['Моё основное место работы — Т-Банк. Пилю SDK для мобильных разработчиков.', 'Т-Банк'],
    ['Работаю в Т-Банке с марта 2022 года, отвечаю за переводы', 'Т-Банк'],
    ['Я работаю в VK Tech. Мы ищем разработчика в команду платформы данных.', 'VK Tech'],
    ['I work at Apple. Hiring for our design team in London.', 'Apple'],
    ['Работаю в Яндекс Маркете — развиваю кабинет продавца', 'Яндекс Маркет'],
    ['Дизайнер в СберТехе — команда внутренних сервисов', 'СберТех'],
    ['I joined T-Bank in 2022 and still work there as a data analyst.', 'Т-Банк'],
    ["I'm a software engineer at Microsoft (Azure, developer experience).", 'Microsoft'],
    ['I currently work at Google, in the Search infrastructure group.', 'Google'],
    ['I work at JetBrains on the IDE performance team. Previously at Google.', 'JetBrains'],
    ['Senior Product Manager at Amazon — seller tools. Before this I was a designer at Apple.', 'Amazon'],
    ['I work at Figma as a product designer on the editor team. Ex-Microsoft.', 'Figma'],
    ['Работаю менеджером продукта в Wildberries с осени 2021-го.', 'Wildberries'],
    ['Я работаю в МТС уже четвёртый год. Для связи по митапам пишите в личку.', 'МТС'],
  ])('links the employer to the original source for %s', (bio, company) => {
    const c = card({bio})
    const batch = makeBatch([c])
    const index = batch.companies.indexOf(company) + 1
    expect(analyzeContact(c)).toMatchObject({company, confidence:'high'})
    expect(index).toBeGreaterThan(0)
    expect(acceptRow(c, batch, [1,1,index,0,[1],[]])?.company).toBe(company)
    for (const other of batch.companies.filter(v => v !== company)) {
      expect(acceptRow(c, batch, [1,1,batch.companies.indexOf(other)+1,0,[1],[]])?.company).toBe('')
    }
  })

  it.each([
    'Работаю в Альфа-Банке (подрядчик)',
    'Работаю в Ozon (бывший сотрудник)',
    'Работаю в Т-Банке с 2019 по 2022',
    'Дизайнер в Т-Банке с 2099 года',
    'Работаю в Telegram с 2020 года',
    'Я в Figma отвечаю за дизайн',
    'Коллега в Яндексе отвечает за дизайн',
    'Работаю в Сбере и веду канал. Уволилась',
    'Работаю в Яндексе и веду канал как подрядчик',
    'Дизайнер в Ozon. Ищу работу в Т-Банке',
    'Клиент — Т-Банк. Дизайнер в Т-Банке',
    'Product Designer at Ozon (ex-Ozon)',
    'Дизайнер в Т-Банке (экс-аналитик)',
    'Ищу стажёра. Дизайнер в Сбере',
    'Ищу стажёра в свою команду. Дизайнер в Т-Банке',
    'Ищу коллегу в Сбер. Для связи пишите в личку',
    'Вакансия. Дизайнер в Яндексе с 2023 года',
    'Работаю в Яндекс Маркете с декабря 2099 года',
    'Работаю в СберТехе по договору',
    'Работаю в Т-Банке (внештатный сотрудник)',
    'Работаю в Т-Банке с марта 2021 года по ноябрь 2022 года',
    'Я работаю в Ozon. Ищу новую работу в свою команду',
    'Я работаю в Ozon. Ищу клиента в свою команду',
    'Мой друг, теперь дизайнер в Т-Банке',
    'Сестра, теперь в Яндексе',
    'She, now CTO at Ozon',
    'I joined an Ozon webinar in 2023',
    'I joined Google in 2020 and left in 2023',
    'I work at Apple on a contract',
    'I work at Google. Hiring for our client in Berlin',
    'I am a contractor at Google on the developer tools team',
    'I work at Notion as a freelance designer',
    'Дизайнер в Ozon. Раньше работал в Ozon.',
  ])('does not drop a material qualifier in %s', bio => {
    const c = card({bio})
    const batch = makeBatch([c])
    expect(analyzeContact(c).company).toBe('')
    for (const [i] of batch.companies.entries())
      expect(acceptRow(c, batch, [1,1,i+1,0,[1],[]])?.company).toBe('')
  })
  it('keeps incidental recruiting and client roles out of the accepted answer', () => {
    const c = card({bio:'Я аналитик в Сбере. Мы ищем разработчика в команду продуктов.'})
    expect(analyzeContact(c)).toMatchObject({role:'аналитик',company:'Сбер'})
    const batch = makeBatch([c])
    expect(batch.roles).toContain('аналитик')
    expect(batch.people[0].fragments[0].text).toContain('ищем')
    const intro = card({bio:'Работаю в Альфа-Банке. Для связи пишите на example@example.invalid'})
    expect(analyzeContact(intro).company).toBe('Альфа-Банк')
    expect(JSON.stringify(makeBatch([intro]))).not.toContain('example')
  })

  it('distinguishes a first-person responsibility from a literal title', () => {
    for (const bio of ['Яндекс — мой работодатель с 2022 года', 'Веду дизайн платежей в Яндексе',
      'Строю дизайн-систему в Яндексе', 'Работаю в Яндексе над инфраструктурой',
      'My day job is building maps at Yandex', 'Уже третий год работаю в Яндексе']) {
      expect(analyzeContact(card({bio}))).toMatchObject({company:'Яндекс',role:''})
    }
    for (const bio of ['Мой друг ведёт дизайн в Яндексе', 'Яндекс — мой работодатель с 2099 года',
      'Я работаю в Яндексе по договору', 'My day job is building maps for Yandex',
      'Я работаю в Figma над прототипом', 'Строю дизайн-систему для Яндекса',
      'Дизайнер в Ozon. Сейчас на контракте', 'I work at Google as a contractor']) {
      expect(analyzeContact(card({bio})).company).toBe('')
    }
  })

  it('preserves title and seniority when the current project follows the employer', () => {
    expect(analyzeContact(card({bio:'Engineering manager at Alfa-Bank, currently leading the mobile team.'})))
      .toMatchObject({company:'Альфа-Банк',role:'Engineering manager'})
    expect(analyzeContact(card({bio:'Staff product designer at T-Bank'})))
      .toMatchObject({company:'Т-Банк',role:'Staff product designer'})
  })
})

describe('a cited Codex decision and local validation', () => {
  const vote = (c: Contact, name: string, relation = 1) => {
    const batch = makeBatch([c])
    const index = batch.companies.indexOf(name) + 1
    expect(index).toBeGreaterThan(0)
    return acceptRow(c, batch, [1,relation,index,0,[1],[]])!
  }
  it.each([
    ['С весны я в команде Альфа-Банка, отвечаю за доступность мобильного приложения.', 'Альфа-Банк'],
    ['Руковожу группой машинного обучения в Яндексе. Здесь пишу про поиск.', 'Яндекс'],
    ['Живу в Казани, работаю в Сбере инженером по нагрузочному тестированию.', 'Сбер'],
    ['Я из Ozon, веду команду разработки личного кабинета продавца.', 'Ozon'],
    ['В Авито я отвечаю за антифрод. До этого занимался доставкой в Ozon.', 'Авито'],
    ['Joined Microsoft last summer and still work here as a cloud architect.', 'Microsoft'],
  ])('only promotes a narrative with an explicit, cited decision: %s', (bio,company) => {
    const c = card({bio})
    expect(analyzeContact(c).company).toBe('')
    expect(vote(c,company,5).company).toBe('')
    expect(vote(c,company,7).company).toBe('')
    const accepted = vote(c,company)
    expect(accepted.company).toBe(company)
    expect(evidenceDetails(accepted).label).toBe('Указано в профиле')
    expect(JSON.stringify(makeBatch([c]))).not.toContain('modelClaim')
    expect(analyzeContact({...accepted,bio:'Личный блог'}).company).toBe('')
    expect(vote({...c,manual:['company'],company:'МТС'},company).company).toBe('МТС')
  })

  it.each([
    ['Моя подруга руководит командой в Яндексе.', 'Яндекс'],
    ['Я из Ozon, собираю марки.', 'Ozon'],
    ['Я из Ozon, отвечаю за дизайн как подрядчик.', 'Ozon'],
    ['Я в команде клиента Т-Банка, проектирую интерфейсы.', 'Т-Банк'],
    ['Я в команде Яндекса, веду команду дизайна. Оплата по договору.', 'Яндекс'],
    ['Я руковожу группой разработчиков в Сбере, но уже уволился.', 'Сбер'],
    ['Руковожу группой в другой компании. В гостях CTO из Сбера.', 'Сбер'],
    ['В Авито я отвечаю за антифрод. До этого занимался доставкой в Ozon.', 'Ozon'],
    ['Joined Microsoft for a webinar and still work here as a freelancer.', 'Microsoft'],
    ['Инженер данных в штате Сбера до 2020 года.', 'Сбер'],
  ])('rejects a wrong positive vote: %s', (bio,company) => {
    expect(vote(card({bio}), company).company).toBe('')
  })

  it('only credits the supported publication and invalidates a changed source', () => {
    const p = post('Руковожу командой дизайна в Сбере.')
    const source = card({channelPosts:[p]})
    const reviewed = vote(source,'Сбер')
    expect(evidenceDetails(reviewed).label).toBe('В публикации')
    expect(analyzeContact({...reviewed,channelPosts:[{...p,forwarded:true}]}).company).toBe('')
    expect(vote(card({channelTitle:p.text}),'Сбер').company).toBe('')
    expect(vote(card({intro:p.text}),'Сбер').company).toBe('')
    const batch = makeBatch([source])
    expect(acceptRow(source,batch,[1,1,1,0,[2],[]])).toBeNull()
    expect(acceptRow({...source,channelPosts:[]},batch,[1,1,1,0,[1],[]])).toBeNull()
  })
})

describe('job claims across profile clauses', () => {
  function resolve(bio: string, value: string) {
    const c = card({bio})
    const batch = makeBatch([c])
    const index = batch.companies.indexOf(value) + 1
    expect(index).toBeGreaterThan(0)
    return {
      local:analyzeContact(c).company,
      approved:acceptRow(c,batch,[1,1,index,0,[1],[]])?.company,
      rejected:acceptRow(c,batch,[1,5,index,0,[1],[]])?.company,
      wire:JSON.stringify(batch),
    }
  }

  it.each([
    ['Работаю в Авито, веду исследования для команды доставки', 'Авито'],
    ['Аналитик в Сбере. Сейчас отвечаю за удержание клиентов.', 'Сбер'],
    ['Дизайнер в Ozon. Проектирую приложение для малого бизнеса.', 'Ozon'],
    ['С января 2023 года работаю в Альфа-Банке тимлидом', 'Альфа-Банк'],
    ['С апреля работаю в МТС аналитиком', 'МТС'],
    ['Сейчас в штате Т-Банка, рисую интерфейсы для продавцов', 'Т-Банк'],
    ['Разработчик в Яндексе. Пишу сервисы для логистики на Go.', 'Яндекс'],
  ])('keeps the existing employment in %s', (bio,value) => {
    const decision = resolve(bio,value)
    expect(decision.local).toBe(value)
    expect(decision.approved).toBe(value)
  })

  it.each([
    ['В Авито я руковожу командой разработки, сейчас переводим сервисы на Go', 'Авито'],
    ['Недавно перешла в Сбер на позицию аналитика', 'Сбер'],
    ['Отвечаю за аналитику продукта в МТС', 'МТС'],
    ['Уже второй год работаю в Сбере инженером по тестированию', 'Сбер'],
    ['У меня в Т-Банке команда из двух инженеров', 'Т-Банк'],
    ['Работаю с данными в Ozon. Пишу про отток клиентов.', 'Ozon'],
    ['Я в Яндексе на должности инженера по тестированию', 'Яндекс'],
    ['Недавно устроился в МТС, сейчас развиваю приложение', 'МТС'],
    ['Тестовоеимя из VK, работаю UX-редактором в группе подписок', 'VK'],
    ['Делаю приложение для покупателей в Авито, я там аналитик', 'Авито'],
  ])('accepts a source-backed model vote without guessing a title in %s', (bio,value) => {
    const decision = resolve(bio,value)
    expect(decision).toMatchObject({local:'',approved:value,rejected:''})
    expect(decision.wire).not.toContain('Тестовоеимя')
  })

  it('distinguishes a new workplace from a project update', () => {
    const bio = 'Дизайнер в Сбере. Сейчас отвечаю за дизайн в Ozon'
    expect(resolve(bio,'Сбер')).toMatchObject({local:'',approved:''})
    expect(resolve(bio,'Ozon').approved).toBe('Ozon')
  })

  it.each([
    ['Работаю в агентстве, делаю интерфейсы для Т-Банка', 'Т-Банк'],
    ['В штате Сбера до 2020 года', 'Сбер'],
    ['С апреля 2099 года работаю в Яндексе', 'Яндекс'],
    ['В Яндексе я руковожу командой подрядчика', 'Яндекс'],
    ['В VK я занимаюсь спортом', 'VK'],
    ['У меня в VK группа по интересам', 'VK'],
    ['Клиент из МТС, работаю аналитиком', 'МТС'],
    ['Делаю сайт для Авито, я там гость', 'Авито'],
    ['Учу аналитику на курсе в Яндексе', 'Яндекс'],
    ['Я в Сбере на позиции разработчика по договору', 'Сбер'],
    ['Моя сестра недавно перешла в Ozon на позицию аналитика', 'Ozon'],
    ['Уже третий год работаю в Т-Банке инженером по договору', 'Т-Банк'],
    ['Недавно устроился в МТС, но уже уволился', 'МТС'],
    ['Хочу в команду аналитиков Сбера, сейчас делаю сайт для продавцов', 'Сбер'],
    ['Дизайнер в Ozon. Проектирую интерфейсы для команды Сбера', 'Ozon'],
    ['Я в VK, веду свой канал для дизайнеров', 'VK'],
  ])('blocks a misplaced vote in %s', (bio,value) => {
    expect(resolve(bio,value)).toMatchObject({local:'',approved:''})
  })
})

describe('local discovery', () => {
  it('uses the cited publication, never another post or a remote URL, and keeps IDs off the wire', () => {
    const c = card({
      channelPeerId:'-97',channelSource:'Профиль',channelState:'available',
      channelPosts:[
        {...post('Всем привет!'),target:'post:97:43'},
        {...post('Я дизайнер в Т-Банке', 2),target:'post:97:42'},
      ],
    })
    const details = evidenceDetails(c)
    expect(details.label).toBe('В публикации')
    const line = details.lines.find(l=>l.source==='post')!
    expect(citationLink(c,line)?.target).toBe('post:97:42')
    expect(JSON.stringify(makeBatch([c]))).not.toContain('post:97')
    expect(citationLink(c,{...line,target:'https://example.invalid'})).toBeUndefined()
    expect(citationLink({...c,channelPeerId:'-96'},line)).toBeUndefined()
    expect(citationLink({...c,channelSource:'Описание'},line)).toBeUndefined()
    expect(citationLink(c,{source:'post'})?.peer).toBe('-97')
    expect(citationLink(c,{source:'bio'})).toBeUndefined()
    c.channelState='none'
    expect(citationLink(c,line)).toBeUndefined()
    expect(analyzeContact(c).company).toBe('')
  })

  it('prefers an explicit employer over a tool in the question', () => {
    expect(localIntent('Найди дизайнера со знанием Figma из Т-Банка')).toMatchObject({
      company:'Т-Банк', role:'Дизайнер',
    })
  })
  it('can match topics in the channel description or recent original posts without inferring a job', () => {
    const bio = card({channelBio:'Финтех и прототипирование'})
    const author = card({channelPosts:[post('Прототипирование')]})
    const rows = [bio, author, card({channelState:'unknown', channelPosts:author.channelPosts}),
      card({channelPosts:[{...post('Прототипирование'),forwarded:true}]}),
      card({channelPosts:[post('Прототипирование', 181)]})]
    const hits = recommend(rows, indexContacts(rows), localIntent('Прототипирование'))
    expect(hits.map(hit => hit.contact.id).sort()).toEqual([bio.id,author.id].sort())
    expect(hits.every(hit => !analyzeContact(hit.contact).company)).toBe(true)
  })
})

describe('changing evidence on a previously analyzed card', () => {
  it('rechecks authorship, visibility, edited text, removals and snapshot references', () => {
    const p = {...post('Я CTO в Ozon'), forwarded:false}
    const c = card({channelPosts:[p]})
    const first = makeBatch([c])
    expect(analyzeContact(c).company).toBe('Ozon')
    p.authored = false
    expect(makeBatch([c]).people).toEqual([])
    p.authored = true
    p.forwarded = true
    expect(analyzeContact(c).company).toBe('')
    p.forwarded = false
    p.text = 'Я CTO в Т-Банке'
    expect(analyzeContact(c).company).toBe('Т-Банк')
    expect(acceptRow(c, first, [1,1,1,1,[1],[1]])).toBeNull()
    c.channelState = 'unknown'
    expect(analyzeContact(c).company).toBe('')
    c.channelState = 'available'
    expect(analyzeContact(c).company).toBe('Т-Банк')
    c.channelPosts = []
    expect(makeBatch([c]).people).toEqual([])
  })

  it('expires original posts and dated introductions even if the card is never edited', () => {
    const original = post('Я CTO в Ozon', 179)
    const c = card({channelPosts:[original], intro:'Я работаю в Ozon', introDate:original.date})
    const time = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(time)
    try {
      expect(makeBatch([c]).people[0].fragments).toHaveLength(2)
      now.mockReturnValue(time + 2 * 86400000)
      expect(makeBatch([c]).people).toEqual([])
      expect(analyzeContact(c).company).toBe('')
    } finally { now.mockRestore() }
  })
})
