// Offline replicas of Web K's appDialogsManager, dialogElement and profile
// markup. This never launches the live Telegram site or an existing profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const source = readFileSync(new URL('../src-tauri/src/webk_groups.js', import.meta.url), 'utf8')
const executablePath = process.env.CHROMIUM || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
const browser = await chromium.launch({ executablePath })
const page = await browser.newPage({ offline: true })
const requests = []
page.on('request', request => requests.push(request.url()))
const row = (id, name, extra = '') => `<a class="chatlist-chat" href="#${id}" data-peer-id="${id}" ${extra}>
  <div class="dialog-title">
    <div class="user-title"><span class="peer-title" data-peer-id="${id}" data-thread-id="0">
      <span class="peer-title-inner">${name}</span><i>Badge</i>
    </span></div>
  </div>
  <div class="dialog-subtitle"><span class="peer-title" data-peer-id="-900">Private text</span></div>
</a>`

async function setup(rows) {
  await page.setContent(`<style>
    .folders-scrollable, .archive { height: 194px; overflow-y: auto }
    .chatlist-chat { display: block; height: 64px }
    .chatlist { position: relative; margin: 0; padding: 0 }
  </style>
  <div id="column-left">
    <div class="sidebar-slider-item active">
      <div class="active" id="chatlist-container">
        <div id="folders-container">
          <div class="folders-scrollable active tabs-tab" data-filter-id="0" id="folder">
            <div class="chatlist-top"><ul id="rows" class="chatlist virtual-chatlist">${rows}</ul></div>
          </div>
          <div class="folders-scrollable tabs-tab" data-filter-id="3">
            <ul class="chatlist">${row('-10', 'Inactive')}</ul>
          </div>
        </div>
      </div>
      <div id="search-container"><ul class="chatlist">${row('-11', 'Global search result')}</ul></div>
    </div>
  </div>
  <div id="column-center"></div><div id="column-right" inert></div>`)
  await page.addScriptTag({ content: source })
  await page.evaluate(() => {
    window.abortScan = false
    window.presses = []
    document.onclick = e => { window.presses.push(e.target.id) }
  })
}

const list = () => page.evaluate(() => webkGroups(() => window.abortScan))
const open = id => page.evaluate(id => webkOpenGroup(id, () => window.abortScan), id)

