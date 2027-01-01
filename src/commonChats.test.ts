import { describe, expect, it } from 'vitest'
import { empty } from './model'
import { commonChats, chatPhotos, lookupChat } from './commonChats'
import { portable } from './transfer'

const forum = {title:'Рабочая группа', id:'-101'}
const other = {...forum, id:'-102'}
const legacy = {...empty(), tgId:'102', conferences:[forum.title], source:'Telegram Web'}
const person = {...legacy, chatRefs:[forum]}
const photo = 'data:image/jpeg;base64,/9j/AA=='

describe('shared chat previews', () => {
  it('keeps homonyms separate, ignores invalid IDs, removes duplicate chips', () => {
    expect(commonChats({...person, conferences:[forum.title,forum.title],
      chatRefs:[forum, other, forum, {...other, id:'102'}, {...forum, id:'-2?x'}]}))
      .toEqual([forum,other])
    expect(commonChats(legacy)).toEqual([{title:forum.title,id:''}])
    expect(commonChats({...legacy,conferences:[]})).toEqual([])
  })
  it('only resolves a unique exact title from a complete, current folder', () => {
    const list = {state:'ready' as const, groups:[forum]}
    expect(lookupChat(forum.title,list)).toEqual(forum)
    expect(lookupChat(forum.title.toLowerCase(),list)).toBeUndefined()
    expect(lookupChat(forum.title,{...list,groups:[forum,other]})).toBeUndefined()
    expect(lookupChat(forum.title,{...list,groups:[{...forum,id:'-1#post'}]})).toBeUndefined()
    expect(lookupChat(forum.title,{...list,limited:true})).toBeUndefined()
    expect(lookupChat(forum.title,{...list,state:'login'})).toBeUndefined()
  })
  it('keeps only linked photos in the vault and leaves transfer cards untouched', () => {
    const data = {contacts:[person, {...person,id:'two'}],deleted:{}}
    const incoming = [{...forum,avatar:photo},{...other,avatar:photo}]
    const photos = chatPhotos(data,incoming)
    expect(photos).toEqual({[forum.id]:photo})
    expect(chatPhotos({...data,chatPhotos:photos},[{...forum,avatar:'file:///x.png'}])).toEqual(photos)
    expect(chatPhotos({...data,chatPhotos:photos,contacts:[]})).toBeUndefined()
    expect(chatPhotos({...data,contacts:[legacy]},incoming)).toBeUndefined()
    expect(JSON.stringify(portable(person))).not.toContain(photo)
    expect(JSON.stringify(portable(person))).not.toContain(forum.id)
  })
})
