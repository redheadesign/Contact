import { describe, expect, it } from 'vitest'
import { addMany, completeness, empty, fromProfile, keyFor, type Contact, type Data } from './model'
import { analyzeAll, collections, moveCard, pruneReviews, status } from './review'
import { analyzeContact, indexContacts, matchesIndexed } from './insights'
import { recommend, localIntent } from './matching'

function profile(id: string, patch: Partial<Contact> = {}): Contact {
  return { ...fromProfile({id, name:'Гость ' + id, username:'', bio:'',channelState:'none'}, 'Demo'), ...patch }
}
const data = (...contacts: Contact[]): Data => ({contacts,deleted:{}})

describe('local analysis', () => {
  it('fills only supported fields and runs repeatedly without rewriting the same card', () => {
    const raw = profile('1',{bio:'Продуктовый дизайнер в Т-Банке. Мой канал — @product_demo'})
    const {next,counts} = analyzeAll(data(raw))
    expect(counts).toMatchObject({companies:1,roles:1,channels:1,updated:1})
    expect(next.contacts[0]).toMatchObject({company:'Т-Банк',role:'Продуктовый дизайнер',channel:'@product_demo'})
    expect(completeness(next.contacts[0])).toBe(5)
    expect(completeness(raw)).toBe(4)
    expect(analyzeAll(next).next.contacts[0]).toBe(next.contacts[0])
    expect(analyzeAll(next).counts.updated).toBe(0)
  })
  it('keeps weak clues as suggestions, ignores @channel affiliation and respects a manual clear', () => {
    const weak = profile('1',{name:'Ира | Т-Банк'})
    const manual = profile('2',{bio:'CEO в Ozon. Мой канал — @product_demo',manual:['company','channel','role']})
    const channel = profile('3',{channel:'Т-Банк'})
    const result = analyzeAll(data(weak,manual,channel))
    expect(result.next.contacts).toEqual([weak,manual,channel])
    expect(analyzeContact(channel)).toMatchObject({review:true,company:'',suggestion:'Т-Банк'})
    expect(analyzeContact({...channel,channel:'@tbank'}).suggestion).toBe('')
    expect(completeness(weak)).toBe(1)
  })
  it('does not archive unknown profiles, manually edited fields, imported member lists or a weak clue', () => {
    const unknown = {...fromProfile({id:'1',name:'Юзер',username:''},'Demo'),source:'Telegram Web'}
    const pending = profile('2',{channelSource:'Не проверен'})
    const cleared = profile('3',{manual:['role']})
    const weak = profile('4',{telegram:'@test_tbank'})
    const local = {...empty(),name:'Только имя'}
    const list = [unknown,pending,cleared,weak,local]
    const {next} = analyzeAll(data(...list))
    expect(collections(next)).toEqual({active:list, archived:[]})
    expect(status(unknown,analyzeContact(unknown))).toBe('Не проверен')
    expect(status(unknown,analyzeContact(unknown),next.reviews[keyFor(unknown)])).toBe('Не проверен')
    expect(next.reviews[keyFor(unknown)].analyzedAt).toBeUndefined()
    expect(matchesIndexed(unknown,{insight:'missing'},analyzeContact(unknown))).toBe(true)
  })
  it('auto-archives only a checked empty profile and respects restore on the next batch', () => {
    const card = profile('1')
    const {next,counts} = analyzeAll(data(card))
    expect(counts.archived).toBe(1)
    expect(collections(next).archived).toEqual([card])
    expect(next.reviews[keyFor(card)].archived).toBe('empty')
    const restored = moveCard(next,card)
    expect(analyzeAll(restored).counts.archived).toBe(0)
    expect(collections(restored).active).toEqual([card])
    expect(pruneReviews({...next,contacts:[]}).reviews).toEqual({})
  })
  it('keeps personal cards out of indexing, recommendations and future reimports', () => {
    const card = profile('1',{company:'Т-Банк',role:'Product Designer'})
    const after = addMany(moveCard(data(card),card,'personal'),[profile('1',{conferences:['More']})])
    const {active,archived} = collections(analyzeAll(after).next)
    expect(active).toHaveLength(0)
    expect(archived).toHaveLength(1)
    expect(archived[0].conferences).toContain('More')
    expect(recommend(active,indexContacts(active),localIntent('Т-Банк'))).toEqual([])
  })
})
