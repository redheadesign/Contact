import { describe, expect, it, vi } from 'vitest'
import { empty, keyFor, type Contact, type Data } from './model'
import { collectProfiles, enrich, prepareProfiles, startProfiles, type ProfileReply } from './profileQueue'
import { processRun, remaining } from './batches'
import { moveCard } from './review'
import { portable } from './transfer'

const card = (i:number):Contact => ({
  ...empty(), tgId:String(i), name:'Демо', source:'Telegram Web', exportable:false, channelSource:'Не проверен',
})
const prefs = {model:'model-a', instruction:'Различай должности',effort:'high' as const}
const fresh = (n:number):Data => ({contacts:Array.from({length:n}, (_,i)=>card(i+1)),deleted:{}})
const profile = (id:string):ProfileReply => ({
  status:'ok', id, bio:'Product Designer в Т-Банке', channelState:'none',
})
function fixture(data:Data) {
  let db = startProfiles(data,prefs)
  let saves = 0
  return {
    read:()=>db,
    update:(next:Data)=>{db=next},
    commit:async (apply:(current:Data)=>Data)=>{db=apply(db); saves++},
    saves:()=>saves,
    connect:vi.fn(async()=>{}),
    signal:new AbortController().signal,
    progress:vi.fn(),
    request:vi.fn(async (_:string,item:{tgId:string})=>profile(item.tgId)),
  }
}