try {
  await setup(
    row('42', 'DM') + row('-81', 'Ruby   Camp') + row('-82', 'Forum') +
    row('-83', 'Topic', 'data-thread-id="9"') + row('-84', 'Ad', 'data-sponsored="true"') +
    row('-85', 'Invisible', 'style="display:none"') + row('-81', 'Ruby Camp'),
  )
  await page.evaluate(() => {
    document.querySelector('[data-peer-id="-82"]').insertAdjacentHTML('beforeend', '<i class="dialog-avatar is-forum"></i>')
    document.getElementById('folder').scrollTop = 90
  })
  assert.deepEqual(await list(), {
    status: 'ok',
    groups: [{ id: '-81', title: 'Ruby Camp', uncertain: true }, { id: '-82', title: 'Forum' }],
  })
  assert.equal(await page.locator('#folder').evaluate(e => e.scrollTop), 90)
  assert.deepEqual(await page.evaluate(() => window.presses), [])
  await page.evaluate(() => document.body.classList.add('has-auth-pages'))
  assert.deepEqual(await list(), { status: 'login', groups: [] })
  await page.evaluate(() => {
    document.body.classList.remove('has-auth-pages')
    document.body.insertAdjacentHTML('afterbegin', '<div class="passcode-lock-screen"></div>')
  })
  assert.deepEqual(await list(), { status: 'login', groups: [] })
  assert.equal(await open('-81'), 'unavailable')
  assert.equal(await page.evaluate(() => location.hash), '')

  await setup(row('-12','Group A') + row('-13','Group B') + row('-14','Group C'))
  await page.evaluate(() => {
    const addPhoto = (row, peer, target) => {
      const owner = document.createElement('div')
      owner.className = 'dialog-avatar'
      owner.dataset.peerId = peer
      owner.style.float = 'left'
      const canvas = document.createElement('canvas')
      canvas.className = 'avatar-photo'
      canvas.width = canvas.height = 32
      canvas.getContext('2d').fillRect(0,0,32,32)
      owner.append(canvas)
      const item = document.querySelector('#rows > [data-peer-id="' + row + '"]')
      ;(target ? item.querySelector(target) : item).prepend(owner)
    }
    addPhoto('-12','-12')
    addPhoto('-13','-12') // recycled avatar from the preceding row
    addPhoto('-14','-900','.dialog-subtitle') // nested message sender
  })
  const withPhotos = (await list()).groups
  assert.match(withPhotos[0].avatar, /^data:image\/jpeg;base64,\/9j\//)
  assert.ok(withPhotos[0].avatar.length <= 4096)
  assert.equal(withPhotos[1].avatar, undefined)
  assert.equal(withPhotos[2].avatar, undefined)
  assert.deepEqual(await page.evaluate(() => window.presses), [])

  await setup(row('-12', 'Prototype'))
  await page.evaluate(() => {
    const root = document.getElementById('rows')
    const template = root.firstElementChild
    const folder = document.getElementById('folder')
    let total = 14
    const render = () => {
      const start = Math.floor(folder.scrollTop / 64)
      root.style.height = total * 64 + 'px'
      root.replaceChildren()
      for (let i = start; i < Math.min(total, start + 5); ++i) {
        const node = template.cloneNode(true)
        const id = String(-100 - i)
        node.dataset.peerId = id
        node.href = '#' + id
        node.querySelector('.user-title .peer-title').dataset.peerId = id
        node.querySelector('.peer-title-inner').textContent = 'Group ' + i
        node.style.cssText = 'position:absolute;left:0;right:0;top:' + (i * 64) + 'px'
        root.append(node)
      }
      if (total === 14 && folder.scrollTop + folder.clientHeight === folder.scrollHeight) {
        setTimeout(() => { total = 29; render() }, 420)
      }
    }
    render()
    folder.onscroll = () => {
      if (folder.scrollTop > 100 && folder.scrollTop < 500) {
        root.replaceChildren()
        setTimeout(render, 240)
      } else render()
    }
  })
  const virtual = await list()
  assert.equal(virtual.status, 'ok')
  assert.deepEqual(virtual.groups.map(g => g.title), Array.from({ length: 29 }, (_, i) => 'Group ' + i))
  const idsOnly = await page.evaluate(() => webkGroups(() => window.abortScan, true))
  assert.equal(idsOnly.status, 'ok')
  assert.deepEqual(idsOnly.groups.map(({ id, title }) => [id, title]),
    virtual.groups.map(({ id, title }) => [id, title]))
  assert.ok(idsOnly.groups.every(group => !group.avatar))
  assert.deepEqual(await page.evaluate(() => window.presses), [])
  await page.evaluate(() => setTimeout(() => { window.abortScan = true }, 250))
  assert.deepEqual(await list(), { status: 'cancelled', groups: [] })
  assert.equal(await open('-81'), 'cancelled')

  await setup(row('-12', 'Main'))
  await page.evaluate(archived => {
    document.querySelector('.sidebar-slider-item').classList.remove('active')
    document.querySelector('#column-left').insertAdjacentHTML('afterbegin',
      '<div class="sidebar-slider-item active"><div class="archive scrollable" data-filter-id="1">' +
      '<ul class="chatlist">' + archived + '</ul></div></div>')
  }, row('-13', 'Archived'))
  assert.deepEqual((await list()).groups, [{ id: '-13', title: 'Archived', uncertain: true }])
  await setup(row('-100', 'Wrong title'))
  await page.locator('#rows .user-title .peer-title').evaluate(e => { e.dataset.peerId = '20' })
  assert.deepEqual(await list(), { status: 'partial', groups: [] })
  for (const id of ['7', 7, '-0', '-0123', '-23#', '-8?text=test', '-1e7', '-123xyz']) {
    assert.equal(await open(id), 'unavailable')
  }
  assert.equal(await page.evaluate(() => location.hash), '')

  await setup(row('-101', 'A'))
  await page.evaluate(forum => {
    const center = document.getElementById('column-center')
    const right = document.getElementById('column-right')
    const show = id => {
      document.body.classList.add('is-right-column-shown')
      right.removeAttribute('inert')
      right.innerHTML = '<div class="shared-media-container active">' +
        '<div class="profile-name"><span class="peer-title" data-peer-id="' + id + '" data-thread-id="0">A</span></div></div>'
    }
    const chat = id => {
      center.innerHTML = '<div class="chat active"><div class="topbar"><div id="info" class="chat-info">' +
        '<div class="user-title"><span class="peer-title" data-thread-id="0" data-peer-id="' + id + '">A</span></div>' +
        '</div></div></div>'
      document.getElementById('info').onclick = () => setTimeout(() => show(id), 120)
    }
    window.onhashchange = () => {
      if (location.hash === '#-101') chat('-101')
      if (location.hash === '#-102') setTimeout(() => show('-102'), 180)
      if (location.hash === '#-103') {
        document.body.classList.remove('is-right-column-shown')
        document.getElementById('column-left').insertAdjacentHTML('afterbegin',
          '<div class="topics-container active"><ul class="chatlist">' + forum + '</ul></div>')
        document.querySelector('[data-is-all-chats]').onmousedown = () => chat('-103')
      }
      if (location.hash === '#-104') setTimeout(() => { window.abortScan = true }, 180)
    }
  }, row('-103', 'All messages', 'data-is-all-chats="true"'))
  assert.equal(await open('-101'), 'ok')
  assert.equal(await open('-101'), 'ok')
  assert.equal(await open('-102'), 'ok')
  assert.deepEqual(await page.evaluate(() => window.presses), ['info'])
  assert.equal(await open('-103'), 'ok')
  assert.equal(await open('-104'), 'cancelled')
  assert.deepEqual(await page.evaluate(() => window.presses), ['info', 'info'])
  await setup('')
  const found=await page.evaluate(async rows=>{
    const root=document.getElementById('column-left')
    root.innerHTML='<button class="sidebar-tools-button btn-menu-toggle">Menu</button>'+
      '<div hidden id="contacts-container"><div class="sidebar-header"><button class="sidebar-close-button">Back</button></div>'+
      '<div class="scrollable" style="height:150px;overflow:auto"><div class="chatlist virtual-chatlist">'+rows+'</div></div></div>'
    const toggle=root.querySelector('button'), panel=document.getElementById('contacts-container')
    toggle.onclick=()=>{
      toggle.innerHTML='<div class="btn-menu active"><div class="btn-menu-item"><i class="btn-menu-item-icon tgico-user">C</i></div></div>'
      toggle.querySelector('.btn-menu-item').onclick=e=>{
        e.stopPropagation()
        toggle.textContent='Menu'
        panel.hidden=false
        panel.classList.add('active')
      }
    }
    panel.querySelector('button').onclick=()=>panel.classList.remove('active')
    const clock=Date.now
    let t=100
    Date.now=()=>t
    try {
      const read=()=>webkAddressBook(()=>false,async()=>{t+=150})
      const result=await read()
      const closed=!panel.classList.contains('active')
      document.body.insertAdjacentHTML('beforeend','<div class="passcode-lock-screen">Locked</div>')
      return {result,closed,locked:await read()}
    } finally {Date.now=clock}
  },row('42','One')+row('42','Duplicate')+row('-44','Group')+
    row('45','Wrong peer').replace('class="peer-title" data-peer-id="45"','class="peer-title" data-peer-id="46"')+
    row('51','Thread','data-thread-id="7"')+row('53','Hidden','hidden')+row('55','Last'))
  assert.deepEqual(found,{result:{status:'ok',stage:6,saved:['42','55']},closed:true,locked:{status:'partial',stage:0,saved:[]}})
  for (const [event,ambiguous] of [['click',false],['mousedown',false],['click',true]]) {
    await setup('')
    const scan=await page.evaluate(async ({event,ambiguous,rows})=>{
      const root=document.getElementById('column-left')
      root.innerHTML='<button class="sidebar-tools-button btn-menu-toggle">Menu</button>'+
        '<div hidden id="contacts-container"><div class="sidebar-header"><button class="sidebar-close-button">Back</button></div>'+
        '<div class="scrollable" style="height:150px;overflow:auto"><div class="chatlist virtual-chatlist">'+rows+'</div></div></div>'
      const toggle=root.querySelector('button'), panel=document.getElementById('contacts-container')
      const item=(text,icon='tgico')=>'<div class="btn-menu-item rp-overflow"><span aria-hidden="true" class="btn-menu-item-icon '+icon+'">&#xea57;</span>'+
        '<span class="i18n btn-menu-item-text">'+text+'</span></div>'
      const menu=document.createElement('div')
      menu.className='btn-menu'
      menu.innerHTML=item('Contacts','is-external')+item('Контакты','btn-menu-item-avatar')+
        item('Contacts','')+item('Settings')+item('Контакты')+(ambiguous?item('Contacts'):'')
      menu.hidden=true
      document.body.append(menu)
      const presses=[]
      const show=active=>{
        menu.hidden=!active
        menu.classList.toggle('active',active)
        toggle.setAttribute('aria-expanded',String(active))
      }
      toggle.addEventListener(event,()=>show(menu.hidden))
      Array.from(menu.children).forEach((el,i)=>el.addEventListener(event,()=>{
        presses.push(i)
        show(false)
        panel.hidden=false
        panel.classList.add('active')
      }))
      panel.querySelector('button').addEventListener(event,()=>panel.classList.remove('active'))
      const clock=Date.now
      let t=100
      Date.now=()=>t
      try {
        const result=await webkAddressBook(()=>false,async()=>{t+=150})
        return {result,presses,closed:menu.hidden&&!panel.classList.contains('active')}
      }finally{Date.now=clock}
    },{event,ambiguous,rows:row('42','One')+row('55','Last')})
    assert.deepEqual(scan,ambiguous?
      {result:{status:'partial',stage:7,saved:[]},presses:[],closed:true}:
      {result:{status:'ok',stage:6,saved:['42','55']},presses:[4],closed:true})
  }
  await setup('')
  const portrait=await page.evaluate(()=>{
    document.getElementById('column-center').innerHTML='<div class="chat active"><div class="topbar"><div class="chat-info">'+
      '<div class="user-title"><span class="peer-title" data-peer-id="-7">Chat</span></div>'+
      '<div class="avatar" data-peer-id="-7"><canvas width="50" height="50" class="avatar-photo"></canvas></div></div></div></div>'
    const media=document.querySelector('canvas')
    media.getContext('2d').fillRect(0,0,50,50)
    const exact=webkGroupPortrait('-7')?.startsWith('data:image/jpeg;base64,')===true
    media.parentElement.dataset.peerId='-8'
    return {exact,other:!!webkGroupPortrait('-8'),stale:!!webkGroupPortrait('-7')}
  })
  assert.deepEqual(portrait,{exact:true,other:false,stale:false})
  assert.deepEqual(requests, [])
  console.log('OK: Web K folder, virtual pages, archive, group profile, forum, cancellation, no network')
} finally {
  await browser.close()
}
