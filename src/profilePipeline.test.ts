import { describe, expect, it, vi } from 'vitest'
import type { Batch, Row } from './batchTypes'
import { empty, keyFor, type Data } from './model'
import { cachedStatusHints, refreshPreviews, startPreviews, startProfiles, type ProfileItem, type ProfileReply } from './profileQueue'
import * as marks from './statusMark'
import { analyzeContact, companyBadge } from './evidence'
import { channelDetails } from './telegramCards'
import { codexPauseMessage, runProfilePipeline } from './profilePipeline'
import { summarizeRun } from './summary'
import { remaining } from './batches'

const profile = (id:string):ProfileReply=>({status:'ok',id,bio:'Product Designer в Т-Банке',channelState:'none'})
const answers = (batch:Batch) => ({tokens:7,rows:batch.people.map(p=>[p.id,1,1,1,[1],[1]] as Row)})
const fixture = (n:number)=>{
  const contacts = Array.from({length:n},(_,i)=>({...empty(),tgId:String(i+1),name:'Test'}))
  let db = startProfiles({contacts,deleted:{}},{effort:'high',model:'test',instruction:'Test jobs'})
  let reading = false
  let writing = false
  const history:number[] = []
  const controller = new AbortController()
  return {
    read:()=>db, update:(data:Data)=>{db=data},
    commit:async(apply:(d:Data)=>Data)=>{
      if(reading||writing) throw new Error('conflicting vault access')
      writing=true
      try {
        const next=apply(db)
        await Promise.resolve()
        db=next
      } finally { writing=false }
    },
    controller,signal:controller.signal,connect:vi.fn(async()=>{}),
    progress:vi.fn(),cancelCodex:vi.fn(),history,
    request:async(_:string,item:ProfileItem)=>{
      if(writing||reading) throw new Error('concurrent profile readers')
      reading=true
      history.push(Number(item.tgId))
      await Promise.resolve()
      reading=false
      return profile(item.tgId)
    },
    analyze:vi.fn(async(b:Batch)=>answers(b)),
  }
}

