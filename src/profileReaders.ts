import type { Contact } from './model'
import type { ProfileItem, ProfileReply } from './profileQueue'

export const widths = [1,2,4,6,8,10,12,16] as const
export const parallelThreshold = 24
export type Trial = {workers:number; received:number; attempts:number; ms:number}
export type Throughput = {workers:number; trials:Trial[]}
export type Resize = (runId:string, workers:number)=>Promise<number>
export type ReaderCapacity = {ceiling:number; grow:boolean; pressure:boolean; singleForChannels?:boolean}
export type CheckCapacity = ()=>Promise<ReaderCapacity>
type Read = {card?:Contact; reply?:ProfileReply}
type Result = {lane:number; item:ProfileItem; value:Read} | {lane:number; error:unknown}

const rate = (t:Trial)=>t.received / Math.max(t.ms,1)
const reliable = (t:Trial, baseline?:Trial)=>!baseline || t.attempts<20 ||
  t.received/t.attempts >= baseline.received/baseline.attempts-0.15
function record(trials:Trial[], sample:Trial) {
  const index=trials.findIndex(t=>t.workers===sample.workers)
  const previous=trials[index]
  if(previous) {
    trials[index]={
      workers:sample.workers,ms:previous.ms+sample.ms,
      attempts:previous.attempts+sample.attempts,received:previous.received+sample.received,
    }
  } else trials.push(sample)
}
// Prefer the smallest pool within 7% of the fastest observed useful rate.
// Do not reward a reader that returns many fast misses instead of profiles.
export function bestWidth(trials:Trial[]) {
  if (!trials.length) return 1
  const baseline = trials.find(t=>t.attempts>=20 && t.received>0)
  const usable = trials.filter(t=>reliable(t,baseline))
  const peak = Math.max(...usable.map(rate))
  return usable.find(t=>rate(t)>=peak*0.93)?.workers ?? 1
}

type Options = {
  runId:string
  pending:ProfileItem[]
  resize?:Resize
  capacity?:CheckCapacity
  stats:Throughput
  live:()=>boolean
  now:()=>number
  before:(item:ProfileItem)=>Promise<void>
  read:(item:ProfileItem,lane:number)=>Promise<Read>
  change:(workers:number)=>void
}

