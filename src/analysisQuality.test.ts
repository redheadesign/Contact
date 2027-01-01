import { describe, expect, it, vi } from 'vitest'
import { acceptRow, analyzeContact, makeBatch, evidenceDetails } from './evidence'
import { citationLink } from './telegramCards'
import { indexContacts } from './insights'
import { localIntent, recommend } from './matching'
import { empty, type Contact } from './model'

const card = (extra: Partial<Contact>): Contact => ({
  ...empty(), name: 'Тест', source: 'Telegram Web', ...extra,
})
const post = (text: string, days = 1) => ({
  text, authored: true, date: new Date(Date.now() - days * 86400000).toISOString(),
})

describe('current employment, synthetic controls', () => {
  it.each([
    ['Работаю продуктовым дизайнером в Т-Банке', 'Т-Банк', 'продуктовый дизайнер'],
    ['Я работаю в Альфа-Банке аналитиком', 'Альфа-Банк', 'аналитик'],
    ['Я работаю в Сбере менеджером продукта', 'Сбер', 'менеджер продукта'],
    ['Я — UX/UI Designer at T-Bank', 'Т-Банк', 'UX/UI Designer'],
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
