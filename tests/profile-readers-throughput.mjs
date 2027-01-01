// Offline queue benchmark. Node 24, no browser, live account, network or Codex.
// Default: deterministic virtual milliseconds. --sweep: 12 different mixes.
// --wall: real timers at 1/10 scale for the retry workload.
// Use tests/webk-throughput.mjs separately to measure the actual DOM reader.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { readQueue } from '../src/profileReaders.ts'

function virtualClock() {
  let now=0
  const queue=[]
  function tick() {
    now=queue[0].at
    while(queue.length && queue[0].at===now) queue.shift().done()
    if(queue.length) setImmediate(tick)
  }
  return {
    now:()=>now,
    wait:ms=>new Promise(done=>{
      if(!queue.length) setImmediate(tick)
      queue.push({at:now+ms,done})
      queue.sort((a,b)=>a.at-b.at)
    }),
  }
}
const wall=process.argv.includes('--wall')
const count=3180
// Stable card mix, independent of lane assignment or resolution order.
function traits(id,scenario,seed) {
  let hash=Math.imul(id ^ 109,0x85562735)>>>0
  if(seed){
    hash=Math.imul(id+seed*10007,0x7feb352d)
    hash=Math.imul(hash^(hash>>>15),0x846ca68b)
    hash=(hash^(hash>>>16))>>>0
  }
  const delay=hash%10<6?935:hash%10<8?2040:1275
  const missing=scenario==='retries' && hash%31<3
  const slow=scenario==='channels' && hash%47===0
  return {missing,delay:slow?9300:delay}
}

async function bench(scenario,seed) {
  const {now,wait}=wall
    ? {now:()=>performance.now()*10,wait:ms=>sleep(ms/10)}
    : virtualClock()
  const started=now()
  const pending=Array.from({length:count},(_,i)=>({id:i+1,tgId:String(i+1)}))
  const active=new Set(),done=new Set()
  const stats={workers:1,trials:[]}
  const sizes=[]
  let nextStart=0,width=1,received=0,calls=0
  const stream=readQueue({
    pending,runId:'test',live:()=>true,now,stats,
    change:()=>{},before:async()=>{},
    resize:async(_,n)=>{
      assert.equal(active.size,0)
      const actual=Math.min(scenario==='capped'?6:16,n)
      if(actual>width)await wait(240*(actual-width))
      width=actual
      sizes.push(width)
      return width
    },
    read:async(item,lane)=>{
      assert(!active.has(lane) && lane<width)
      active.add(lane)
      calls++
      const {delay,missing}=traits(item.id,scenario,seed)
      const gap=Math.max(0,nextStart-now())
      nextStart=now()+gap+80
      await wait(gap+(missing?(item.retry?10060:2295):delay))
      active.delete(lane)
      return {reply:missing ? {status:item.retry?'unavailable':'deferred'} : {status:'ok',id:item.tgId}}
    },
  })
  let buffer=0
  for await (const {item,reply} of stream) {
    if(reply.status==='deferred') pending.push({...item,retry:true})
    else {
      assert(!done.has(item.id))
      done.add(item.id)
      if(reply.status==='ok') received++
    }
    if(++buffer===20){buffer=0;await wait(80)}
  }
  assert.equal(done.size,count)
  assert.equal(calls,count+(count-received))
  assert.equal(active.size,0)
  return {scenario,seed,clock:wall?'wall 1:10':'virtual',ms:Math.round((now()-started)/(wall?10:1)),
    cards:done.size,received,calls,sizes}
}
const seeds=!wall && process.argv.includes('--sweep')?Array.from({length:12},(_,i)=>i+1):[0]
for(const scenario of wall?['retries']:['mixed','channels','retries','capped']){
  for(const seed of seeds)console.log(JSON.stringify(await bench(scenario,seed)))
}