// Only an actual resize needs an empty pool. After calibration, monitor
// completions in rolling blocks without draining all lanes every 120 cards.
export async function* readQueue({runId,pending,resize,capacity,stats,live,now,before,read,change}:Options){
  let cursor=0
  let width=1
  // Ten baseline reads plus a useful two-lane window. Smaller tails stay
  // single-reader. Every subsequent width still needs six rows per lane.
  let testing=!!resize && pending.length>=parallelThreshold
  let opened=false
  let blocked=false
  let capped=false
  let plateau=false
  // The machine may be busy only during the initial group scan. Never
  // strand a long queue on one reader because of that single observation.
  const managed=!!resize && !!capacity && pending.length>=parallelThreshold
  // Preview refreshes carry a numeric channel peer. They open the same
  // broadcast view as a full profile read and need the same Windows limit.
  const withChannels=pending.some(item=>!!item.channel)
  let ceiling=16, grow=true, checkAt=0, retryAt=Infinity, failures=0
  const recheckLater=()=>{
    retryAt=now()+Math.min(240000,30000*2**Math.min(3,failures++))
  }
  const pollCapacity=async()=>{
    if(!managed || now()<checkAt || !live()) return false
    checkAt=now()+5000
    const info=await capacity!()
    if(!info || !Number.isInteger(info.ceiling) || info.ceiling<0 || info.ceiling>16) return false
    const previous=ceiling
    // A matched peer alone isn't a successful channel read. Paired WebView2
    // views can return a valid identity before the full card and feed arrive.
    // A short-lived Debug trial can opt in to more lanes. Expiry drains them.
    ceiling=info.ceiling || (withChannels && info.singleForChannels ? 1 : 16)
    grow=info.grow && !info.pressure
    if(info.pressure) ceiling=Math.min(ceiling,Math.max(1,Math.floor(width/2)))
    if(ceiling>previous && width<ceiling) {
      retryAt=now()
      failures=0
    }
    return width>ceiling || (!testing && grow && width<ceiling && now()>=retryAt &&
      pending.length-cursor>=parallelThreshold)
  }
  const scores:Trial[]=[]
  const busy=new Map<number,Promise<Result>>()
  const adjust=async(n:number)=>{
    if(!resize || width===n || !live()) return
    opened=true
    const actual=await resize(runId,n)
    if(!Number.isInteger(actual)||actual<1||actual>n) throw new Error('Telegram не смог подготовить окна.')
    width=actual
    if(width<n) recheckLater()
    stats.workers=width
    change(width)
  }
  try {
    await pollCapacity()
    while(live() && cursor<pending.length){
      const size=managed && width===1 && pending.length-cursor>=240 ? 5 : Math.max(10,5*width)
      const end=testing ? cursor+size : Infinity
      let started=now(), last=started, idle=0
      let turn=started, burst=0
      let received=0,attempts=0
      let reduce=false, recalibrate=false
      const hasWork=()=>!reduce && !recalibrate && cursor<end && cursor<pending.length
      while(live() && (hasWork() || busy.size)){
        for(let lane=0;lane<width && hasWork() && live() && !blocked;lane++){
          if(busy.has(lane)) continue
          const item=pending[cursor++]
          await before(item)
          if(!live() || blocked) break
          const task=read(item,lane).then((value):Result=>{
            const status=value.reply?.status
            if(status && status!=='ok' && status!=='deferred' && status!=='unavailable') blocked=true
            if(value.reply?.status==='ok' && value.reply.id!==item.tgId) blocked=true
            return {lane,item,value}
          },(error):Result=>{blocked=true;return {lane,error}})
          busy.set(lane,task)
        }
        if(!live() || !busy.size)return
        const result=await Promise.race(busy.values())
        // The slowest channel at the end of a calibration block is only
        // occupying its own lane. Count its cost, not the idle time of
        // every other view waiting to resize. Keep raw wall time for UI.
        const time=now()
        if(testing && cursor>=end) idle+=(time-last)*(width-busy.size)/width
        last=time
        busy.delete(result.lane)
        if(!live())return
        if('error' in result)throw result.error
        const {item,value}=result
        if(value.reply && (testing || !item.retry)){
          attempts++
          if(value.reply.status==='ok') received++
        }
        yield {item,...value}
        if(managed && !recalibrate && time>=checkAt) recalibrate=await pollCapacity()
        // A chain of immediately resolved local rows can starve pending
        // IPC callbacks and keep a complete Codex batch waiting. Normal
        // network starts are paced at 80 ms, far below this threshold.
        if(++burst===32){
          if(busy.size && live() && time-turn<1000) await new Promise(r=>setTimeout(r,0))
          turn=time
          burst=0
        }
        if(!testing && width>1 && attempts===120) {
          // A deferred peer's second attempt has its own longer timeout.
          // It is not representative of the normal first-pass workload.
          const measured=scores.find(t=>t.workers===width)
          const elapsed=Math.max(1,time-started)
          if(measured && (received/attempts < measured.received/measured.attempts-0.25 ||
            received/elapsed < rate(measured)*0.55)) reduce=true
          started=time
          received=attempts=0
        }
      }
      if(!live() || cursor>=pending.length) return
      if(reduce || recalibrate){
        // All lanes have drained. A fresh comparison uses only pending
        // cards and never replays a completed peer or changes a grant.
        const target=Math.min(ceiling,reduce ? Math.max(1,Math.floor(width/2)) : width)
        const shrinking=target<width
        if(shrinking) await adjust(target)
        testing=managed && !shrinking && pending.length-cursor>=parallelThreshold
        if(testing) {
          scores.length=0
          capped=plateau=false
          retryAt=Infinity
        } else if(managed && shrinking) recheckLater()
        continue
      }
      const sample={workers:width,attempts,received,ms:Math.max(1,Math.round(now()-started))}
      const repeat=scores.at(-1)?.workers===width
      if(attempts){
        record(stats.trials,sample)
        record(scores,{...sample,ms:Math.max(1,Math.round(sample.ms-idle))})
      }
      const best=bestWidth(scores)
      const next=widths.find(n=>n>width && n<=ceiling)
      // Confirm one weak sample using fresh cards, never a repeated read.
      if(!repeat && attempts && (!received || best!==width) && pending.length-cursor>=size) continue
      // One flat step need not be the limit. Try one more width only
      // if useful throughput and profile quality stayed close to peak.
      const current=scores.at(-1), peak=scores.find(t=>t.workers===best)
      const flat=!plateau && current && peak && rate(current)>=rate(peak)*0.93 &&
        reliable(current,scores.find(t=>t.attempts>=20 && t.received>0))
      if(!attempts || capped || !grow || (!received && width>1) || !next || pending.length-cursor<next*6 || (best!==width && !flat)){
        testing=false
        await adjust(best)
        if(managed && width<ceiling && !Number.isFinite(retryAt) && (!grow || width===1)) recheckLater()
      }else{
        plateau=best!==width
        const previous=width
        await adjust(next)
        // A native pool of e.g. 14 readers deserves its own sample even
        // when the requested width was 16.
        capped=width<next
        if(width<=previous) {
          testing=false
          await adjust(Math.min(width,best))
        }
      }
    }
  } finally {
    // Drop all native grants before waiting for late IPC responses.
    // A native lane may rotate even in single-reader mode.
    try { if(opened || (capacity && resize)) await resize!(runId,0) }
    finally { await Promise.all(busy.values()) }
  }
}
