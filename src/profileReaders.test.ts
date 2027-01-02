import {afterEach, describe,expect,it,vi} from 'vitest'
import {empty, type Data} from './model'
import {bestWidth, widths} from './profileReaders'
import {collectProfiles,startProfiles,type ProfileItem,type ProfileReply,type ProfileRunner} from './profileQueue'
import {runProfilePipeline} from './profilePipeline'

function rig(n:number,cap=16,delay:(item:ProfileItem)=>number=()=>0) {
  const contacts=Array.from({length:n},(_,i)=>({...empty(),name:'Demo',tgId:String(i+1)}))
  let db=startProfiles({contacts,deleted:{}},{effort:'auto',instruction:''})
  const lanes=new Set<number>()
  const controller=new AbortController()
  const sizes:number[]=[],seen:number[]=[]
  let peak=0
  let width=1
  const options:ProfileRunner={
    signal:controller.signal, read:()=>db,
    commit:async apply=>{db=apply(db)},
    progress:vi.fn(),connect:async()=>{},
    now:()=>Date.now(),
    resize:async(id,n)=>{
      expect(id).toBe(db.profileRun?.id)
      if(n)expect(lanes.size).toBe(0)
      width=Math.min(n,cap)
      sizes.push(width)
      return width
    },
    request:async(_,item,lane)=>{
      expect(lanes.has(lane)).toBe(false)
      expect(lane).toBeLessThan(width)
      lanes.add(lane)
      peak=Math.max(peak,lanes.size)
      seen.push(+item.tgId)
      await new Promise(resolve=>setTimeout(resolve,1000 + (Number(item.tgId)%7)*10 + delay(item)))
      lanes.delete(lane)
      return {id:item.tgId,status:'ok',channelState:'none',bio:'Profile '+item.tgId}
    },
  }
  return {options,controller,sizes,seen,peak:()=>peak,lanes}
}

