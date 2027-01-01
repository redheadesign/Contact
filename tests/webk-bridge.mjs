// Exercise the exact pair of scripts sent through Tauri's synchronous
// eval_with_callback. This entire Web K page is synthetic and stays offline.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
const src = (name) => readFileSync(new URL('../src-tauri/src/webk_' + name + '.js', import.meta.url), 'utf8')
const groups = src('groups'), roster = src('roster'), control = src('job')
const status = src('status'), profile = src('profile')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined })
try {
  const page = await browser.newPage({ viewport: { width: 940, height: 730 }, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const html = `<!doctype html><style>
    .folders-scrollable { height: 200px; width: 300px; overflow-y: auto }
    .chatlist-chat { display: block; height: 50px }
    .scrollable-y { height: 190px; overflow-y: auto }
    #column-right { position:absolute; top:0; right:0; width:280px }
  </style><body class="has-auth-pages">
  <div id="column-left"><div class="sidebar-slider-item active" id="chatlist-container">
  <div id="folders-container"><div class="folders-scrollable active"><ul class="chatlist"></ul></div></div></div></div>
  <div id="column-center"></div><div id="column-right"></div></body>`
  await page.route('**/*', route => {
    if (!route.request().isNavigationRequest()) {
      errors.push('Unexpected request')
      return route.abort()
    }
    return route.fulfill({ contentType: 'text/html', body: html })
  })
  await page.goto('https://web.telegram.org/k/')
  const check = () => page.evaluate(status).then(r => r.status)
  const call = (action, key, group = null, doc = 'page1', peer = null, idsOnly = false) => {
    const params = JSON.stringify([action, key, doc, group, peer, idsOnly])
    const readers = action === 'start' ? groups + '\n' + (peer ? profile : group ? roster : '') : ''
    return page.evaluate('(()=>{\n' + readers + '\n' + control + '\nreturn webkJob(...' + params + ');\n})()')
  }
  async function run(key, id) {
    let result = await call('start', key, id)
    for (let i=0; result.status === 'waiting' && i<120; i++) {
      await page.waitForTimeout(100)
      result = await call('poll', key, id)
    }
    return result
  }
  assert.equal(await check(), 'loading')
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="auth-pages"><canvas></canvas></div>'))
  assert.equal(await check(), 'login')
  assert.equal((await run('login')).status, 'login')
  for (const [markup, expected] of [
    ['<div class="toasts-container"><div class="toast is-visible">FLOOD_WAIT_30</div></div>', 'limited'],
    ['<div class="popup-container">Action</div>', 'dialog'],
  ]) {
    await page.evaluate(html => {
      document.body.className = ''
      document.body.insertAdjacentHTML('beforeend',html)
    },markup)
    await call('start',expected,null,'source',null,true)
    assert.deepEqual(await call('poll',expected),{status:expected})
    await page.evaluate(()=>document.body.lastElementChild.remove())
  }
  await page.evaluate(() => {
    document.querySelector('.auth-pages').remove()
    document.body.className = ''
    const title = (id, name) => '<div class="user-title"><span class="peer-title" data-peer-id="'+id+'">'+name+'</span></div>'
    const row = (id, name) => '<a class="chatlist-chat" data-peer-id="'+id+'">'+title(id,name)+'<div class="dialog-subtitle">do not collect</div></a>'
    document.querySelector('.chatlist').innerHTML = row(-42, 'Alpha') + row(-76, 'Beta') + row(19, 'DM')
    window.onhashchange = () => {
      const id = location.hash.slice(1)
      document.body.classList.remove('is-right-column-shown')
      const right = document.getElementById('column-right')
      right.replaceChildren()
      const center = document.getElementById('column-center')
      center.innerHTML = '<div class="chat active"><div class="topbar"><div class="chat-info">'+title(id,'Conference')+'</div></div></div>'
      center.querySelector('.chat-info').onclick = () => {
        document.body.classList.add('is-right-column-shown')
        right.innerHTML = '<div class="shared-media-container active"><div class="scrollable-y"><div class="profile-name">'+title(id,'Conference')+
          '</div><div class="profile-subtitle-status">1 member</div><div class="search-super"><div class="search-super-tabs"><div class="menu-horizontal-div-item active">Members</div></div>'+
          '<div class="search-super-tabs-container"><div class="search-super-container-members active"><div class="search-super-content-members"><ul class="chatlist">'+
          row(id === '-42' ? 100 : 200, 'Name')+'</ul></div></div></div></div></div></div>'
      }
    }
  })
  assert.equal(await check(), 'ready')
  const list = await run('list')
  assert.deepEqual(list.groups.map(g => g.id), ['-42','-76'])
  assert.equal(JSON.stringify(list).includes('do not collect'),false)
  assert.equal((await call('start','bad','-42','other')).status, 'stale')
  await call('start','abort','-42')
  await call('clear','abort')
  assert.equal((await call('poll','abort')).status, 'unavailable')
  for (const [index, group] of list.groups.entries()) {
    const result = await run('read'+index, group.id)
    assert.equal(result.status, 'ok')
    assert.deepEqual(result.members, [{ id: index ? '200' : '100', name:'Name' }])
    assert.equal((await call('poll','read'+index)).status,'unavailable')
  }
  // A full result can exceed an individual webview callback. A new job
  // cannot see the previous one's pending pages after cancellation.
  await page.evaluate(() => {
    const list = document.querySelector('#column-right .chatlist')
    const template = list.firstElementChild
    const make = (i) => {
      const row = template.cloneNode(true)
      row.dataset.peerId = row.querySelector('.peer-title').dataset.peerId = String(1000 + i)
      row.style.height = '3px'
      const avatar = document.createElement('div')
      avatar.className = 'avatar dialog-avatar'
      avatar.dataset.peerId = row.dataset.peerId
      const image = document.createElement('canvas')
      image.className = 'avatar-photo'
      image.width = image.height = 64
      image.style.cssText = 'height:2px;width:2px;float:left'
      const ctx = image.getContext('2d')
      ctx.fillStyle = '#007acc'
      ctx.fillRect(0,0,64,64)
      avatar.append(image)
      row.prepend(avatar)
      return row
    }
    list.replaceChildren(...Array.from({ length: 260 }, (_, i) => make(i)))
    document.querySelector('.profile-subtitle-status').textContent = '260 members'
  })
  const partial = await run('abandoned','-76')
  assert.equal(partial.status, 'batch')
  assert.equal(partial.members.length, 128)
  await call('clear','abandoned')
  assert.equal((await call('poll','abandoned')).status,'unavailable')
  assert.equal((await run('locked','-76')).status, 'batch')
  await page.evaluate(() => document.body.classList.add('deactivated'))
  assert.equal((await call('poll','locked')).status,'unavailable')
  await page.evaluate(() => document.body.classList.remove('deactivated'))
  const chunks = [await run('large','-76'), await call('poll','large'), await call('poll','large')]
  assert.deepEqual(chunks.map(x => x.status), ['batch','batch','ok'])
  assert.deepEqual(chunks.map(x => x.members.length), [128,128,4])
  assert.ok(chunks.every(part => JSON.stringify(part).length < 1024 * 1024))
  assert.ok(chunks.every(part => part.members.every(m => m.avatar.startsWith('data:image/jpeg;base64,'))))
  assert.deepEqual(chunks.flatMap(x => x.members.map(m => m.id)),
    Array.from({ length: 260 }, (_, i) => String(1000+i)))
  assert.equal((await call('poll','large')).status,'unavailable')
  // The profile bridge uses the same polling/cancellation slot as rosters.
  // Locking Web K after the reader resolves must discard the unclaimed reply.
  await page.evaluate(() => {
    const title = '<div class="peer-title" data-peer-id="42">A</div>'
    document.getElementById('column-center').innerHTML =
      '<div class="chat active"><div class="topbar"><div class="chat-info"><div class="user-title">' +
      title + '</div></div></div></div>'
    document.getElementById('column-right').innerHTML =
      '<div class="shared-media-container active"><div class="profile-content"><div class="profile-name">' +
      title + '</div><div class="row row-with-icon"><div class="row-title pre-wrap">Profile text</div>' +
      '<div class="row-subtitle">Bio</div></div></div></div>'
  })
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  const peer = {id:'42',channel:'linked'}
  assert.equal((await call('start','initial',null,null,peer)).status,'waiting')
  await page.clock.runFor(2500)
  assert.deepEqual(await call('poll','initial'), {status:'ok',id:'42',bio:'Profile text',channelState:'none'})
  await call('start','pending',null,null,peer)
  await page.clock.runFor(2500)
  await page.evaluate(() => document.body.classList.add('deactivated'))
  assert.equal(await check(), 'login')
  assert.deepEqual(await call('poll','pending'),{status:'login'})
  await page.evaluate(() => document.body.classList.remove('deactivated'))
  await call('start','moved',null,null,{...peer,measure:true})
  await page.clock.runFor(2500)
  await page.evaluate(()=>history.replaceState(null,'','/k/#other'))
  const shifted=await call('poll','moved')
  assert.equal(shifted.status,'moved')
  assert.equal(shifted.metrics.depth,1)
  assert.deepEqual(Object.keys(shifted).sort(),['metrics','status'])
  assert.equal((await call('poll','moved')).status,'unavailable')
  await call('start','blocked-late',null,null,peer)
  await page.clock.runFor(2500)
  await page.evaluate(()=>{
    history.replaceState(null,'','/k/#other-again')
    document.body.insertAdjacentHTML('beforeend','<div class="toasts-container"><div class="toast is-visible">Too many attempts</div></div>')
  })
  assert.deepEqual(await call('poll','blocked-late'),{status:'limited'})
  await page.evaluate(()=>document.querySelector('.toasts-container').remove())
  // WebView timers may be suspended while the window is hidden. Native
  // polls should still advance a ready profile, including late bio changes.
  await page.evaluate(() => {
    document.body.classList.remove('deactivated')
    window.restoreClock = window.setTimeout
    window.setTimeout = (fn, delay, ...args) => window.restoreClock(fn, Math.max(delay, 5000), ...args)
  })
  await call('start','hidden',null,null,peer)
  await page.clock.runFor(600)
  await page.evaluate(()=>{ document.querySelector('.row-title').textContent='Updated bio' })
  assert.equal((await call('poll','hidden')).status,'waiting')
  // The change at 600 ms must stay stable for another 250 ms. When the
  // timer is throttled, the very first poll at the deadline returns data.
  await page.clock.runFor(210)
  assert.deepEqual(await call('poll','hidden'),{status:'waiting',nextMs:40})
  await page.clock.runFor(39)
  assert.equal((await call('poll','hidden')).status,'waiting')
  await page.clock.runFor(1)
  assert.deepEqual(await call('poll','hidden'),{status:'ok',id:'42',bio:'Updated bio',channelState:'none'})
  assert.equal((await call('poll','hidden')).status,'unavailable')
  await call('start','hidden-cancel',null,null,peer)
  await call('clear','hidden-cancel')
  await page.clock.runFor(5100)
  assert.equal((await call('poll','hidden-cancel')).status,'unavailable')
  await page.evaluate(()=>{window.setTimeout = window.restoreClock})
  await page.clock.resume()
  // Only an idle, unblocked Web K document with a deep navigation stack
  // is eligible for renewal. No data may move into the pending next job.
  const renew = () => page.evaluate('(()=>{\n'+groups+'\n'+src('renew')+'\nreturn webkRenew();\n})()')
  const trim = (id, start=true) => page.evaluate('(()=>{\n'+groups+'\n'+src('renew')+
    '\nreturn webkTrim('+JSON.stringify(id)+','+start+');\n})()')
  const next = {...peer,recycle:true,measure:true}
  assert.equal(await renew(),'skip')
  await page.evaluate(()=>{
    history.replaceState(null,'','/k/#42')
    document.getElementById('column-center').insertAdjacentHTML('beforeend','<div class="chat"></div>'.repeat(23))
  })
  assert.equal((await call('start','deep',null,null,next)).status,'refresh')
  assert.equal((await call('poll','deep')).status,'unavailable')
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend',
    '<div class="toasts-container"><div class="toast is-visible">FLOOD_WAIT_30</div></div>'))
  assert.equal((await call('start','held',null,null,next)).status,'limited')
  assert.equal(await renew(),'limited')
  assert.equal(await trim('-33'),'limited')
  await page.evaluate(()=>document.body.lastElementChild.remove())
  await page.evaluate(()=>history.replaceState(null,'','/k/?account=2#42'))
  assert.equal(await renew(),'skip')
  assert.equal(await trim('-33'),'skip')
  await page.evaluate(()=>history.replaceState(null,'','/k/#42'))
  await call('start','busy',null,null,peer)
  assert.equal(await renew(),'skip')
  assert.equal(await trim('-33'),'skip')
  await call('clear','busy')
  assert.equal(await renew(),'ready')
  assert.equal(page.url(),'https://web.telegram.org/k/#42')
  assert.equal(await trim('-33'),'skip')
  await page.evaluate(()=>{
    // Take control of navigation here so the delayed transition and its
    // completion are deterministic, even when the host is under load.
    window.onhashchange=null
    const root=document.querySelector('#column-center')
    root.querySelector('.chat:not(.active)').innerHTML='<div class="topbar"><div class="chat-info"><span class="user-title">'+
      '<span class="peer-title" data-peer-id="-33" data-thread-id="2">Test</span></span></div></div>'
  })
  for(const s of ['42','-33','-034','-33#hello']) assert.equal(await trim(s),'skip')
  await page.evaluate(()=>{ document.querySelector('[data-peer-id="-33"]').dataset.threadId = '0' })
  assert.equal(page.url(),'https://web.telegram.org/k/#42')
  assert.equal(await trim('-33'),'waiting')
  assert.equal(page.url(),'https://web.telegram.org/k/#-33')
  assert.equal(await trim('-33',false),'waiting')
  await page.evaluate(()=>{
    const root=document.querySelector('#column-center')
    const group=root.querySelector('[data-peer-id="-33"]').closest('.chat')
    group.classList.add('active')
    root.replaceChildren(group)
  })
  assert.equal(await trim('-33',false),'trimmed')
  assert.equal(await trim('-33'),'skip')
  await page.reload()
  assert.equal((await call('start','reloaded','-42')).status,'stale')
  await page.goto('https://example.invalid/k/')
  assert.equal((await call('start','foreign')).status, 'unavailable')
  assert.deepEqual(errors,[])
  console.log('OK: Web K login state, groups, profiles, cancellation, lock, stale page and foreign origin')
} finally { await browser.close() }
