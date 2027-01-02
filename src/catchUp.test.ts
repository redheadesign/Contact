import { describe, expect, it, vi } from 'vitest'
import type { Batch, Row, Run } from './batchTypes'
import { empty, keyFor, type Contact, type Data } from './model'
import { applyDirectory, startCatchUp, runCatchUp, type CatchUpRunner, type DirectoryReply } from './catchUp'
import { sheetSize, type Sheet } from './statusSheets'
import { analyzeContact, companyBadge } from './evidence'
import { addMany } from './model'
import { chatPreviewId, commonChats } from './commonChats'
import { portable } from './transfer'
import { summarizeRun } from './summary'

const avatar='data:image/jpeg;base64,/9j/AAAA'
const person = (i:number, icon=true):Contact=>({...empty(),tgId:String(i+1000), source:'Telegram Web',
  conferences:['Конференция'],name:'Тест',profileState:'checked',channelState:'none',
  ...(icon && {statusIcon:avatar,statusDocId:String(i+2000),statusPackTitle:'Team'})})
function data(contacts:Contact[]):Data {
  const analysis:Run={id:'a',title:'Все',created:'',notices:[],calls:2,cloud:true,model:'previous',effort:'low',
    profiles:{loaded:contacts.length,changed:[],channels:0,posts:0,unavailable:[]},
    versions:{rules:2,dictionary:3,decision:1},items:contacts.map(c=>({id:c.id,state:'empty'}))}
  return {contacts,analysis,deleted:{}}
}
const page:DirectoryReply={saved:['1000'],stage:6,groups:[
  {id:'-10',title:'Конференция',avatar,members:['1000','1002']},
  {id:'-20',title:'Другое',avatar,members:['1001']},
]}
const ok=async (batch:Batch)=>({rows:batch.people.map(({id}):Row=>[id,0,0,0,[],[]])})
function fixture(before:Data) {
  let db=before
  const controller=new AbortController()
  const read=()=>db
  const worker:CatchUpRunner={read,commit:async apply=>{db=apply(db)},signal:controller.signal,
    readDirectory:vi.fn(async()=>page),sheet:async list=>({titles:list.map(t=>t.title),jpeg:'test'}),
    recognize:vi.fn(async ({titles}:Sheet)=>({checked:titles.length,matches:[]})),request:vi.fn(ok)}
  return {read,worker,controller}
}

describe('restore only verified legacy group links and contact flags',()=>{
  it('stores one group preview for repeated members with exact roster IDs',()=>{
    const db=data([person(0),person(1),person(2)])
    const next=applyDirectory(db,page)
    expect(next.chatPhotos).toEqual({'-10':avatar})
    expect(next.contacts.map(c=>c.chatRefs?.[0]?.id)).toEqual(['-10',undefined,'-10'])
    expect(next.contacts.map(c=>c.telegramContact)).toEqual([true,undefined,undefined])
    expect(applyDirectory(next,page)).toEqual(next)
    const update=addMany(next,[{...person(0),telegramContact:false}])
    expect(update.contacts[0].telegramContact).toBe(false)
    expect(update.contacts[0].name).toBe(next.contacts[0].name)
  })
  it('shows verified conference artwork on an old card without assigning an unverified peer',()=>{
    const groups=[{...page.groups[0],single:true}]
    const db=applyDirectory(data([person(0),person(1)]),{...page,groups})
    const legacy=db.contacts[1]
    const [row]=commonChats(legacy)
    expect(row.id).toBe('')
    expect(db.chatPhotos?.[chatPreviewId(legacy,row)]).toBe(avatar)
    expect(legacy.chatRefs).toBeUndefined()
    expect(portable(legacy)).not.toHaveProperty('chatArt')
    expect(applyDirectory(db,page).contacts[1].chatArt).toBeUndefined()
    expect(applyDirectory(db,{...page,groups:[...groups,{...groups[0],id:'-11'}]}).contacts[1].chatArt).toBeUndefined()
    const verified=applyDirectory(db,{...page,groups:[{...groups[0],members:['1001']}]})
    expect(verified.contacts[1].chatArt).toBeUndefined()
    expect(verified.contacts[1].chatRefs?.[0].id).toBe('-10')
    const conflict=data([{...person(0),chatRefs:[{id:'-9',title:'Конференция'}]},person(1),person(2)])
    expect(applyDirectory(conflict,{...page,groups}).contacts[1].chatArt).toBeUndefined()
  })
  it('ignores ambiguous titles, archived or removed contacts, and external avatars',()=>{
    const db=data([person(0),person(1),person(2)])
    db.reviews={[keyFor(db.contacts[0])]:{archived:'manual'}}
    db.deleted[keyFor(db.contacts[1])]='earlier'
    const next=applyDirectory(db,{...page,saved:['1000','1001'],groups:[
      ...page.groups,{...page.groups[0],id:'-30',avatar:'https://example.test'},
    ]})
    expect(next.chatPhotos).toBeUndefined()
    expect(next.contacts).toEqual(db.contacts)
    expect(applyDirectory(db,{...page,groups:[{...page.groups[0],avatar:'file:///test'}]}).chatPhotos).toBeUndefined()
  })
})