afterEach(()=>vi.useRealTimers())
describe('bounded parallel Web K reads',()=>{
  it.each([[8,1],[23,1],[24,2],[48,4]])('uses at most %i jobs to select a small pool',async(n,limit)=>{
    vi.useFakeTimers()
    const {options,seen,peak,sizes}=rig(n)
    const run=collectProfiles(options)
    await vi.runAllTimersAsync()
    await run
    expect(peak()).toBe(limit)
    expect(seen).toHaveLength(n)
    expect(new Set(seen).size).toBe(n)
    if(limit===1)expect(sizes).toEqual([])
    else expect(sizes.at(-1)).toBe(0)
  })
  it('uses the smallest close-to-peak width, discounts fast misses and ignores saturated trials',()=>{
    const sample=(workers:number,ms:number,received=20)=>({workers,ms,received,attempts:20})
    const trials=[sample(1,20000),sample(2,10000),sample(4,5100),sample(6,4900),sample(8,1650,12)]
    expect(bestWidth(trials)).toBe(4)
    expect(bestWidth([])).toBe(1)
    expect(bestWidth([sample(1,1000,0),sample(2,300,0)])).toBe(1)
  })
  it('adapts while reading each of 3180 cards once, with late arrivals and checkpoints',async()=>{
    vi.useFakeTimers()
    const {options,seen,peak,sizes}=rig(3180)
    const start=Date.now()
    const run=collectProfiles(options)
    await vi.runAllTimersAsync()
    await run
    expect(sizes).toEqual([...widths.slice(1),0])
    expect(peak()).toBe(16)
    expect(new Set(seen).size).toBe(3180)
    expect(seen).toHaveLength(3180)
    const db=options.read()
    expect(db.contacts.every(c=>c.bio==='Profile '+c.tgId)).toBe(true)
    expect(db.profileRun?.throughput?.workers).toBe(16)
    expect(Date.now()-start).toBeLessThan(318000)
  },30000)
  it.each([1,2,3,4,5])('respects native capacity %i without creating duplicate requests',async cap=>{
    vi.useFakeTimers()
    const {options,peak,seen,sizes}=rig(240,cap)
    const run=collectProfiles(options)
    await vi.runAllTimersAsync()
    await run
    expect(peak()).toBe(cap)
    expect(options.read().profileRun?.throughput?.workers).toBe(cap)
    expect(sizes.at(-1)).toBe(0)
    expect(seen).toHaveLength(240)
  })
  it('uses the spare lanes while a slow channel straddles the 120-result boundary',async()=>{
    vi.useFakeTimers()
    // 40 ends the 4-reader trial and 160 ends the first monitoring block.
    const {options,seen}=rig(240,4,i=>['40','160'].includes(i.tgId)?8200:0)
    let completed=false, overlapped=false
    const run=collectProfiles({...options,request:async(...args)=>{
      if(args[1].tgId==='161') overlapped=!completed
      const profile=await options.request(...args)
      if(args[1].tgId==='160')completed=true
      return profile
    }})
    await vi.runAllTimersAsync()
    await run
    const throughput=options.read().profileRun?.throughput
    expect(throughput?.workers).toBe(4)
    expect(throughput?.trials.find(t=>t.workers===4)?.ms).toBeGreaterThan(12000)
    expect(overlapped).toBe(true)
    expect(new Set(seen).size).toBe(240)
  })
  it('recovers from a single early capacity refusal on the running queue',async()=>{
    vi.useFakeTimers()
    const {options,seen,peak,sizes}=rig(450,4)
    let first=true
    const work=collectProfiles({...options,capacity:async()=>({ceiling:0,grow:true,pressure:false}),
      resize:async(id,n)=>{
        if(first && n===2){
          first=false
          return options.resize!(id,1)
        }
        return options.resize!(id,n)
      }})
    await vi.runAllTimersAsync()
    await work
    expect(sizes.slice(0,3)).toEqual([1,2,4])
    expect(peak()).toBe(4)
    expect(seen).toHaveLength(450)
    expect(new Set(seen).size).toBe(450)
    expect(options.read().profileRun?.throughput?.workers).toBe(4)
  })
  it.each(['linked','-1234567','@sample'])('keeps %s channel reads on one Windows reader during a long run',async channel=>{
    vi.useFakeTimers()
    const {options,seen,peak,sizes}=rig(240,4)
    for (const item of options.read().profileRun!.items) item.channel=channel
    const work=collectProfiles({...options,capacity:async()=>({
      ceiling:0,grow:true,pressure:false,singleForChannels:true,
    })})
    await vi.runAllTimersAsync()
    await work
    expect(peak()).toBe(1)
    expect(sizes).toEqual([0])
    expect(new Set(seen).size).toBe(240)
  })
  it('allows a temporary trial, then drains to one reader without losing a queued profile',async()=>{
    vi.useFakeTimers()
    const {options,seen,sizes,peak}=rig(220,4)
    const work=collectProfiles({...options,capacity:async()=>({
      ceiling:seen.length>=30 && seen.length<110 ? 2 : 0,
      grow:true,pressure:false,singleForChannels:true,
    })})
    await vi.runAllTimersAsync()
    await work
    expect(peak()).toBe(2)
    expect(sizes).toEqual([2,1,0])
    expect(seen).toHaveLength(220)
    expect(new Set(seen).size).toBe(220)
  })
  it('still calibrates the pool for a queue without channel access',async()=>{
    vi.useFakeTimers()
    const {options,seen,peak}=rig(120,4)
    for (const item of options.read().profileRun!.items) delete item.channel
    const work=collectProfiles({...options,capacity:async()=>({
      ceiling:0,grow:true,pressure:false,singleForChannels:true,
    })})
    await vi.runAllTimersAsync()
    await work
    expect(peak()).toBe(4)
    expect(new Set(seen).size).toBe(120)
  })
  it('applies a live ceiling, drains before shrinking, and tests growth when cleared',async()=>{
    vi.useFakeTimers()
    const {options,seen,sizes}=rig(420,4)
    const work=collectProfiles({...options,capacity:async()=>({
      ceiling:seen.length>=80 && seen.length<120 ? 1 : 0,
      pressure:false,grow:true,
    })})
    await vi.runAllTimersAsync()
    await work
    expect(sizes.join(',')).toContain('4,1,2,4')
    expect(sizes.at(-1)).toBe(0)
    expect(new Set(seen).size).toBe(420)
    expect(seen).toHaveLength(420)
    const trials=options.read().profileRun!.throughput!.trials
    expect(new Set(trials.map(t=>t.workers)).size).toBe(trials.length)
  })
  it('does not open new Web K views under memory pressure then probes only pending cards',async()=>{
    vi.useFakeTimers()
    const {options,seen,peak}=rig(360,4)
    const work=collectProfiles({...options,capacity:async()=>({
      ceiling:16,pressure:seen.length<60,grow:true,
    }),resize:async(id,n)=>{
      if(n>1) expect(seen.length).toBeGreaterThanOrEqual(60)
      return options.resize!(id,n)
    }})
    await vi.runAllTimersAsync()
    await work
    expect(peak()).toBe(4)
    expect(new Set(seen).size).toBe(360)
    expect(seen).toHaveLength(360)
  })
  it('stops without waking a new reader if paused during a capacity probe',async()=>{
    vi.useFakeTimers()
    const {options,seen,controller,lanes,sizes}=rig(350)
    const work=collectProfiles({...options,capacity:async()=>{
      if(seen.length>=52) controller.abort()
      return {ceiling:1,grow:true,pressure:false}
    }})
    await vi.runAllTimersAsync()
    await work
    expect(seen.length).toBeLessThan(62)
    expect(lanes.size).toBe(0)
    expect(sizes).toEqual([0])
    expect(options.read().profileRun!.items.some(i=>i.state==='queued')).toBe(true)
  })
  it('does not halve the pool because retries use a longer timeout',async()=>{
    vi.useFakeTimers()
    const {options,seen}=rig(680,4,i=>i.retry?8200:0)
    const run=collectProfiles({...options,request:async(...args)=>{
      const profile=await options.request(...args)
      if(+args[1].tgId%5!==0)return profile
      return {status:args[1].retry?'unavailable':'deferred'}
    }})
    await vi.runAllTimersAsync()
    await run
    const queue=options.read().profileRun
    expect(queue?.throughput?.workers).toBe(4)
    expect(queue?.items.filter(i=>i.state==='unavailable')).toHaveLength(136)
    expect(seen).toHaveLength(680+136)
  })
  it('drains once before reducing the pool on sustained first-pass slowdown',async()=>{
    vi.useFakeTimers()
    const {options,sizes,seen}=rig(260,4,i=>+i.tgId>50?2100:0)
    const run=collectProfiles(options)
    await vi.runAllTimersAsync()
    await run
    expect(sizes.slice(-2)).toEqual([2,0])
    expect(new Set(seen).size).toBe(260)
  })
  it('continues calibration after an empty first sample and never reopens those cards for the test',async()=>{
    vi.useFakeTimers()
    const {options,seen,peak}=rig(250,4)
    const run=collectProfiles({...options,request:async(...args)=>{
      const profile=await options.request(...args)
      return Number(args[1].tgId)<=10 ? {status:'unavailable'} : profile
    }})
    await vi.runAllTimersAsync()
    await run
    expect(peak()).toBe(4)
    expect(new Set(seen).size).toBe(250)
    expect(seen).toHaveLength(250)
    expect(options.read().profileRun?.throughput?.trials[0]).toMatchObject({attempts:20,received:10})
  })
  it('persists the partial block without waking a new model job on a Telegram limit',async()=>{
    const {options}=rig(18)
    const checkpoint=vi.fn()
    await expect(collectProfiles({...options,checkpoint,request:async(_,item)=>item.tgId==='14'
      ? {status:'limited'} : {status:'ok',id:item.tgId,bio:'Demo',channelState:'none'}
    })).rejects.toThrow('ограничил')
    expect(checkpoint).not.toHaveBeenCalled()
    expect(options.read().profileRun?.items.filter(i=>i.state==='ready')).toHaveLength(13)
  })
  it('cuts back at saturation and keeps processing the remainder',async()=>{
    vi.useFakeTimers()
    const {options,seen,sizes}=rig(480)
    const run=collectProfiles({...options,request:async(...args)=>{
      if(sizes.at(-1)===6)await new Promise(r=>setTimeout(r,1400))
      return options.request(...args)
    }})
    await vi.runAllTimersAsync()
    await run
    expect(sizes).toEqual([2,4,6,4,0])
    expect(seen).toHaveLength(480)
    expect(options.read().profileRun?.throughput?.workers).toBe(4)
  })
  it.each([false,true])('tests one width beyond a flat result only at stable quality (loss: %s)',async loss=>{
    vi.useFakeTimers()
    const {options,seen,sizes}=rig(320,8)
    const run=collectProfiles({...options,request:async(...args)=>{
      const trial=sizes.at(-1)===6
      // 6 readers with 50% longer requests match the 4-reader rate.
      // Alternatively, 6 quick readers losing a third of the profiles
      // show the same useful rate but should stop the ramp immediately.
      if(trial && !loss)await new Promise(r=>setTimeout(r,510))
      const profile=await options.request(...args)
      return trial && loss && +args[1].tgId%3===0 ? {status:'unavailable'} : profile
    }})
    await vi.runAllTimersAsync()
    await run
    expect(sizes.includes(8)).toBe(!loss)
    expect(options.read().profileRun?.throughput?.workers).toBe(loss?4:8)
    expect(new Set(seen).size).toBe(320)
    expect(seen).toHaveLength(320)
  })
  it.each(['limited','pause','wrong ID'] as const)('closes readers and leaves unfinished profiles queued on %s',async reason=>{
    vi.useFakeTimers()
    const {options,controller,seen,lanes,sizes}=rig(300)
    const run=collectProfiles({...options,request:async(id,item,lane)=>{
      if(item.tgId==='22'){
        if(reason==='limited')return {status:'limited'}
        if(reason==='pause')controller.abort()
        return {id:'123',status:'ok',channelState:'none',bio:'Wrong'}
      }
      return options.request(id,item,lane)
    }}).catch(e=>e)
    await vi.runAllTimersAsync()
    const error=await run
    if(reason==='pause')expect(error).toBeUndefined()
    else expect(String(error)).toContain(reason==='limited'?'ограничил':'другой профиль')
    expect(lanes.size).toBe(0)
    expect(sizes.at(-1)).toBe(0)
    expect(seen.length).toBeLessThan(25)
    const saved=options.read()
    expect(saved.profileRun?.items.find(i=>i.tgId==='22')?.state).toBe('queued')
    expect(saved.contacts.every(c=>!c.bio||c.bio==='Profile '+c.tgId)).toBe(true)
  })
  it('overlaps Codex with other lanes and commits only complete groups even with deferred identities',async()=>{
    const {options}=rig(1050)
    let clock=0, width=1, concurrent=false
    const reads=new Map<string,number>(),sizes:number[]=[]
    let resume:(()=>void)|undefined
    const request=async(_:string,i:ProfileItem,lane:number):Promise<ProfileReply>=>{
      reads.set(i.tgId,(reads.get(i.tgId)??0)+1)
      if(resume && lane>0)concurrent=true
      if(+i.tgId===700) {resume?.();resume=undefined}
      if(+i.tgId%15===0) await new Promise<void>(r=>setTimeout(r,lane%2))
      clock+=100/width
      if(+i.tgId%29===0 && !i.retry)return {status:'deferred'}
      return {status:'ok',id:i.tgId,bio:'Product Designer в Т-Банке',channelState:'none'}
    }
    await runProfilePipeline({...options,request,now:()=>clock,cancelCodex:()=>{},
      resize:async(id,n)=>width=await options.resize!(id,n),analyze:async b=>{
      sizes.push(b.people.length)
      if(sizes.length===1){
        expect(reads.size).toBeLessThan(600)
        await new Promise<void>(r=>{resume=r})
      }
      return {rows:b.people.map(p=>[p.id,1,1,1,[1],[1]])}
    }})
    expect(sizes).toEqual([500,500,50])
    expect(concurrent).toBe(true)
    expect(options.read().analysis?.items.filter(t=>t.state==='codex')).toHaveLength(1050)
    expect(options.read().analysis?.profiles?.diagnostics?.retries).toBe(36)
    expect([...reads].every(([id,n])=>n===(+id%29===0?2:1))).toBe(true)
  },20000)
})
