import type { Data } from './model'
import { keyFor } from './model'
import { isPhoto, type Photo } from './photos'
import { chatPhotos } from './commonChats'
import { isGroupId } from './telegramCards'
import { type BatchRunner, processRun, queueUnanswered, remaining } from './batches'
import { type Sheet, type SheetReply, type Tile, applyFindings, findings, makeSheet, sheetSize, statusTiles } from './statusSheets'

export type DirectoryReply = {
  groups:{id:string;title:string;avatar?:string;members:string[]}[]
  saved:string[]
  stage:number
  limited?:boolean
  folderCount?:number
}

export type CatchUp = {
  runId:string
  stage:'directory'|'icons'|'cards'|'done'
  directory?:'ok'|'partial'|'skipped'
  bookStep?:number
  folderCount?:number
  matchedGroups?:number
  groupAvatars?:number
  total:number
  checked:number
  calls:number
  hits:number
  titleCount:number
  pendingCards?:number
  initialAnswers:number
}
export function activeCatchUp(data:Data) {
  const run=data.catchUp
  return run && run.runId===data.analysis?.id && run.stage!=='done' && !data.profileRun ? run : undefined
}

function scoped(data:Data) {
  const ids=new Set(data.analysis?.items.map(i=>i.id))
  return data.contacts.filter(c=>ids.has(c.id) && c.source!=='Пример' && c.tgId &&
    !data.deleted[keyFor(c)] && !data.reviews?.[keyFor(c)]?.archived)
}

export function startCatchUp(data:Data, directory=true):Data {
  const run=data.analysis
  if(!run?.profiles || !run.cloud || data.profileRun || run.stopped || remaining(run)) throw Error('Завершите текущий разбор.')
  const cards=scoped(data)
  if(!cards.length) throw Error('Нет подходящих карточек.')
  const {tiles,reuse}=statusTiles(cards)
  const catchUp:CatchUp={runId:run.id,stage:directory?'directory':'icons',total:tiles.length,checked:0,calls:0,hits:0,
    titleCount:new Set(tiles.map(t=>t.title).filter(Boolean)).size,initialAnswers:run.items.filter(r=>r.state==='codex').length}
  return {...data,catchUp,contacts:applyFindings(data.contacts,reuse)}
}

// A legacy conference title is only a way to narrow a roster. Never grant
// a chat link or a portrait to a namesake, an archived card or a new ID.
export function applyDirectory(data:Data,page:DirectoryReply):Data {
  const cards=new Set(scoped(data))
  const saved=new Set(page.saved)
  const groups=page.groups.filter(g=>isGroupId(g.id)&&!!g.title.trim()).map(g=>({...g,peers:new Set(g.members)}))
  const photos:Photo[]=groups.filter(g=>isPhoto(g.avatar)).map(({id,avatar})=>({id,avatar}))
  const contacts=data.contacts.map(c=>{
    if(!cards.has(c))return c
    let next=c
    if (saved.has(c.tgId) && !c.telegramContact) next={...next,telegramContact:true}
    for(const g of groups){
      if (!c.conferences.includes(g.title) || !g.peers.has(c.tgId) ||
          next.chatRefs?.some(r=>r.id===g.id || r.title===g.title) ||
          groups.some(other=>other.id!==g.id && other.title===g.title))continue
      next={...next,chatRefs:[...(next.chatRefs??[]),{id:g.id,title:g.title}]}
    }
    return next
  })
  const next={...data,contacts}
  const updated={...next,chatPhotos:chatPhotos(next,photos)}
  if(updated.catchUp && updated.catchUp.runId===updated.analysis?.id) {
    updated.catchUp={...updated.catchUp,bookStep:page.stage,
      folderCount:page.folderCount,matchedGroups:groups.length,groupAvatars:photos.length,
      directory:page.stage===6 && !page.limited ? 'ok':'partial'}
  }
  return updated
}

export type CatchUpRunner=BatchRunner & {
  readDirectory:(runId:string)=>Promise<DirectoryReply>
  sheet?:(tiles:Tile[],signal:AbortSignal)=>Promise<Sheet>
  recognize:(sheet:Sheet)=>Promise<SheetReply>
}

// Checkpoint acceptance after each complete sheet. A restart can only
// continue on an explicit action. Never resubmit the successful prefix.
export async function runCatchUp(worker:CatchUpRunner) {
  const {read,commit,signal}=worker
  const run=activeCatchUp(read())
  if(!run)return
  const valid=()=>!signal.aborted && activeCatchUp(read())?.runId===run.runId
  const save=(change:(current:Data,state:CatchUp)=>Data)=>commit(d=>{
    const state=activeCatchUp(d)
    return state && state.runId===run.runId && valid() ? change(d,state) : d
  })
  if(run.stage==='directory') {
    // A disconnected Telegram session cannot prevent processing material
    // already saved locally. No repeated login attempts or automatic retry.
    const before=read()
    const result=await worker.readDirectory(run.runId).catch(()=>undefined)
    if(!valid())return
    await save((d,state)=>{
      const page=d.contacts===before.contacts ? result : undefined
      const next=page?applyDirectory(d,page):d
      return {...next,catchUp:{...(next.catchUp??state),stage:'icons',
        directory:page ? next.catchUp?.directory : 'skipped'}}
    })
  }
  if(valid() && read().catchUp?.stage==='icons'){
    const {tiles,reuse}=statusTiles(scoped(read()))
    if(reuse.size || tiles.length!==read().catchUp!.total-read().catchUp!.checked) {
      await save((d,state)=>({...d,contacts:applyFindings(d.contacts,reuse),
        catchUp:{...state,total:state.checked+tiles.length}}))
    }
    for(let i=0;valid() && i<tiles.length;i+=sheetSize){
      const ids=new Set(scoped(read()).map(c=>c.id))
      const part=tiles.slice(i,i+sheetSize).map(t=>({...t,ids:t.ids.filter(id=>ids.has(id))})).filter(t=>t.ids.length)
      if(!part.length)continue
      const grid=await (worker.sheet??makeSheet)(part,signal)
      if(!valid())return
      const reply=await worker.recognize(grid)
      if(!valid())return
      const votes=findings(part,reply)
      await save((d,state)=>{
        const ids=new Set(scoped(d).map(c=>c.id))
        for(const id of votes.keys())if(!ids.has(id))votes.delete(id)
        const analysis=d.analysis && reply.tokens && Number.isSafeInteger(reply.tokens) && reply.tokens>0
          ? {...d.analysis,tokens:(d.analysis.tokens??0)+reply.tokens} : d.analysis
        return {...d,analysis,contacts:applyFindings(d.contacts,votes),catchUp:{...state,
          checked:state.checked+part.length,calls:state.calls+1,hits:state.hits+reply.matches.length}}
      })
    }
    if(!valid())return
    const base=read()
    const next=await queueUnanswered(base)
    if(!valid())return
    await save((current,state)=>{
      if(current!==base)throw Error('Картотека изменилась. Продолжите проверку.')
      return {...next,catchUp:{...state,stage:'cards',pendingCards:remaining(next.analysis)}}
    })
  }
  if(valid() && read().catchUp?.stage==='cards'){
    if(remaining(read().analysis))await processRun(worker)
    if(valid() && !remaining(read().analysis))await save((d,state)=>({...d,catchUp:{...state,stage:'done'}}))
  }
}
