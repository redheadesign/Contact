import type { Contact } from './model'
import type { ProfileItem, ProfileReply } from './profileQueue'

export const widths = [1,2,4,6,8,10,12,16] as const
export const parallelThreshold = 24
export type Trial = {workers:number; received:number; attempts:number; ms:number}
export type Throughput = {workers:number; trials:Trial[]}
export type Resize = (runId:string, workers:number)=>Promise<number>
type Read = {card?:Contact; reply?:ProfileReply}
type Result = {lane:number; item:ProfileItem; value:Read} | {lane:number; error:unknown}

const rate = (t:Trial)=>t.received / Math.max(t.ms,1)
const reliable = (t:Trial, baseline?:Trial)=>!baseline || t.attempts<20 ||
  t.received/t.attempts >= baseline.received/baseline.attempts-0.15
function record(trials:Trial[], sample:Trial) {
  const previous=trials.at(-1)
  if(previous?.workers===sample.workers) {
    trials[trials.length-1]={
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
  stats:Throughput
  live:()=>boolean
  now:()=>number
  before:(item:ProfileItem)=>Promise<void>
  read:(item:ProfileItem,lane:number)=>Promise<Read>
  change:(workers:number)=>void
}

// Only an actual resize needs an empty pool. After calibration, monitor
// completions in rolling blocks without draining all lanes every 120 cards.
export async function* readQueue({runId,pending,resize,stats,live,now,before,read,change}:Options){
  let cursor=0
  let width=1
  // Ten baseline reads plus a useful two-lane window. Smaller tails stay
  // single-reader. Every subsequent width still needs six rows per lane.
  let testing=!!resize && pending.length>=parallelThreshold
  let opened=false
  let blocked=false
  let capped=false
  let plateau=false
  const scores:Trial[]=[]
  const busy=new Map<number,Promise<Result>>()
  const adjust=async(n:number)=>{
    if(!resize || width===n || !live()) return
    opened=true
    const actual=await resize(runId,n)
    if(!Number.isInteger(actual)||actual<1||actual>n) throw new Error('Telegram не смог подготовить окна.')
    width=actual
    stats.workers=width
    change(width)
  }
  try {
    while(live() && cursor<pending.length){
      const size=Math.max(10,5*width)
      const end=testing ? cursor+size : Infinity
      let started=now(), last=started, idle=0
      let turn=started, burst=0
      let received=0,attempts=0
      let reduce=false
      const hasWork=()=>!reduce && cursor<end && cursor<pending.length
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
      if(reduce){
        await adjust(Math.max(1,Math.floor(width/2)))
        continue
      }
      const sample={workers:width,attempts,received,ms:Math.max(1,Math.round(now()-started))}
      const repeat=scores.at(-1)?.workers===width
      if(attempts){
        record(stats.trials,sample)
        record(scores,{...sample,ms:Math.max(1,Math.round(sample.ms-idle))})
      }
      const best=bestWidth(scores)
      const next=widths.find(n=>n>width)
      // Confirm one weak sample using fresh cards, never a repeated read.
      if(!repeat && attempts && (!received || best!==width) && pending.length-cursor>=size) continue
      // One flat step need not be the limit. Try one more width only
      // if useful throughput and profile quality stayed close to peak.
      const current=scores.at(-1), peak=scores.find(t=>t.workers===best)
      const flat=!plateau && current && peak && rate(current)>=rate(peak)*0.93 &&
        reliable(current,scores.find(t=>t.attempts>=20 && t.received>0))
      if(!attempts || capped || (!received && width>1) || !next || pending.length-cursor<next*6 || (best!==width && !flat)){
        testing=false
        await adjust(best)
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
    try { if(opened) await resize!(runId,0) }
    finally { await Promise.all(busy.values()) }
  }
}