describe('Telegram and Codex overlap',()=>{
  it('rechecks saved status frames locally with no extra Telegram grants, writes or provider calls',async()=>{
    const s=fixture(8)
    await runProfilePipeline(s)
    const data=s.read()
    const photo='data:image/jpeg;base64,/9j/AAAA'
    const cards=data.contacts.map((c,i)=>({...c,bio:'',proof:undefined,role:'',company:'',
      statusIcon:photo,statusDocId:String(i+1),statusPackTitle:'Icons'}))
    Object.assign(cards[0],{statusPackTitle:undefined})
    Object.assign(cards[2],{manual:['company'],company:'Ozon'})
    Object.assign(cards[3],{statusGift:true})
    Object.assign(cards[4],{statusBrand:'Сбер'})
    Object.assign(cards[7],{statusDocId:undefined})
    const before={...data,contacts:cards,reviews:{...data.reviews,[keyFor(cards[5])]:{archived:'personal' as const}},
      deleted:{[keyFor(cards[6])]:'2025-01-03T00:00:00Z'}}
    const initial=startPreviews(before,true)
    expect(initial.profileRun!.items.map(i=>i.tgId)).toEqual(['1'])
    s.update(initial)
    s.analyze.mockClear()
    const scan=vi.spyOn(marks,'statusLogo').mockResolvedValue('Т-Банк')
    try {
      const request=vi.fn(async ():Promise<ProfileReply>=>({status:'ok',id:'1',bio:'',channelState:'none',
        statusDocId:'1',statusIcon:photo,statusPackTitle:'New icons'}))
      await runProfilePipeline({...s,request})
      const result=s.read()
      expect(request).toHaveBeenCalledTimes(1)
      expect(s.analyze).not.toHaveBeenCalled()
      expect(scan).toHaveBeenCalledTimes(3)
      expect(result.contacts[1]).toEqual({...cards[1],statusBrand:'Т-Банк'})
      expect(companyBadge(analyzeContact(result.contacts[1]))).toBe('Т-Банк')
      expect(companyBadge(analyzeContact(result.contacts[2]))).toBe('Ozon')
      expect(result.contacts.slice(3)).toEqual(cards.slice(3))
      expect(result.analysis).toEqual(before.analysis)
      expect(result.reviews).toEqual(before.reviews)
      expect(result.profileRun).toBeUndefined()
    } finally { scan.mockRestore() }
  })

  it('drops cached status hints on edits, archival, pause or a different analysis',async()=>{
    const s=fixture(2)
    await runProfilePipeline(s)
    const data=s.read(), icon='data:image/jpeg;base64,/9j/AAAA'
    const contacts=data.contacts.map((c,i)=>({...c,statusIcon:icon,statusDocId:String(i+1)}))
    const base=startPreviews({...data,contacts},true)
    const scan=vi.spyOn(marks,'statusLogo').mockResolvedValue('Т-Банк')
    try {
      let live=true
      await cachedStatusHints(base,()=>live)
      expect(scan).not.toHaveBeenCalled()
      base.profileRun!.items.forEach(i=>i.state='ready')
      const apply=await cachedStatusHints(base,()=>live)
      expect(apply(base)[0].statusBrand).toBe('Т-Банк')
      const edited={...contacts[0],statusDocId:'99'}
      expect(apply({...base,contacts:[edited,contacts[1]]})[0]).toBe(edited)
      expect(apply({...base,reviews:{[keyFor(contacts[0])]:{archived:'personal'}}})[0]).toBe(contacts[0])
      expect(apply({...base,analysis:undefined})).toBe(contacts)
      live=false
      expect(apply(base)).toBe(contacts)
    } finally { scan.mockRestore() }
  })

  it('checks a newly loaded status before the next checkpoint',async()=>{
    const s=fixture(1)
    const scan=vi.spyOn(marks,'statusLogo').mockResolvedValue('Т-Банк')
    try {
      const request=async ():Promise<ProfileReply>=>({status:'ok',id:'1',bio:'',channelState:'none',
        statusDocId:'22',statusIcon:'data:image/jpeg;base64,/9j/AAAA'})
      await runProfilePipeline({...s,request})
      expect(s.read().contacts[0].statusBrand).toBe('Т-Банк')
      expect(s.read().contacts[0].company).toBe('')
      expect(s.analyze).not.toHaveBeenCalled()
    } finally { scan.mockRestore() }
  })
  it('backfills only missing emoji sets with no broadcast grants, no new model calls and no lost posts',async()=>{
    const s=fixture(6)
    await runProfilePipeline(s)
    const before=s.read(), c=before.contacts
    const photo='data:image/jpeg;base64,/9j/AAAA'
    for(const i of [0,1,2,3]) c[i].statusIcon=photo
    c[0]={...c[0],channel:'@demo_chan',channelState:'available',channelPeerId:'-52',channelSource:'Профиль',
      channelPosts:[{text:'Saved',date:'2023-01-03T00:00:00.000Z',authored:true,target:'post:52:5'}]}
    c[1].statusPackTitle='Already known'
    c[2].profileState='unavailable'
    c[4].statusDocId='9'
    before.reviews={...before.reviews,[keyFor(c[3])]:{archived:'personal'}}
    const next=startPreviews(before,true)
    expect(next.profileRun!.packsOnly).toBe(true)
    expect(next.profileRun!.items.map(i=>[i.tgId,i.channel])).toEqual([['1',undefined],['5',undefined]])
    s.update(next)
    s.analyze.mockClear()
    const doc='5926048179931251887'
    const reply={status:'ok' as const,id:'1',channelId:'-52',linked:true,channelState:'available' as const,
      bio:'Changed',statusIcon:photo,statusDocId:doc,statusPackTitle:'Т-Банк Design',
      channelPosts:[{text:'New',authored:true,target:'post:52:6',date:'2024-01-01T00:00:00.000Z'}]}
    await runProfilePipeline({...s,request:async(_,item)=>item.tgId==='1'?reply:profile(item.tgId)})
    expect(s.analyze).not.toHaveBeenCalled()
    expect(s.read()).toEqual({...before,contacts:[{...c[0],statusDocId:doc,statusPackTitle:'Т-Банк Design'},...c.slice(1)]})
    const current=s.read().contacts[0]
    // A known set with a delayed frame needs a retry. A gift which already
    // has an image and a document ID must be left alone.
    const retry=startPreviews({...s.read(),contacts:[
      {...current,statusIcon:undefined},
      {...c[4],statusIcon:photo,statusDocId:'9',statusPackTitle:undefined,statusGift:true},
      {...c[5],statusIcon:photo,statusDocId:'10',statusPackTitle:undefined},
    ]},true)
    expect(retry.profileRun!.items.map(i=>[i.tgId,i.channel])).toEqual([['1',undefined],['6',undefined]])
    expect(refreshPreviews({...current,statusIcon:undefined},{...reply,statusPackTitle:undefined},true)).toEqual(current)
    const incomplete={...reply,statusPackTitle:undefined,statusIcon:undefined}
    const gift=refreshPreviews(current,{...incomplete,statusGift:true},true)
    expect(gift).toMatchObject({statusGift:true,statusIcon:photo})
    expect(gift.statusPackTitle).toBeUndefined()
    expect(refreshPreviews(gift,incomplete,true)).toEqual(gift)
    expect(refreshPreviews(gift,reply,true)).toEqual(current)
    expect(refreshPreviews(gift,{...incomplete,statusDocId:'23'},true).statusGift).toBeUndefined()
    expect(refreshPreviews(current,incomplete,true)).toEqual(current)
    expect(refreshPreviews(current,{...incomplete,statusDocId:undefined},true)).toEqual(current)
    const changed=refreshPreviews(current,{...incomplete,statusDocId:'5926048179931251886'},true)
    expect(changed.statusPackTitle).toBeUndefined()
    expect(changed.statusIcon).toBeUndefined()
  })
  it('updates preview media with exact grants, preserving all prior decisions across interruptions',async()=>{
    const s=fixture(6)
    await runProfilePipeline(s)
    const c=s.read().contacts
    c[0] = {...c[0], channel:'@demo_chan',channelSource:'Профиль',channelState:'available',
      channelPeerId:'-52',channelPosts:[{text:'Saved',date:'2023-01-03T00:00:00.000Z',authored:true,target:'post:52:5'}]}
    c[1] = {...c[1],channel:'@manual',manual:['channel']}
    c[3] = {...c[3],profileState:'unavailable'}
    const before = s.read()
    before.reviews = {...before.reviews,[keyFor(c[5])]:{archived:'manual'}}
    const expected=JSON.parse(JSON.stringify(before))
    const snapshot=startPreviews(before)
    expect(snapshot.profileRun!.items.map(i=>i.channel)).toEqual(['-52',undefined,undefined,undefined])
    s.update(snapshot)
    s.analyze.mockClear()
    const photo='data:image/jpeg;base64,/9j/AAAA'
    const request=vi.fn(async (_id:string,item:ProfileItem):Promise<ProfileReply>=>{
      if(item.id===c[2].id) throw Error('interrupted')
      return {id:item.tgId,status:'ok',channelId:'-52',linked:true,channelState:'available',
        statusLabel:'Сбер',channelAvatar:photo,bio:'Changed in Telegram',
        channelPosts:[{text:'New',authored:true,thumbnail:photo,target:'post:52:6',date:'2024-01-01T00:00:00.000Z'}]}
    })
    await expect(runProfilePipeline({...s,request})).rejects.toThrow('interrupted')
    s.update(JSON.parse(JSON.stringify(s.read())))
    s.history.length=0
    await runProfilePipeline(s)
    expect(s.history).toEqual([3,5])
    expect(s.analyze).not.toHaveBeenCalled()
    expect(s.read().profileRun).toBeUndefined()
    const first=s.read().contacts[0]
    expect(first).toMatchObject({statusBrand:'Сбер',channelAvatar:photo})
    expect(channelDetails(first)).toMatchObject({post:{text:'New',authored:false},thumbnail:photo})
    expect(first.channelPosts).toEqual(expected.contacts[0].channelPosts)
    expect(first.bio).toBe(expected.contacts[0].bio)
    expect(first.updatedAt).toBe(expected.contacts[0].updatedAt)
    expect(first.proof).toEqual(expected.contacts[0].proof)
    expect(s.read().contacts[1].channelAvatar).toBeUndefined()
    expect(s.read().reviews).toEqual(expected.reviews)
    expect(s.read().analysis).toEqual(expected.analysis)
  })
  it('counts completed tail retries at the next 500, preserving their IDs across a pause',async()=>{
    const s=fixture(1108)
    const run=s.read().profileRun!
    const retries=run.items.slice(1000)
    retries.forEach(item=>{item.retry=true})
    const sentAt:number[]=[]
    const sent:string[][]=[]
    const analyze=async(b:Batch)=>{
      sentAt.push(s.history.length)
      const queue=s.read().profileRun!
      const end=queue.prepared!
      sent.push(queue.items.slice(end-b.people.length,end).map(item=>item.id))
      return answers(b)
    }
    let done!:()=>void
    const savedFirst=new Promise<void>(resolve=>{done=resolve})
    await expect(runProfilePipeline({...s,analyze,resize:async()=>1,
      prepare:async()=>({restored:Array.from({length:106},(_,i)=>1000+i)}),
      commit:async apply=>{
        await s.commit(apply)
        if (s.read().analysis?.items.length===500 && !remaining(s.read().analysis)) done()
      },
      request:async(_,item)=>{
        if (s.history.length===790) {
          await savedFirst
          return {status:'offline' as const}
        }
        s.history.push(Number(item.tgId))
        return profile(item.tgId)
      },
    })).rejects.toThrow('Нет подключения к Telegram')
    const saved=JSON.parse(JSON.stringify(s.read())) as Data
    expect(saved.profileRun?.prepared).toBe(500)
    expect(saved.profileRun?.items.filter(t=>t.state==='queued' && t.retry)).toHaveLength(2)
    s.update(saved)
    await runProfilePipeline({...s,analyze})
    expect(sentAt).toEqual([500,1000,1108])
    expect(sent[0].slice(-106)).toEqual(retries.slice(0,106).map(t=>t.id))
    expect(sent[2].slice(-2)).toEqual(retries.slice(-2).map(t=>t.id))
    expect(new Set(sent.flat()).size).toBe(run.items.length)
    expect(new Set(s.history).size).toBe(run.items.length)
    expect(s.read().analysis?.items.every(t=>t.state==='codex')).toBe(true)
  },30000)

  it('resumes an older scattered snapshot with a full group before opening Telegram',async()=>{
    const s=fixture(503)
    const run=s.read().profileRun!
    for(const [index,item] of run.items.entries()) {
      if([18,30,450].includes(index)) continue
      item.state='ready'
      s.read().contacts[index].bio='Product Designer в Т-Банке'
      if(index>=500) item.retry=true
    }
    const sentAt:number[]=[]
    await runProfilePipeline({...s,analyze:async b=>{
      sentAt.push(s.history.length)
      return answers(b)
    }})
    expect(sentAt).toEqual([0,3])
    expect(s.history).toEqual([19,31,451])
    expect(s.read().analysis?.profiles?.loaded).toBe(503)
    expect(new Set(s.read().analysis?.items.map(i=>i.id)).size).toBe(503)
  },20000)

  it('resumes only a short unresolved tail, then releases the next group without re-reading profiles',async()=>{
    const s=fixture(507)
    const calls:number[]=[]
    await expect(runProfilePipeline({...s, request:async(run,item)=>{
      const card=await s.request(run,item)
      return Number(item.tgId)<=375 ? {status:'ok',id:item.tgId,bio:'',channelState:'none'} : card
    }, analyze:async b=>{
      calls.push(b.people.length)
      if(calls.length>1) throw Error('лимит')
      const out=answers(b)
      out.rows.splice(-4)
      return out
    }})).rejects.toThrow('лимит')
    expect(remaining(s.read().analysis)).toBe(4)
    expect(s.read().profileRun?.prepared).toBe(500)
    const saved=JSON.parse(JSON.stringify(s.read()))
    s.update(saved)
    await runProfilePipeline({...s,analyze:async b=>{
      calls.push(b.people.length)
      return b.people.length===4 ? {rows:[]} : answers(b)
    }})
    expect(calls).toEqual([125,4,4,4,4,7])
    expect(s.history).toHaveLength(507)
    expect(s.read().profileRun).toBeUndefined()
    expect(s.read().contacts.slice(0,496)).toEqual(saved.contacts.slice(0,496))
    expect(summarizeRun(s.read())?.counts).toMatchObject({codex:128,empty:375,review:4})
  },20000)

  it('continues past a rejected row without counting it as analyzed or resending its siblings',async()=>{
    const s=fixture(507)
    const calls:number[]=[]
    await runProfilePipeline({...s,analyze:async b=>{
      calls.push(b.people.length)
      const out=answers(b)
      if (calls.length<=3) out.rows.pop()
      return out
    }})
    const data=s.read()
    expect(calls).toEqual([500,1,1,7])
    expect(data.profileRun).toBeUndefined()
    expect(remaining(data.analysis)).toBe(0)
    expect(data.analysis?.items[499].state).toBe('review')
    const card=data.contacts[499]
    expect(data.reviews?.[keyFor(card)]?.analyzedAt).toBeUndefined()
    expect(data.reviews?.[keyFor(card)]?.codexRevision).toBeUndefined()
    expect(data.reviews?.[keyFor(card)]?.archived).toBeUndefined()
    expect(summarizeRun(data)?.groups.review.map(c=>c.id)).toContain(card.id)
    expect(summarizeRun(data)?.counts.codex).toBe(506)
    expect(s.history).toHaveLength(507)
  },20000)

  it('explains a provider interruption without showing raw CLI or profile text',()=>{
    for (const [source,reason] of [
      ['Достигнут лимит Codex. Повторите позже.', 'лимит'],
      ['Войдите в Codex через ChatGPT.', 'вход'],
      ['Codex не ответил вовремя. Повторите запрос.', 'вовремя'],
      ['Часть ответов не прошла проверку.', 'проверку'],
      ['untrusted output', 'недоступен'],
    ]) {
      const message=codexPauseMessage(new Error(source+' PRIVATE'))
      expect(message).toContain(reason)
      expect(message).toContain('Сбор профилей продолжается')
      expect(message).not.toContain('PRIVATE')
    }
  })
  it('starts on 500, keeps reading during inference and sends the tail once',async()=>{
    const s=fixture(3180)
    const calls:number[]=[]
    let resume!:()=>void
    let first=0, inflight=0, concurrent=false
    await runProfilePipeline({...s,
      request:async(id,item)=>{
        if (inflight) concurrent=true
        if (item.tgId==='900') resume?.()
        return s.request(id,item)
      },
      analyze:async(b,effort,model)=>{
        expect(inflight++).toBe(0)
        expect([model,effort,b.instruction]).toEqual(['test','high','Test jobs'])
        if (!calls.length) {
          first=s.history.length
          if (first < 900) await new Promise<void>(resolve=>{resume=resolve})
        }
        calls.push(b.people.length)
        inflight--
        return answers(b)
      }})
    expect(first).toBe(500)
    expect(concurrent).toBe(true)
    expect(calls).toEqual([500,500,500,500,500,500,180])
    const data=s.read()
    expect(data.profileRun).toBeUndefined()
    expect(data.analysis?.profiles?.loaded).toBe(3180)
    expect(data.analysis?.calls).toBe(7)
    expect(data.analysis?.tokens).toBe(49)
    expect(data.analysis?.items.filter(i=>i.state==='codex')).toHaveLength(3180)
    expect(new Set(data.analysis?.items.map(i=>i.id)).size).toBe(3180)
    expect(data.contacts.every(c=>data.reviews?.[keyFor(c)]?.codexRevision)).toBe(true)
  },30000)

  it('rechecks the session instead of aborting on 5 unavailable profiles',async()=>{
    const s=fixture(61)
    await runProfilePipeline({...s,request:async(_,item)=>Number(item.tgId)<=21 ?
      {status:'unavailable',issue:'peer'} : profile(item.tgId)})
    expect(s.connect).toHaveBeenCalledTimes(5)
    expect(s.read().analysis?.profiles?.unavailable).toHaveLength(21)
    expect(s.read().analysis?.profiles?.diagnostics).toMatchObject({probes:4,retries:0,peer:21})
    expect(s.analyze.mock.calls[0][0].people).toHaveLength(40)
    expect(s.read().contacts.slice(0,21).some(c=>s.read().reviews?.[keyFor(c)]?.analyzedAt)).toBe(false)
  })

  it('backs off slow peers once, including interrupted queues from 0.12.1',async()=>{
    const s=fixture(6)
    const run=s.read().profileRun!
    delete run.prepared
    run.items[0].state='ready'
    run.items[1].state='unavailable'
    const reads:string[]=[]
    await runProfilePipeline({...s,request:async(_,i)=>{
      reads.push(i.tgId+(i.retry?'r':''))
      if (i.tgId==='3'||i.tgId==='4'&&!i.retry) return {status:'deferred'}
      return profile(i.tgId)
    }})
    expect(reads).toEqual(['3','4','5','6','2r','3r','4r'])
    expect(s.read().analysis?.profiles?.unavailable).toEqual([s.read().contacts[2].id])
    expect(s.read().analysis?.profiles?.diagnostics).toMatchObject({retries:3,peer:1})
    expect(s.read().analysis?.items).toHaveLength(6)
  })

  it('retains accepted rows across a Codex error and restarts the pending group without another Telegram read',async()=>{
    const s=fixture(1007)
    let n=0
    await expect(runProfilePipeline({...s,analyze:async b=>{
      if (++n===2) throw new Error('Codex offline')
      return answers(b)
    }})).rejects.toThrow('Codex offline')
    expect(s.history).toHaveLength(1007)
    expect(remaining(s.read().analysis)).toBe(500)
    s.update(JSON.parse(JSON.stringify(s.read())))
    await runProfilePipeline(s)
    expect(s.history).toHaveLength(1007)
    expect(s.analyze.mock.calls.map(([b])=>b.people.length)).toEqual([500,7])
    expect(s.read().analysis?.items.filter(i=>i.state==='codex')).toHaveLength(1007)
  },20000)

  it('pauses both workers, rejects a late answer, and retries only unfinished work',async()=>{
    const s=fixture(550)
    let release!:()=>void
    await runProfilePipeline({...s,request:async(id,item)=>{
      if (item.tgId==='530') s.controller.abort()
      return s.request(id,item)
    },cancelCodex:()=>{s.cancelCodex(); release?.()},analyze:async b=>{
      await new Promise<void>(resolve=>{release=resolve})
      return answers(b)
    }})
    expect(s.cancelCodex).toHaveBeenCalledTimes(1)
    expect(s.read().profileRun?.items.filter(i=>i.state==='ready')).toHaveLength(529)
    expect(remaining(s.read().analysis)).toBe(500)
    expect(s.read().analysis?.stopped).not.toBe(true)
    s.update(structuredClone(s.read()))
    s.history.length=0
    await runProfilePipeline({...s,signal:new AbortController().signal})
    expect(s.history[0]).toBe(530)
    expect(s.analyze.mock.calls.map(([b])=>b.people.length)).toEqual([500,50])
  },20000)

  it.each(['offline','dialog','limited','login','unsupported'] as const)('does not skip or send a blocked profile on %s',async status=>{
    const s=fixture(30)
    await expect(runProfilePipeline({...s,request:async(_,i)=>i.tgId==='5'?{status}:profile(i.tgId)})).rejects.toThrow()
    expect(s.read().profileRun?.items[4].state).toBe('queued')
    expect(s.analyze).not.toHaveBeenCalled()
  })
})
