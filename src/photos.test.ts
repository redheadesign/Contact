import { describe, it, expect } from 'vitest'
import { collectPhotos, sourceChats, isPhoto } from './photos'
import { addMany, empty, jsonRows } from './model'
import { portable, validateTransfer } from './transfer'

const jpg = 'data:image/jpeg;base64,/9j/AAAA'
const person = { ...empty(), tgId: '512', name: 'Пользователь', company: 'Вручную',
  manual:['company','telegram'], conferences: ['Конференция'], source:'Telegram Web' }
const db = { contacts: [person], deleted: {}, avatars: {'512':jpg} }
describe('Local photos', () => {
  it('associates by Telegram ID and keeps a previous photo when a group omits one', () => {
    const {avatars, changed} = collectPhotos(db, [
      { id:'513', avatar:jpg }, {id:'512'}, { id:'512', avatar:'https://example.com/image.jpg' },
    ])
    expect(avatars).toEqual({'512':jpg})
    expect(changed).toBe(0)
    expect(collectPhotos({...db, contacts:[]}).avatars).toEqual({})
    expect(sourceChats([person], '512')).toEqual(new Set(['Конференция']))
    expect(sourceChats([person], '513').size).toBe(0)
  })
  it('keeps photos out of cards, portable files and JSON, protecting existing edits', () => {
    const other = { ...empty(), tgId:'514', name:'Другой', source:'Telegram Web', avatar:jpg }
    const next = addMany(db, [{ ...person, telegram:'@test_user', avatar:jpg, company:'Другое', conferences:['Новый чат'] }, other])
    expect(validateTransfer({version:1,contacts:next.contacts.map(portable)})).toHaveLength(2)
    expect(JSON.stringify(next.contacts.map(portable))).not.toContain('base64')
    expect(next.contacts[0]).toMatchObject({ telegram:'', company:'Вручную', conferences:['Конференция','Новый чат'] })
    expect(JSON.stringify(jsonRows(next.contacts,{}))).not.toContain('base64')
    expect(next.contacts[1]).not.toHaveProperty('avatar')
  })
  it('limits photo memory and blocks non-jpeg sources', () => {
    for(const src of ['file:///invalid.jpg','data:image/svg+xml;base64,/9j/AA',jpg+'A'.repeat(4096)])
      expect(isPhoto(src)).toBe(false)
    const members = Array.from({length:4200},(_,i)=>({id:String(i+1), avatar:jpg.padEnd(4096,'A')}))
    const {skipped,changed} = collectPhotos({contacts:members.map(p=>({...person,tgId:p.id})),deleted:{}},members)
    expect(skipped).toBe(104)
    expect(changed).toBe(4096)
  })
})
