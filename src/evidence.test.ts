import { describe, expect, it } from 'vitest'
import { acceptRow, analyzeContact, evidenceDetails, makeBatch, needsReview } from './evidence'
import { indexContacts, matchesIndexed } from './insights'
import { addMany, completeness, empty, fromProfile, jsonRows, keyFor, type Contact } from './model'
import { analyzeAll, collections, status } from './review'
import type { Row } from './batchTypes'

const card = (values: Partial<Contact> = {}): Contact => ({
  ...empty(), name: 'Ира Кузнецова', tgId: '18000001', source: 'Профиль', ...values,
})
const recently = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
const apply = (c: Contact, row: Row) => acceptRow(c, makeBatch([c]), row)!

describe('professional evidence', () => {
  it.each([
    ['Дизайнер в Альфа-Банке, больше не работаю там', '', ''],
    ['Дизайнер в Альфа-Банке. Уволилась', '', ''],
    ['Перешёл из Альфа-Банка в Т-Банк', 'Т-Банк', ''],
    ['Дизайнер в Альфа-Банке, теперь в Т-Банке', 'Т-Банк', ''],
    ['Дизайнер в Альфа-Банке, теперь CTO в Т-Банке', 'Т-Банк', 'CTO'],
    ['Дизайнер в Альфа-Банке, сейчас я работаю в Т-Банке', 'Т-Банк', ''],
    ['Дизайнер в Альфа-Банке | 2020–2023', '', ''],
    ['Работаю в Альфа', '', ''],
    ['Я дизайнер в Альфе', '', 'дизайнер'],
    ['Я работаю в Альфа-Банке', 'Альфа-Банк', ''],
    ['Наша команда подрядчика для Т-Банка', '', ''],
  ])('does not turn old, ambiguous or negated claims into a current job for %s', (bio, company, role) => {
    const input = card({bio, company: 'Альфа-Банк', role: 'Дизайнер'})
    expect(analyzeContact(input)).toMatchObject({company, role})
    const {next} = analyzeAll({contacts:[input], deleted:{}})
    expect(next.contacts[0]).toMatchObject({company, role})
  })
  it('only archives when the profile and absence of channel were both verified', () => {
    const verified = fromProfile({name:'Ира',username:'',id:'1',bio:'',channelState:'none'}, 'Чат')
    const label = {...verified, tgId:'2', name:'Ира | Дизайнер'}
    const hidden = {...verified, tgId:'3', channelState:'unknown' as const}
    const unverified = {...verified, tgId:'4', profileState:undefined}
    const missing = {...verified, tgId:'5', profileState:'unavailable' as const}
    const {next} = analyzeAll({contacts:[verified,label,hidden,unverified,missing], deleted:{}})
    expect(collections(next)).toEqual({active:[label,hidden,unverified,missing], archived:[verified]})
    expect(status(label, analyzeContact(label), next.reviews[keyFor(label)])).toBe('Нужно проверить')
    expect(needsReview(label)).toBe(true)
    expect(analyzeContact(label).roleSuggestion).toBe('Дизайнер')
    expect(evidenceDetails(label,'role').label).toBe('Нужно проверить')
    expect(needsReview({...label, manual:['role']})).toBe(false)
    expect(indexContacts([label]).roles).toEqual([])
    expect(completeness(label)).toBe(1)
  })
  it('does not promote a stale result anywhere in the directory or export', () => {
    const c = card({company:'Т-Банк',role:'Product Designer'})
    expect(analyzeContact(c)).toMatchObject({company:'', role:''})
    expect(completeness(c)).toBe(1)
    expect(indexContacts([c])).toMatchObject({companies:[],roles:[]})
    expect(matchesIndexed(c, {company:'Т-Банк'}, analyzeContact(c))).toBe(false)
    expect(jsonRows([c], {})).toMatchObject([{company:null, role:null, completeness:1}])
    expect(makeBatch([c])).toEqual({companies:[],roles:[],people:[]})
  })
  it('refreshes reimported visible bios and chat IDs without changing manual fields', () => {
    const before = card({bio:'CEO в Ozon', role:'CMO',manual:['role'], chatRefs:[{id:'-2', title:'Форум'}]})
    const incoming = card({source:'Telegram Web', bio:'Дизайнер в Т-Банке', profileState:'unavailable',
      chatRefs:[{id:'-3', title:'Форум'}]})
    const merged = addMany({contacts:[before],deleted:{}}, [incoming]).contacts[0]
    expect(merged).toMatchObject({company:'Т-Банк', role:'CMO', bio: incoming.bio})
    expect(merged.chatRefs).toHaveLength(2)
  })
})

