import type { Contact } from './model'
import type { ProfileItem, ProfileReply } from './profileQueue'

export const widths = [1,2,4,6,8,10,12,16] as const
export type Trial = {workers:number; received:number; attempts:number; ms:number}
export type Throughput = {workers:number; trials:Trial[]}
export type Resize = (runId:string, workers:number)=>Promise<number>
type Read = {card?:Contact; reply?:ProfileReply}
type Result = {lane:number; item:ProfileItem; value:Read} | {lane:number; error:unknown}

const rate = (t:Trial)=>t.received / Math.max(t.ms,1)
// Prefer the smallest pool within 7% of the fastest observed useful rate.
// Do not reward a reader that returns many fast misses instead of profiles.
export function bestWidth(trials:Trial[]) {
  if (!trials.length) return 1
  const baseline = trials.find(t=>t.attempts>=20 && t.received>0)
  const usable = trials.filter(t=>!baseline || t.attempts<20 ||
    t.received/t.attempts >= baseline.received/baseline.attempts-0.15)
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

// One completion releases exactly its own lane. No barrier between waves
// of readers: a slow channel cannot block the next profile in another view.
export async function* readQueue({runId,pending,resize,stats,live,now,before,read,change}:Options){
  let cursor=0
  let width=1
  let testing=!!resize && pending.length>=60
  let opened=false
  let blocked=false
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
      const size=testing ? Math.max(10,5*width) : 120
      const end=Math.min(cursor+size,pending.length)
      const started=now()
      let received=0,attempts=0
      while(live() && (cursor<end || busy.size)){
        for(let lane=0;lane<width && cursor<end && live() && !blocked;lane++){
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
        if(!live())return
        const result=await Promise.race(busy.values())
        busy.delete(result.lane)
        if(!live())return
        if('error' in result)throw result.error
        const {item,value}=result
        if(value.reply){
          attempts++
          if(value.reply.status==='ok') received++
        }
        yield {item,...value}
      }
      if(!live() || cursor>=pending.length) return
      if(!resize) continue
      const sample={workers:width,attempts,received,ms:Math.max(1,Math.round(now()-started))}
      const trials=stats.trials
      if(testing){
        const previous=trials.at(-1)
        if(attempts && previous?.workers===width){
          trials[trials.length-1]={workers:width,ms:previous.ms+sample.ms,
            attempts:previous.attempts+attempts,received:previous.received+received}
        }else if(attempts) trials.push(sample)
        const best=bestWidth(trials)
        const next=widths.find(n=>n>width)
        // A short streak of private profiles must not lock a long queue
        // to one lane. Confirm a weak first sample on fresh contacts.
        if(attempts && (!received || best!==width) && (trials.at(-1)?.attempts??0)<20 &&
           pending.length-cursor>=size) continue
        // No repeated profiles for calibration. Stop at a plateau, a drop
        // in quality, the machine's limit or a short remainder.
        if(!attempts || (!received && width>1) || !next || pending.length-cursor<next*6 || best!==width){
          testing=false
          await adjust(best)
        }else{
          await adjust(next)
          if(width!==next) {
            testing=false
            await adjust(Math.min(width,best))
          }
        }
      } else if(width>1 && attempts>=40 && trials.length) {
        const measured=trials.find(t=>t.workers===width)
        if(measured && (received/attempts < measured.received/measured.attempts-0.25 ||
            rate(sample) < rate(measured)*0.55)) {
          await adjust(Math.max(1,Math.floor(width/2)))
        }
      }
    }
  } finally {
    // Drop all native grants before waiting for late IPC responses.
    try { if(opened) await resize!(runId,0) }
    finally { await Promise.all(busy.values()) }
  }
}
