import type { Contact } from './model'
import { isPhoto } from './photos'

export const sheetSize = 144
export type Basis = 'title' | 'icon' | 'both'
export type StatusFinding = {
  v: 1
  doc: string
  title: string
  company?: string
  basis?: Basis
}
export type Tile = {doc: string; title: string; icon: string; ids: string[]}
export type Sheet = {titles: string[]; jpeg: string}
export type SheetReply = {checked:number; matches:{n:number;company:string;basis:Basis}[];tokens?:number}

// Use the original local title in the cache key. Neither a shared pack nor
// an identical JPEG frame proves two different emoji have the same meaning.
export function currentFinding(card: Contact) {
  const vote = card.statusFinding
  return vote?.v === 1 && !card.statusGift && !!card.statusIcon && vote.doc === card.statusDocId &&
    vote.title === (card.statusPackTitle || '') ? vote : undefined
}

export function statusTiles(cards: Contact[]) {
  const groups = new Map<string,Tile>()
  const cache = new Map<string,StatusFinding>()
  for (const card of cards) {
    const doc = card.statusDocId
    if (!doc || !/^[1-9]\d{0,19}$/.test(doc) || card.statusGift || !isPhoto(card.statusIcon)) continue
    const title = card.statusPackTitle || ''
    const key = doc + ':' + title
    const vote = currentFinding(card)
    if (vote) cache.set(key,vote)
    else {
      const row = groups.get(key)
      if (row) row.ids.push(card.id)
      else groups.set(key,{doc,title,icon:card.statusIcon,ids:[card.id]})
    }
  }
  const reuse = new Map<string,StatusFinding>()
  for (const [k,vote] of cache) {
    for (const id of groups.get(k)?.ids ?? []) reuse.set(id,vote)
    groups.delete(k)
  }
  const tiles = Array.from(groups.values()).sort((a,b)=>a.title.localeCompare(b.title,'ru') ||
    a.doc.localeCompare(b.doc))
  const cached=[...cache.values()]
  const titles=new Set([...cached,...tiles].map(t=>t.title).filter(Boolean))
  return {tiles,reuse,checked:cached.length,hits:cached.filter(t=>t.company).length,titleCount:titles.size}
}

// Remove handles (including the pack author), URLs and long digit runs.
// Opaque per-sheet positions are the only IDs the provider receives.
export function titleForSheet(raw:string) {
  const title = raw.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/gu,' ')
    .replace(/\s+(?:by|от)\s+@\S+.*$/iu,'')
    .replace(/\S*(?:@|:\/\/|t\.me\/|www\.)\S*/giu,' ')
    .replace(/(?:\d[\s()+-]*){6,}/gu,' ')
    .replace(/\s+/g,' ').trim()
  return Array.from(title).slice(0,128).join('')
}

export async function makeSheet(tiles:Tile[],signal:AbortSignal):Promise<Sheet> {
  if (!tiles.length || tiles.length > sheetSize || tiles.some(t=>!isPhoto(t.icon)))
    throw Error('Не удалось подготовить значки.')
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(12,tiles.length)*80
  canvas.height = Math.ceil(tiles.length/12)*88
  const ctx=canvas.getContext('2d',{alpha:false})
  if (!ctx) throw Error('Недоступен просмотр изображений.')
  try {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.textAlign = 'center'
    ctx.font = 'bold 15px sans-serif'
    ctx.fillStyle = '#101219'
    // Keep decode concurrency bounded, even on large collections.
    for (let at=0;at<tiles.length;at+=12) {
      signal.throwIfAborted()
      const row = await Promise.all(tiles.slice(at,at+12).map(async t=>{
        const img = new Image()
        img.src = t.icon
        await img.decode()
        if (img.naturalWidth!==64 || img.naturalHeight!==64) throw Error('Значок требует обновления.')
        return img
      }))
      row.forEach((img,col)=>{
        const x=col*80, y=at/12*88
        ctx.drawImage(img,x+8,y+1)
        ctx.fillText(String(at+col+1),x+40,y+81)
      })
    }
    signal.throwIfAborted()
    const uri=canvas.toDataURL('image/jpeg',.92)
    if (!uri.startsWith('data:image/jpeg;base64,')) throw Error('Не удалось собрать значки.')
    return {titles:tiles.map(t=>titleForSheet(t.title)),jpeg:uri.slice(uri.indexOf(',')+1)}
  } finally { canvas.width = canvas.height = 0 }
}

export const invalidMarks = 'Не удалось сверить номера значков в ответе Codex.'
export function findings(tiles:Tile[],reply:SheetReply) {
  const invalid = invalidMarks
  if (reply.checked!==tiles.length || !Array.isArray(reply.matches)) throw Error(invalid)
  const marks = new Map<number,SheetReply['matches'][number]>()
  for (const m of reply.matches) {
    if (!Number.isInteger(m.n) || !tiles[m.n-1] || marks.has(m.n) ||
        !['title','icon','both'].includes(m.basis) || m.basis!=='icon' && !titleForSheet(tiles[m.n-1].title) ||
        !/^[\p{L}\d .+&'’()_‐‑–—-]{2,62}$/u.test(m.company) ||
        !/\p{L}/u.test(m.company) || /\d{6}/.test(m.company)) throw Error(invalid)
    marks.set(m.n,m)
  }
  const votes = new Map<string,StatusFinding>()
  tiles.forEach(({doc,title,ids},i)=>{
    const mark = marks.get(i+1)
    const result:StatusFinding = {v:1,doc,title,...(mark ? {company:mark.company,basis:mark.basis}:{})}
    for (const id of ids) votes.set(id,result)
  })
  return votes
}

export function applyFindings(cards:Contact[],votes:Map<string,StatusFinding>) {
  return cards.map(c=>{
    const vote = votes.get(c.id)
    if (!vote || currentFinding(c)) return c
    const next = {...c,statusFinding:vote}
    return currentFinding(next) ? next : c
  })
}
