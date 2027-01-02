import { isPhoto } from './photos'

// Use the same silhouettes for the badge and the local image comparison.
export const shieldPath = 'M1 1h22v11.2c0 4.2-2.4 6.4-6.1 8.5L12 23.5l-4.9-2.8C3.4 18.6 1 16.4 1 12.2z'
export const letterPath = 'M5.1 5.8h13.8v4.1c-.7-.8-1.6-1-3-1h-2v6.2c0 1.3.2 2.1.7 2.8H9.4c.5-.7.7-1.5.7-2.8V8.9h-2c-1.4 0-2.3.2-3 1z'

type Box = { x:number; y:number; w:number; h:number }

function bounds(mask:Uint8Array):Box {
  const cols=new Uint8Array(64), rows=new Uint8Array(64)
  for (let i=0;i<4096;i++) if (mask[i]) { cols[i%64]++; rows[i>>6]++ }
  const edge=(n:number)=>n>=3
  const x=cols.findIndex(edge), y=rows.findIndex(edge)
  return {x,y,w:x<0 ? 0 : 64-cols.reverse().findIndex(edge)-x,
    h:y<0 ? 0 : 64-rows.reverse().findIndex(edge)-y}
}

// Normalize the shield and letter independently. The letter can be much
// smaller in emoji packs than on the app's badge. Four samples per cell
// keep a blurred edge from deciding an entire row.
function project(mask:Uint8Array,{x,y,w,h}:Box) {
  const grid=new Uint8Array(1024)
  for (let i=0;i<grid.length;i++) {
    const left=x+Math.floor(w*(i%32)/32), top=y+Math.floor(h*(i>>5)/32)
    const right=x+Math.floor(w*(i%32+.5)/32), bottom=y+Math.floor(h*((i>>5)+.5)/32)
    grid[i]=mask[64*top+left]+mask[64*bottom+left]+mask[64*top+right]+mask[64*bottom+right]
  }
  return grid
}

function overlap(a:Uint8Array,b:Uint8Array) {
  let hit=0,all=0
  for (let i=0;i<a.length;i++) {
    hit+=Math.min(a[i],b[i])
    all+=Math.max(a[i],b[i])
  }
  return hit/all
}

function template(ctx:CanvasRenderingContext2D,path:string) {
  ctx.save()
  ctx.setTransform(2,0,0,2,8,8)
  ctx.clearRect(-4,-4,32,32)
  ctx.fill(new Path2D(path))
  ctx.restore()
  const data=ctx.getImageData(0,0,64,64).data
  const mask=Uint8Array.from({length:4096},(_,i)=>data[4*i+3]>127?1:0)
  return project(mask,bounds(mask))
}

// Cache only the two public masks. No contact data survives a lock.
let reference: {shield:Uint8Array; letter:Uint8Array} | undefined
function matches(ctx:CanvasRenderingContext2D) {
  const pixels=ctx.getImageData(0,0,64,64).data
  const fill=new Uint8Array(4096), ink=new Uint8Array(4096)
  let yellow=0,other=0,black=0
  for (let i=0;i<4096;i++) {
    const r=pixels[4*i],g=pixels[4*i+1],b=pixels[4*i+2]
    if (Math.max(r,g,b)<133) { fill[i]=ink[i]=1; black++ }
    else if (r>145 && g>115 && Math.min(r,g)-b>49) { fill[i]=1; yellow++ }
    else if (Math.max(r,g,b)-Math.min(r,g,b)>55) other++
  }
  if (yellow<160 || black<32 || other>yellow*.35) return false
  const b=bounds(fill), m=bounds(ink)
  if (b.w<20 || b.h<20 || Math.abs(b.w-b.h)>8) return false
  const x=(m.x-b.x+m.w/2)/b.w, y=(m.y-b.y+m.h/2)/b.h
  const w=m.w/b.w, h=m.h/b.h
  if (w<=.34 || h<=.28 || w>=.86 || h>=.77 || Math.abs(x-.5)>=.081 ||
      Math.abs(y-.46)>=.105 || m.w/m.h<.88 || m.w/m.h>1.5) return false
  reference ??= {shield:template(ctx,shieldPath),letter:template(ctx,letterPath)}
  return overlap(reference.shield,project(fill,b))>.92 && overlap(reference.letter,project(ink,m))>.79
}

// Telegram thumbnails are local, 64px JPEGs. Never follow a URL. An
// unreadable image must not stop the queue or erase a saved preview.
export async function statusLogo(image?:string) {
  if (!isPhoto(image) || typeof Image==='undefined') return
  try {
    const frame=new Image()
    frame.src=image
    await frame.decode()
    if (frame.naturalWidth!==64 || frame.naturalHeight!==64) return
    const box=document.createElement('canvas')
    box.width=box.height=64
    const ctx=box.getContext('2d',{willReadFrequently:true})
    if (!ctx) return
    ctx.drawImage(frame,0,0)
    if (matches(ctx)) return 'Т-Банк'
  } catch { /* Missing decoder or invalid cached frame. */ }
}