describe('Telegram profiles to Codex',()=>{
  it('retains cached previews only for the same channel and exact post',()=>{
    const photo = 'data:image/jpeg;base64,/9j/AAAA'
    const date = '2024-01-01T00:00:00.000Z'
    const result = {status:'ok' as const,id:'1',bio:'',linked:true,channelId:'-45',
      channelTitle:'Example',channelState:'available' as const}
    const p = {text:'Caption',date,authored:true,target:'post:45:7',thumbnail:photo}
    const c=enrich(card(1),{...result,channelAvatar:photo,statusLabel:'Сбер',statusIcon:photo,channelPosts:[p]})
    expect(c).toMatchObject({statusBrand:'Сбер',statusIcon:photo,channelAvatar:photo})
    const same = enrich(c,{...result,channelPosts:[{...p,thumbnail:undefined}]})
    expect(same.channelPosts?.[0].thumbnail).toBe(photo)
    const missingCaption=enrich(c,{...result,channelPosts:[{...p,text:'',authored:false}]})
    expect(missingCaption.channelPosts?.[0]).toMatchObject({text:'Caption',authored:false})
    const replaced = enrich(c,{...result,channelId:'-99'})
    expect(replaced.channelAvatar).toBeUndefined()
    expect(replaced.channelPosts).toBeUndefined()
    expect(replaced.statusBrand).toBeUndefined()
    expect(replaced.statusIcon).toBeUndefined()
    expect(JSON.stringify(portable(c))).not.toContain('base64')
  })
  it('limits missing-header recovery to one focused source scan and one retry scan',async()=>{
    const state=fixture(fresh(42))
    const reads=new Map<string,number>(), visits:string[]=[]
    await collectProfiles({...state,
      prepare:async(_,progress,focus)=>{
        visits.push(focus ?? 'initial')
        if(focus) {
          expect(state.read().profileRun?.sourceRepairs?.[focus]).toBe(true)
          progress([1,1])
        }
      },
      request:async(_,item)=>{
        reads.set(item.id,(reads.get(item.id) ?? 0)+1)
        if (item.retry) return profile(item.tgId)
        return {status:'deferred'}
      }})
    expect(visits).toEqual(['initial','next','retries'])
    expect(reads.size).toBe(42)
    expect([...reads.values()].every(n=>n===2)).toBe(true)
    expect(state.read().profileRun?.items.every(r=>r.state==='ready')).toBe(true)
  })

  it('commits the source recovery limit before a pause and never retries a Telegram limit',async()=>{
    const state=fixture(fresh(45))
    const visits:string[]=[]
    const options={...state,prepare:async(_:string,_progress:unknown,focus?:string)=>{
      visits.push(focus ?? 'initial')
      if(focus==='next') throw Error('Telegram ограничил запросы.')
    },request:async(_:string,item:{retry?:boolean,tgId:string})=> item.retry ?
      profile(item.tgId) : {status:'deferred' as const}}
    await expect(collectProfiles(options)).rejects.toThrow('ограничил')
    const snapshot=JSON.parse(JSON.stringify(state.read())) as Data
    expect(snapshot.profileRun?.sourceRepairs).toEqual({next:true})
    expect(snapshot.profileRun?.items.filter(t=>t.retry)).toHaveLength(10)
    expect(visits).toEqual(['initial','next'])
    state.update(snapshot)
    await collectProfiles(options)
    expect(visits).toEqual(['initial','next','initial','retries'])
    expect(state.read().profileRun?.items.every(i=>i.state==='ready')).toBe(true)
  })

  it('does not open another list after a manual pause, ordinary private profiles or a short miss',async()=>{
    const state=fixture(fresh(48))
    const prepare=vi.fn(async()=>{})
    await collectProfiles({...state,prepare,request:async(_,item)=>
      Number(item.tgId)>9 ? {status:'unavailable'} : item.retry ? profile(item.tgId) : {status:'deferred'}})
    expect(prepare).toHaveBeenCalledTimes(1)
    const again=fixture(fresh(45))
    const cancel=new AbortController()
    await collectProfiles({...again,signal:cancel.signal,prepare,request:async(_,item)=>{
      if(item.tgId==='10') cancel.abort()
      return {status:'deferred'}
    }})
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(again.read().profileRun?.sourceRepairs).toBeUndefined()
  })

  const feed = { status:'ok', id:'42', bio:'', channel:'@news', linked:true, channelTitle:'News',
    channelId:'-123', channelState:'available' } as const
  const published = (n:number) => ({text:'Text '+n, date:new Date(1_700_000_000_000+n*1000).toISOString(),
    target:'post:123:'+n, authored:true})
  const before = () => enrich(card(42),{...feed,channelBio:'Work',channelPosts:[3,2,1].map(published)})
  it('retains three local previews through an incomplete refresh of the same linked channel',()=>{
    for(const channelPosts of [undefined,[]]) {
      const update = enrich(before(),{...feed,channelBio:'',channelPosts})
      expect(update.channelBio).toBe('Work')
      expect(update.channelPosts?.map(p=>p.text)).toEqual(['Text 3','Text 2','Text 1'])
      expect(update.channelPosts?.some(p=>p.authored)).toBe(false)
    }
    const update = enrich(before(),{...feed,channelPosts:[{...published(3),text:'Edited'},published(4)]})
    expect(update.channelPosts?.map(p=>p.text)).toEqual(['Text 4','Edited','Text 2'])
    expect(update.channelPosts?.map(p=>p.authored)).toEqual([true,true,false])
  })
  it('never transfers cached posts to a different or unverified peer sharing a name',()=>{
    for(const other of [{channelId:'-124'}, {channelId:undefined}, {linked:false}]){
      const update = enrich(before(),{...feed,...other,channelPosts:[]})
      expect(update.channelPosts).toEqual([])
      expect(update.channelBio).toBeUndefined()
    }
    const update = enrich(before(),{...feed,channelId:'-456',channelPosts:[published(3)]})
    expect(update.channelPosts).toEqual([])
    expect(enrich({...before(),manual:['channel']},{...feed,channelId:'-456'}).channelPosts).toEqual(before().channelPosts)
  })
  it('does not duplicate posts without a link, revive forwards or use stale authored text',()=>{
    const first = before()
    first.channelPosts![2].forwarded=true
    const next = enrich(first,{...feed,channelPosts:[{...published(2),target:undefined}]})
    expect(next.channelPosts?.map(p=>[p.text,p.authored])).toEqual([['Text 3',false],['Text 2',true]])
  })
  it('retries confirmed old matches early without disturbing locked batches',async()=>{
    const state=fixture(fresh(9))
    const run=state.read().profileRun!
    run.items[7].retry=true
    run.items[8].retry=true
    await collectProfiles({...state,prepare:async()=>({restored:[8,8,2,70]})})
    expect(state.request.mock.calls.map(([,item])=>item.tgId)).toEqual(['9','1','2','3','4','5','6','7','8'])
    expect(state.read().profileRun?.items.map(i=>i.tgId)).toEqual(['1','2','3','4','5','6','7','8','9'])
  })
  it('restores source context once before reading, saves public links and respects manual corrections',async()=>{
    const initial=fresh(8)
    Object.assign(initial.contacts[0],{telegram:'@hand_edited',manual:['telegram']})
    const state=fixture(initial)
    const prepare=vi.fn(async(id:string,progress:(value:[number,number])=>void)=>{
      expect(id).toBe(state.read().profileRun?.id)
      expect(state.request).not.toHaveBeenCalled()
      progress([1,2])
    })
    await collectProfiles({...state,prepare,request:async(id,item)=>{
      const result=await state.request(id,item)
      return result.status==='ok' ? {...result,username:item.tgId==='3'?'tg://bad':'@profile_'+item.tgId} : result
    }})
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(state.progress).toHaveBeenCalledWith(expect.objectContaining({phase:'sources',group:[1,2]}))
    expect(state.read().contacts.slice(0,3).map(c=>c.telegram)).toEqual(['@hand_edited','@profile_2',''])
    expect(state.read().profileRun?.items.every(i=>i.state==='ready')).toBe(true)
  })

  it('can pause or lose the network during preparation without completing a single row',async()=>{
    const state=fixture(fresh(10))
    const cancel=new AbortController()
    await collectProfiles({...state,signal:cancel.signal,prepare:async()=>cancel.abort()})
    expect(state.request).not.toHaveBeenCalled()
    await expect(collectProfiles({...state,prepare:async()=>{throw Error('offline')}})).rejects.toThrow('offline')
    expect(state.read().profileRun?.items.every(i=>i.state==='queued')).toBe(true)
    expect(state.saves()).toBe(0)
  })

  it('checks the full active set even with old reviews, then packs results automatically', async()=>{
    const initial = fresh(3157)
    initial.reviews={'tg:1':{analyzedAt:'before',codexRevision:'old'}}
    const state = fixture(initial)
    await collectProfiles(state)
    expect(state.request).toHaveBeenCalledTimes(3157)
    expect(state.saves()).toBe(158)
    expect(state.read().reviews?.['tg:1']?.analyzedAt).toBeUndefined()
    const next = await prepareProfiles(state.read())
    expect(next.profileRun).toBeUndefined()
    expect(next.analysis?.profiles?.loaded).toBe(3157)
    expect(remaining(next.analysis)).toBe(3157)
    state.update(next)
    const sizes:number[]=[]
    await processRun({...state, request:async(batch,effort,model)=>{
      expect([effort,model,batch.instruction]).toEqual(['high','model-a',prefs.instruction])
      sizes.push(batch.people.length)
      return {rows:batch.people.map(p=>[p.id,1,1,1,[1],[1]])}
    }})
    expect(sizes).toEqual([500,500,500,500,500,500,157])
    expect(remaining(state.read().analysis)).toBe(0)
    expect(Object.values(state.read().reviews!).every(r=>!!r.codexRevision)).toBe(true)
  },30000)

  it('checkpoints on pause, discards late results, and resumes only pending IDs after restart',async()=>{
    const control = new AbortController()
    const s = fixture(fresh(23))
    await collectProfiles({...s,signal:control.signal,request:async(_,item)=>{
      if (item.tgId==='22') control.abort()
      return profile(item.tgId)
    }})
    expect(s.read().profileRun?.items.filter(i=>i.state==='queued')).toHaveLength(2)
    expect(s.saves()).toBe(2)
    await expect(prepareProfiles(s.read())).rejects.toThrow()
    s.update(JSON.parse(JSON.stringify(s.read())))
    await collectProfiles(s)
    expect(s.request.mock.calls.map(([,i])=>i.tgId)).toEqual(['22','23'])
    expect(s.saves()).toBe(3)
  })

  it('resumes a disk checkpoint after sudden termination, without waiting for a full slow block',async()=>{
    const state = fixture(fresh(45))
    let ms = 0
    // At 12 completed reads the process disappears, before the next flush.
    // Keep only the last committed snapshot, as the real store would.
    let disk = ''
    await collectProfiles({...state, now:()=>ms, request:async(_,item)=>{
      if (item.tgId === '13') disk = JSON.stringify(state.read())
      ms += 2000
      return profile(item.tgId)
    }})
    state.update(JSON.parse(disk))
    expect(state.read().profileRun?.items.filter(i=>i.state==='ready')).toHaveLength(10)
    expect(state.read().analysis).toBeUndefined()
    ms += 3600000
    const reads:string[] = []
    const estimates:number[] = []
    await collectProfiles({...state,now:()=>ms,
      connect:async()=>{ms+=600000},
      request:async(_,item)=>{reads.push(item.tgId); ms+=1000; return profile(item.tgId)},
      progress:p=>{if(p.etaMinutes) estimates.push(p.etaMinutes)},
    })
    expect(reads).toEqual(Array.from({length:35},(_,i)=>String(i+11)))
    expect(estimates).toHaveLength(24)
    expect(new Set(estimates)).toEqual(new Set([1]))
    expect(remaining((await prepareProfiles(state.read())).analysis)).toBe(45)
  })

  it('preserves changes, refuses wrong peers and never requests archived/deleted/new IDs',async()=>{
    const data = fresh(6)
    data.reviews={'tg:1':{archived:'personal'}}
    data.deleted['tg:2']='deleted'
    const s = fixture(data)
    await collectProfiles({...s,request:async(_,item)=>{
      expect(['3','6']).toContain(item.tgId)
      if (item.tgId==='3') {
        const d=moveCard(s.read(),data.contacts[3],'manual')
        const edited={...d.contacts[2],bio:'Исправлено',updatedAt:'edited'}
        s.update({...d,contacts:[d.contacts[0],d.contacts[1],edited,d.contacts[3],d.contacts[5],card(7)]})
      }
      return profile(item.tgId)
    }})
    const after=await prepareProfiles(s.read())
    expect(after.contacts[2].bio).toBe('Исправлено')
    expect(after.analysis?.items.map(i=>i.state)).toEqual(['changed','waiting'])
    const bad=fixture(fresh(1))
    await expect(collectProfiles({...bad,request:async()=>profile('1000')})).rejects.toThrow('другой профиль')
    expect(bad.read().contacts[0].bio).toBe('')
    expect(bad.read().profileRun?.items[0].state).toBe('queued')
  })

  it.each(['limited','login','unsupported','cancelled'] as const)('pauses on %s and keeps the failed ID queued',async status=>{
    const s=fixture(fresh(3))
    await expect(collectProfiles({...s,request:async(_,i)=>i.tgId==='1' ? profile(i.tgId):{status}})).rejects.toThrow()
    expect(s.read().profileRun?.items.map(i=>i.state)).toEqual(['ready','queued','queued'])
    expect(s.read().analysis).toBeUndefined()
  })

  it('keeps unavailable profiles unverified and manual fields unchanged, keeps unknown authors local',async()=>{
    const data=fresh(4)
    const c=data.contacts[0]
    c.manual=['company','bio']
    c.company='Исправлено'
    c.bio='Analyst в Ozon'
    c.intro='Я дизайнер в Яндексе'
    data.contacts[1].bio='Дизайнер в Ozon'
    const s=fixture(data)
    await collectProfiles({...s,request:async(_,i)=> i.tgId==='2' ? {status:'unavailable'} :
      i.tgId==='3' ? {status:'ok',id:'3',channelState:'unknown',bio:''}:
      i.tgId==='4' ? {status:'ok',id:'4',channelState:'none',bio:''}:
      {status:'ok',id:i.tgId,bio:'Новый текст',channelState:'available',channel:'@prod_demo',channelTitle:'Канал',
        channelPosts:[{text:'Работаю в Альфа-Банке',authored:false,date:new Date().toISOString()}]}})
    const next=await prepareProfiles(s.read())
    const first=next.contacts[0]
    expect([first.company,first.bio,first.channel]).toEqual(['Исправлено','Analyst в Ozon','@prod_demo'])
    expect(first.channelPosts).toHaveLength(1)
    expect(portable(first)).not.toHaveProperty('channelPosts')
    expect(next.analysis?.profiles).toEqual({loaded:3,channels:1,posts:1,unavailable:[data.contacts[1].id],changed:[]})
    expect(next.reviews?.[keyFor(next.contacts[2])]?.archived).toBeUndefined()
    expect(next.reviews?.[keyFor(next.contacts[3])]?.archived).toBe('empty')
    s.update(next)
    const request = vi.fn(async()=>({rows:[[1,0,0,0,[],[]] as [number,number,number,number,number[],number[]]]}))
    await processRun({...s,request})
    expect(request).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(request.mock.calls)).not.toMatch(/Альфа|prod_demo|Демо|Дизайнер|intro|Яндекс/)
    expect(s.read().contacts[0].intro).toBe(c.intro)
  })
})