describe('minimal batch and validated response', () => {
  it('emits professional fragments and no contact, group, link, message, phone or identity fields', () => {
    const input = card({
      name:'Ира Кузнецова | Дизайнер', telegram:'@ira_test',
      bio:'Я Ира Кузнецова, работаю в Т-Банке. Больше не работаю там. @ira_test https://t.me/secret +7 999 123 0000',
      channel:'@hidden', channelTitle:'Ирина', avatar:'data:image/test', conferences:['Закрытая группа'],
      chatRefs:[{id:'-12345', title:'Закрытая группа'}],
      channelPosts:[{text:'Альфа-Банк',date:recently(1)}, {text:'Я CTO в Ozon',date:recently(1),authored:true,forwarded:true}],
    })
    const batch = makeBatch([card(),input])
    expect(batch.people).toHaveLength(1)
    expect(batch.people[0].id).toBe(2)
    expect(batch.companies).toEqual(['Т-Банк'])
    const wire = JSON.stringify(batch)
    expect(wire).toMatch(/Больше не работаю там/)
    expect(wire).not.toMatch(/Ира|Кузнецова|@|ira_test|secret|hidden|https|t\.me|999|12345|18000001|Закрытая|data:|Альфа|Ozon/i)
  })
  it('checks dictionary IDs and references against the exact person and current snapshot', () => {
    const a = card({bio:'CTO в Т-Банке'}), b = card({bio:'CEO в Альфа-Банке'})
    const batch = makeBatch([a,b])
    for (const invalid of [
      [2,1,2,2,[1],[1]], [1,1,2,2,[1],[1]], [1,1,1,1,[2],[1]],
      [1,1,1,1,[1,1],[1]], [1,1,1,0,[1],[1]], [1,9,0,0,[],[]],
    ] as Row[]) expect(acceptRow(a,batch,invalid)).toBeNull()
    expect(acceptRow({...a,bio:'CEO в Ozon'},batch,[1,1,1,1,[1],[1]])).toBeNull()
    const result = acceptRow(a,batch,[1,1,1,1,[1],[1]])!
    expect(result).toMatchObject({company:'Т-Банк',role:'CTO'})
    expect(result.proof?.company?.grounds).toEqual(batch.people[0].fragments)
    expect(makeBatch([result,b])).toEqual(batch)
    expect(evidenceDetails(result).label).toBe('Указано в профиле')
  })
  it.each([0,2,3,4,5,6])('does not reinstate a rejected employer from local rules, relation %s', relation => {
    const c = card({bio:'Дизайнер в Альфа-Банке'})
    const result = apply(c,[1,relation,relation ? 1 : 0,1,relation ? [1] : [],[1]])
    expect(result).toMatchObject({company:'',role:'Дизайнер'})
    expect(needsReview(result)).toBe(true)
    expect(analyzeAll({contacts:[result],deleted:{}}).next.contacts[0].company).toBe('')
    expect(analyzeContact({...result,bio:'CEO в Т-Банке'})).toMatchObject({company:'Т-Банк', role:'CEO'})
  })
  it('accepts a role independently, and respects corrections and explicit rejection even after reanalysis', () => {
    expect(apply(card({bio:'Я дизайнер'}), [1,0,0,1,[],[1]])).toMatchObject({role:'дизайнер',company:''})
    const input = card({bio:'Дизайнер в Альфа-Банке',manual:['company','role'],company:'Ozon'})
    const confirmed = apply(input,[1,1,1,1,[1],[1]])
    expect(confirmed).toMatchObject({company:'Ozon',role:''})
    expect(evidenceDetails(confirmed).label).toBe('Подтверждено вами')
    expect(needsReview(confirmed)).toBe(true)
    const rejected = apply({...input, company:''},[1,1,1,1,[1],[1]])
    expect(analyzeContact(rejected)).toMatchObject({company:'',role:'',suggestion:'',review:false})
  })
  it('requires independent, original, recent evidence of actual team membership', () => {
    const input = card({bio:'Мы в Т-Банке развиваем платежи',
      channelPosts:[{text:'Наша команда Т-Банка запустила переводы',authored:true,date:recently(5)}]})
    const result = apply(input,[1,7,1,0,[1,2],[]])
    expect(result.company).toBe('Т-Банк')
    expect(evidenceDetails(result).label).toBe('По косвенным данным')
    expect(evidenceDetails(result).lines).toHaveLength(3)
    expect(analyzeContact({...result,channelPosts:[]} ).company).toBe('')
    for (const patch of [{date:recently(200)},{forwarded:true},{authored:false},{text:input.bio}]) {
      const bad = {...input,channelPosts:[{...input.channelPosts![0], ...patch}]}
      expect(makeBatch([bad]).people[0].fragments).toHaveLength(1)
    }
    const blocked = {...input, channelPosts:[{...input.channelPosts![0],text:'Наша команда агентства ищет дизайнера для Т-Банка'}]}
    expect(apply(blocked,[1,7,1,0,[1,2],[]]).company).toBe('')
  })
  it('uses the newer author statement when a dated introduction is superseded', () => {
    const c = card({intro:'Я дизайнер в Альфа-Банке', introDate:recently(145),
      channelPosts:[{text:'Перешла из Альфа-Банка в Т-Банк',date:recently(2),authored:true}]})
    expect(analyzeContact(c)).toMatchObject({company:'Т-Банк',role:''})
    expect(analyzeContact({...c,channelPosts:[
      {text:'Ушла из Альфа-Банка',date:recently(3),authored:true},
    ]})).toMatchObject({company:'',role:''})
    expect(makeBatch([{...c, introDate:recently(200), channelPosts:[]}]).people).toEqual([])
  })
  it('uses a matching product and team context as corroboration, never an unrelated team or name label', () => {
    const c = fromProfile({id:'1',name:'Ира',username:'',bio:'Мы в Т-Банке развиваем платежи',
      snippet:'Отвечаю за платежи в нашей команде',messageDate:recently(2)},'Чат')
    expect(apply(c,[1,7,1,0,[1,2],[]]).company).toBe('Т-Банк')
    expect(apply({...c,intro:'Отвечаю за карты в нашей команде'},[1,7,1,0,[1,2],[]]).company).toBe('')
    expect(apply({...c,intro:undefined,name:'Ира | Т-Банк'},[1,7,1,0,[1,2],[]]).company).toBe('')
  })
})
