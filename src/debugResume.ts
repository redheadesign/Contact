import type { ProfileRun } from './profileQueue'

// Mounted only alongside the enabled control in a Windows Debug build.
// A missing CLI sender is idle. No local or network job starts on a timer.
export function watchResume(queue:ProfileRun, take:(id:string,n:number)=>Promise<boolean>, resume:()=>void) {
  const count=queue.items.filter(item=>item.state==='queued').length
  if (!count) return
  let active=true
  let waiting=false
  const stop=()=>{active=false; clearInterval(timer)}
  const timer=setInterval(async()=>{
    if(!active || waiting) return
    waiting=true
    try {
      if(await take(queue.id,count) && active) {
        stop()
        resume()
      }
    } catch { /* No local command or session already closed. */ }
    finally {waiting=false}
  },2000)
  return stop
}