describe('scoped catch-up',()=>{
  it('requires an idle, completed cloud run',()=>{
    const db=data([person(1)])
    const copy=(change:Partial<Run>)=>({...db,analysis:{...db.analysis!,...change}})
    for (const bad of [copy({stopped:true}),copy({cloud:false}),copy({profiles:undefined}),
      copy({items:[{id:'one',state:'waiting'}]}),copy({items:[]})]) expect(()=>startCatchUp(bad)).toThrow()
  })
  it('checkpoints complete icon sheets and only sends the outstanding suffix after restart',async()=>{
    const db=data(Array.from({length:sheetSize+1},(_,i)=>person(i)))
    const {read,worker}=fixture(startCatchUp(db))
    const calls:number[]=[]
    worker.recognize=async ({titles})=>{
      calls.push(titles.length)
      return {checked:calls.length===2?0:titles.length,matches:[],tokens:23}
    }
    await expect(runCatchUp(worker)).rejects.toThrow()
    expect(read().catchUp).toMatchObject({stage:'icons',calls:1,checked:sheetSize,titleCount:1})
    await runCatchUp(worker)
    expect(calls).toEqual([sheetSize,1,1])
    expect(read().catchUp).toMatchObject({stage:'done',calls:2,checked:sheetSize+1})
    expect(read().analysis?.tokens).toBe(46)
    expect(worker.request).not.toHaveBeenCalled()
    expect(worker.readDirectory).toHaveBeenCalledTimes(1)
    const again=fixture(startCatchUp(read(),false))
    await runCatchUp(again.worker)
    expect(again.worker.recognize).not.toHaveBeenCalled()
    expect(again.read().catchUp).toMatchObject({stage:'done',calls:2,total:sheetSize+1,checked:sheetSize+1,titleCount:1})
    const report=summarizeRun(again.read())
    expect(report?.statusOnly).toBe(sheetSize+1)
    expect(report?.counts.codex).toBe(0)
  })
  it('subdivides invalid numbering once and saves each valid half',async()=>{
    const calls:number[]=[]
    const {worker,read}=fixture(startCatchUp(data(Array.from({length:sheetSize},(_,i)=>person(i)))))
    worker.recognize=async ({titles})=>{
      calls.push(titles.length)
      return {checked:calls.length===1 ? 0 : titles.length,matches:[]}
    }
    await runCatchUp(worker)
    expect(calls).toEqual([144,72,72])
    expect(read().catchUp).toMatchObject({stage:'done',calls:2,checked:144,total:144})
  })
  it('never retries quota or login errors and never recursively splits an invalid response',async()=>{
    for (const [message,count] of [['SPLIT',2],['Достигнут лимит Codex. Повторите позже.',1],
      ['Войдите в Codex через ChatGPT.',1],['Запрос отменён.',1]] as const) {
      const {worker,read}=fixture(startCatchUp(data(Array.from({length:sheetSize},(_,i)=>person(i)))))
      worker.recognize=vi.fn(async()=>{throw message})
      await expect(runCatchUp(worker)).rejects.toBe(message)
      expect(worker.recognize).toHaveBeenCalledTimes(count)
      expect(read().catchUp?.checked).toBe(0)
    }
  })
  it('repairs a legacy contacts menu failure once and resumes with a smaller first sheet',async()=>{
    const db=startCatchUp(data(Array.from({length:sheetSize*2+10},(_,i)=>person(i))))
    const {read,worker}=fixture(db)
    const calls:number[]=[]
    worker.recognize=async ({titles})=>{
      calls.push(titles.length)
      if(calls.length===2)throw Error('offline')
      return {checked:titles.length,matches:[]}
    }
    await expect(runCatchUp(worker)).rejects.toThrow('offline')
    await worker.commit(d=>({...d,catchUp:{...d.catchUp!,bookStep:1,bookVersion:undefined}}))
    await runCatchUp(worker)
    expect(calls).toEqual([144,144,72,82])
    expect(worker.readDirectory).toHaveBeenCalledTimes(2)
    expect(read().catchUp).toMatchObject({stage:'done',bookVersion:2,checked:298,calls:3})
  })
  it('a stale response cannot belong to another run or a paused job',async()=>{
    for (const pause of [false,true]) {
      const {worker,read,controller}=fixture(startCatchUp(data([person(1)]),false))
      worker.recognize=async ()=>{
        if (pause) controller.abort()
        else await worker.commit(d=>({...d,analysis:{...d.analysis!,id:'new'}}))
        return {checked:1,matches:[]}
      }
      await runCatchUp(worker)
      expect(read().contacts[0].statusFinding).toBeUndefined()
      expect(read().catchUp?.checked).toBe(0)
    }
  })
  it('coalesces sparse unanswered cards, preserves all prior answers and keeps no-data cards honest',async()=>{
    const db=data(Array.from({length:1004},(_,i)=>person(i,false)))
    const old=db.contacts[2]
    db.reviews={[keyFor(old)]:{codexRevision:'existing'}}
    const run=db.analysis!
    run.items[2].state='codex'
    for(const i of [1,2,3,4,500,700,1001]) db.contacts[i].bio='Дизайнер в Сбере'
    run.items[1].state='review'
    run.items[3].state='changed'
    run.profiles!.unavailable.push(db.contacts[4].id)
    db.deleted[keyFor(db.contacts[700])]='earlier'
    const {worker,read}=fixture(startCatchUp(db))
    worker.readDirectory=async()=>{throw Error('offline')}
    await runCatchUp(worker)
    expect(worker.request).toHaveBeenCalledOnce()
    expect(worker.request).toHaveBeenCalledWith(expect.objectContaining({codes:expect.any(Array)}),'low','previous')
    expect(read().contacts[2]).toBe(old)
    expect(read().reviews?.[keyFor(old)]?.codexRevision).toBe('existing')
    expect(read().catchUp).toMatchObject({stage:'done',pendingCards:3,initialAnswers:1,directory:'skipped'})
    expect(read().analysis?.items.filter(t=>t.state==='codex')).toHaveLength(4)
    expect(read().analysis?.items[0].state).toBe('empty')
    expect(read().reviews?.[keyFor(db.contacts[0])]).toBeUndefined()
  })
  it('uses the visual result to suggest a badge, never to prove employment',async()=>{
    const {worker,read}=fixture(startCatchUp(data([person(1)])))
    worker.recognize=async()=>({checked:1,matches:[{n:1,company:'Сбер',basis:'icon'}]})
    worker.request=vi.fn(async()=>({rows:[[1,1,1,0,[1],[]] as Row]}))
    await runCatchUp(worker)
    const c=read().contacts[0]
    expect(companyBadge(analyzeContact(c))).toBe('Сбер')
    expect(c.company).toBe('')
    expect(c.proof?.company).toBeUndefined()
    expect(read().analysis?.items[0].state).toBe('codex')
    expect(summarizeRun(read())?.statusOnly).toBe(0)
    expect(read().catchUp).toMatchObject({stage:'done',pendingCards:1,hits:1})
  })
})
