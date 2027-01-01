// Offline, real wall clock, same rendered Web K reader and poll interval.
// No Telegram account, network, Codex or private data. Times are not API quotas.
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const sources=['groups','profile','job'].map(n=>readFileSync('src-tauri/src/webk_'+n+'.js','utf8')).join('\n')
const rust=readFileSync('src-tauri/src/web_members/profiles.rs','utf8')
const poll=Number(rust.match(/const POLL: Duration = Duration::from_millis\((\d+)\)/)[1])
const interval=Number(rust.match(/const PROFILE_INTERVAL: Duration = Duration::from_millis\((\d+)\)/)[1])
const browser = await chromium.launch({executablePath:process.env.CHROMIUM})
const extended=process.argv.includes('--extended')
const total=extended?120:60
async function measure(n){
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:940,height:730}})
  await ctx.route('**/*',route=>route.request().isNavigationRequest() && route.request().url()==='https://web.telegram.org/k/'
    ? route.fulfill({contentType:'text/html',body:'<div id="column-center"></div><div id="column-right"></div>'})
    : route.abort())
  const started=performance.now()
  const pages=await Promise.all(Array.from({length:n},async()=>{
    const page=await ctx.newPage()
    await page.goto('https://web.telegram.org/k/')
    await page.addScriptTag({content:sources})
    await page.evaluate(()=>{
      const title=id=>'<span class="peer-title" data-peer-id="'+id+'">Test</span>'
      const bio=id=>'<div class="row row-with-icon"><div class="row-title pre-wrap">Bio '+id+'</div><div class="row-subtitle">About</div></div>'
      const center=document.getElementById('column-center')
      const right=document.getElementById('column-right')
      window.onhashchange=async()=>{
        const id=location.hash.slice(1)
        await new Promise(r=>setTimeout(r, 55 + (Math.abs(+id)*37)%150))
        const broadcast=id.startsWith('-')
        document.body.classList.remove('is-right-column-shown')
        right.replaceChildren()
        center.innerHTML='<div class="chat active"><div class="topbar"><div class="chat-info"><div class="user-title">'+title(id)+'</div></div></div>'+
          (broadcast?'<div class="bubbles scrolled-down"><div class="bubbles-inner is-broadcast"><div class="bubble channel-post" data-peer-id="'+id+'" data-mid="1" data-timestamp="1700000000"><div class="bubble-content-wrapper"><div class="bubble-content"><div class="message">Post '+id+'</div></div></div></div></div></div>':'')+'</div>'
        center.querySelector('.chat-info').onclick=()=>{
          right.innerHTML='<div class="shared-media-container active"><div class="profile-content"><div class="profile-name">'+title(id)+'</div>'+
            (!broadcast && +id%5===2?'':bio(id))+(!broadcast && +id%5===3?'<div class="personal-channel" data-peer-id="-'+id+'"><div class="user-title">'+title('-'+id)+'</div></div>':'')+'</div></div>'
          document.body.classList.add('is-right-column-shown')
        }
      }

    })
    return page
  }))
  const loaded=performance.now()
  let cursor=1,slot=0
  const completed=new Set()
  await Promise.all(pages.map(async page=>{
    let next=0
    while(cursor<=total){
      const id=String(cursor++)
      const t=Math.max(next,slot,performance.now())
      slot=t+80
      if(t>performance.now())await sleep(t-performance.now())
      next=performance.now()+interval
      let reply=await page.evaluate(id=>webkJob('start',id,null,null,{id,channel:'linked',retry:false}),id)
      while(reply.status==='waiting'){
        await sleep(performance.now()-t<3000?poll:200)
        reply=await page.evaluate(id=>webkJob('poll',id,null,null,null),id)
        assert(performance.now()-t<30000)
      }
      assert.equal(reply.status,'ok');assert.equal(reply.id,id)
      assert.equal(reply.bio,+id%5===2?'':'Bio '+id)
      if(+id%5===3){
        assert.equal(reply.channelId,'-'+id)
        assert.equal(reply.channelPosts[0].text,'Post -'+id)
      } else assert.equal(reply.channelId,undefined)
      completed.add(id)
    }
  }))
  assert.equal(completed.size,total)
  const ended=performance.now()
  await ctx.close()
  return {workers:n,verified:completed.size,startup:Math.round(loaded-started),readMs:Math.round(ended-loaded),totalMs:Math.round(ended-started)}
}
try{
  let baseline
  for(const n of extended?[1,12,14,16,18,20]:[1,2,4,6,8,10,12,16]){
    const result=await measure(n)
    baseline??=result.totalMs
    console.log(JSON.stringify({...result,speedup:+(baseline/result.totalMs).toFixed(2)}))
  }
}finally{await browser.close()}
