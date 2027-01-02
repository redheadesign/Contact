// Offline replicas of Web K's peerProfile.tsx / rowTsx.tsx / chat/bubbles.ts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'

const reader = ['groups', 'profile'].map(name =>
  readFileSync(new URL('../src-tauri/src/webk_' + name + '.js', import.meta.url), 'utf8')).join('\n') + `
// Standalone clock driver. The production synchronous poll is covered
// separately by webk-bridge.mjs.
async function webkProfile(id, channel, stop, wait, retry, metrics, packs) {
  const steps = webkProfileSteps(id, channel, stop, retry, metrics, packs)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    await (wait ? wait(step.value) : new Promise(resolve => setTimeout(resolve, step.value)))
  }
}`
const executablePath = process.env.CHROMIUM || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
const browser = await chromium.launch({ executablePath })
const page = await browser.newPage({ offline: true })
const requests = []
page.on('request', request => requests.push(request.url()))
const title = id => '<span class="peer-title" data-peer-id="' + id + '" data-thread-id="0">Peer</span>'
const info = body => '<div class="row row-with-icon"><div class="row-title pre-wrap">' +
  body + '</div><div class="row-subtitle">О себе</div></div>'
const personal = '<a class="chatlist-chat personal-channel" data-peer-id="-10"><div class="user-title">' +
  title('-10').replace('Peer', '<span class="peer-title-inner">Design</span><i>Badge</i>') +
  '</div><span class="dialog-subtitle">Not a post</span></a>'
const broadcast = info('Design news') +
  '<div class="row row-with-icon"><div class="row-title">t.me/News_Design</div>' +
  '<div class="row-right">QR</div></div>'
const card = { status: 'ok', id: '42', bio: 'Lead @example', linked: true,
  channelTitle: 'Design', channelId: '-10', channelState: 'available' }
const date = n => new Date((1700000000 + n) * 1000).toISOString()
const post = (n, text, author = '', extra = '', peer = '-10') =>
  '<div class="bubble channel-post ' + extra + '" data-mid="' + n + '" data-timestamp="' + (1700000000 + n) +
  '" data-peer-id="' + peer + '"><div class="bubble-content-wrapper"><div class="bubble-content">' +
  (author ? '<div class="name" data-peer-id="' + author + '">' + title(author) + '</div>' : '') +
  '<div class="message">' + text + '<span class="time">12:42</span><div class="reactions">Reactions</div></div></div></div></div>'

async function setup({ user = personal + info(card.bio), channel = broadcast, messages = '',
  feedClass = 'is-broadcast', atEnd = true, status = '' } = {}) {
  await page.setContent('<style>body{font-size:10px}</style><div id="column-center"></div><div id="column-right"></div>')
  await page.addScriptTag({ content: reader })
  await page.evaluate(({ markup, user, channel, messages, feedClass, atEnd, dm }) => {
    window.abortScan = false
    window.opens = []
    window.addEventListener('click', event => {
      if (!event.target.classList.contains('chat-info')) window.abortScan = true
    }, {once: true})
    window.onhashchange = null
    history.replaceState(null, '', '#initial')
    window.onhashchange = () => {
      const peer = location.hash.slice(1)
      const isUser = peer === '42'
      window.opens.push(peer)
      const center = document.getElementById('column-center')
      const right = document.getElementById('column-right')
      document.body.classList.remove('is-right-column-shown')
      right.replaceChildren()
      center.innerHTML = '<div class="chat active"><div class="topbar"><div class="chat-info">' +
        '<div class="user-title">' + markup[peer] + '</div></div></div>' +
        '<div class="bubbles ' + (atEnd ? 'scrolled-down' : '') + '"><div class="bubbles-inner ' + feedClass + '">' +
        (isUser ? dm : messages) + '<div>End</div></div></div></div>'
      center.querySelector('.chat-info').onclick = () => {
        right.innerHTML = '<div class="shared-media-container active"><div class="profile-content">' +
          '<div class="profile-name">' + markup[peer] + '</div>' +
          (isUser ? user : channel) + '</div></div>'
        document.body.classList.add('is-right-column-shown')
        for (const canvas of right.querySelectorAll('canvas')) canvas.getContext('2d').fillRect(0,0,64,64)
      }
    }
  }, { markup: {42: title('42').replace('Peer', 'Peer' + status), '-10': title('-10')}, user, channel, messages, feedClass, atEnd,
    dm: post(100, 'Private chat', '42', '', '42') })
}

async function read(channel = 'linked', id = '42') {
  await page.evaluate(({channel, id}) => {
    window.pending = webkProfile(id, channel, () => window.abortScan)
  }, { channel, id })
  await page.clock.runFor(28000)
  return page.evaluate(() => window.pending)
}

try {
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  await setup()
  for (const id of ['42#', '42?text=hi', '-42', '042', '0', 42, '4503599627370496'])
    assert.deepEqual(await read(null, id), {status: 'unavailable'})
  for (const ref of ['42', '-01', '#-10', '@a/b', 'https://t.me/News_Design'])
    assert.deepEqual(await read(ref), {status: 'unavailable'})
  assert.deepEqual(await page.evaluate(() => window.opens), [])
  assert.deepEqual(await read(null), card)
  assert.deepEqual(await page.evaluate(() => window.opens), ['42'])
  assert.deepEqual(await read('-11'), card)
  assert.deepEqual(await page.evaluate(() => window.opens), ['42'])

  const picture = cls => '<canvas class="' + cls + '" width="64" height="64"></canvas>'
  const mediaPost = (n, text, extra = '', media = picture('media-photo')) =>
    post(n,text,'42',extra).replace('<div class="message">','<div class="attachment">' + media + '</div><div class="message">')
  const status = '<span class="emoji-status" aria-label="Сбер">' + picture('status-emoji') + '</span>'
  const withAvatar = personal.replace('<div class="user-title">',picture('avatar-photo') + '<div class="user-title">')
  const jpeg = /^data:image\/jpeg;base64,/
  // Use the actual UI marks against the status reader. A matching color
  // alone must never turn a star, dot or an unloaded frame into an employer.
  const component = readFileSync(new URL('../src/CompanyLogo.tsx',import.meta.url),'utf8')
  const shapes = Array.from(component.matchAll(/\bd="(M[^"]+)"/g), match => match[1])
  // Test the same thumbnail reader and logo paths shipped with the UI.
  const bundle = await build({configFile:false,logLevel:'error',build:{
    lib:{entry:fileURLToPath(new URL('../src/statusMark.ts',import.meta.url)),
      name:'statusMark',formats:['iife']},write:false,
  }})
  const js=(Array.isArray(bundle)?bundle[0]:bundle).output.find(chunk=>chunk.type==='chunk')
  await page.addScriptTag({content:js.code})
  shapes.splice(1,0,...await page.evaluate(()=>[statusMark.shieldPath,statusMark.letterPath]))
  const localMarks=await page.evaluate(async paths=>{
    async function read({shape=paths[1],glyph=paths[2],color='#ffdd2d',side=64,scale=1}={}) {
      const box=document.createElement('canvas')
      box.width=box.height=side
      const ctx=box.getContext('2d')
      ctx.fillStyle='white'
      ctx.fillRect(0,0,side,side)
      ctx.setTransform(side/24,0,0,side/24,0,0)
      ctx.fillStyle=color
      ctx.fill(new Path2D(shape))
      ctx.translate(12,11)
      ctx.scale(scale,scale)
      ctx.translate(-12,-11)
      ctx.fillStyle='#171717'
      ctx.fill(new Path2D(glyph))
      return statusMark.statusLogo(box.toDataURL('image/jpeg',.68))
    }
    return Promise.all([read(),read({scale:.72}),read({side:32}),read({glyph:paths[0]}),
      read({glyph:'M10 5H14V10H19V14H14V19H10V14H5V10H10Z'}),
      read({shape:'M0 0H24V24H0Z'}),read({shape:'M12 0A12 12 0 1 1 11.99 0'}),
      read({color:'#009966'}),read({glyph:''}),statusMark.statusLogo('data:image/jpeg;base64,/9j/AAAA'),
      statusMark.statusLogo('https://example.invalid/icon.jpg')])
  },shapes)
  assert.deepEqual(localMarks,['Т-Банк','Т-Банк',...Array(9).fill(undefined)])
  const brands = await page.evaluate(paths=>{
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d')
    const inspect = () => webkStatusBrand(ctx.getImageData(0,0,64,64).data)
    const results = [inspect()]
    ctx.setTransform(2,0,0,2,8,8)
    for (const [bg,indices] of [['#f22616',[0]],['#ffdd2d',[1,2]],['#079c56',[3,4]]]) {
      ctx.clearRect(0,0,24,24)
      ctx.fillStyle = bg
      ctx.fillRect(0,0,24,24)
      results.push(inspect())
      for (const i of indices) {
        ctx.fillStyle = i===1 ? bg : i===2 ? '#171717' : '#fff'
        if (i===3) {
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 2
          ctx.stroke(new Path2D(paths[i]))
        } else ctx.fill(new Path2D(paths[i]),'evenodd')
      }
      results.push(inspect())
    }
    return results
  },shapes)
  assert.deepEqual(brands,[null,'','Альфа-Банк','','Т-Банк','','Сбер'])
  const tiny = await page.evaluate(async paths => {
    const tile = document.createElement('canvas')
    tile.width=tile.height=24
    const ctx = tile.getContext('2d')
    const read = async () => {
      const img = new Image()
      img.src = tile.toDataURL('image/webp',0.8)
      await img.decode()
      let label
      webkPreview(img, frame=>{label=webkStatusBrand(frame);return true})
      return label
    }
    ctx.fillStyle='#079c56'
    ctx.beginPath()
    ctx.arc(12,12,12,0,Math.PI*2)
    ctx.fill()
    ctx.fillStyle = ctx.strokeStyle = '#fff'
    ctx.lineWidth=2
    ctx.stroke(new Path2D(paths[3]))
    const ringOnly=await read()
    ctx.fill(new Path2D(paths[4]))
    const logo=await read()
    ctx.fillStyle='#079c56'
    ctx.fillRect(0,0,24,24)
    ctx.fillStyle='#fff'
    ctx.fill(new Path2D('M5 11l2-2 4 4 6-7 2 2-8 9z'))
    return [ringOnly, logo, await read()]
  },shapes)
  assert.deepEqual(tiny,['','Сбер',''])
  await setup({status,user:withAvatar,messages:mediaPost(2,'Text')+mediaPost(3,'')+
    mediaPost(4,'Forwarded','forwarded')+mediaPost(5,'Hidden','no-forwards')})
  const previews = await read()
  assert.equal(previews.statusLabel,'Сбер')
  assert.match(previews.statusIcon,jpeg)
  assert.match(previews.channelAvatar,jpeg)
  assert.deepEqual(previews.channelPosts.map(p=>[p.text,p.authored]),[['',false],['Text',true]])
  for (const p of previews.channelPosts) assert.match(p.thumbnail,jpeg)
  await setup({status:status.replace('class="emoji-status"', 'class="emoji-status" data-peer-id="101"'),
    user:withAvatar.replace('<canvas','<canvas data-peer-id="-11"'),
    messages:mediaPost(2,'Text','','<div class="webpage">' + picture('media-photo') + '</div>') +
      mediaPost(3,'Other','','<div data-peer-id="-11">' + picture('media-photo') + '</div>')})
  const foreign = await read()
  assert.equal(foreign.statusIcon,undefined)
  assert.equal(foreign.statusLabel,undefined)
  assert.equal(foreign.channelAvatar,undefined)
  assert.equal(foreign.channelPosts.length,2)
  assert.ok(foreign.channelPosts.every(p=>!p.thumbnail))
  await setup({status,user:withAvatar})
  const profileOnly = await read(null)
  assert.equal(profileOnly.channelAvatar,undefined)
  assert.equal(profileOnly.channelPosts,undefined)
  assert.deepEqual(await page.evaluate(() => window.opens), ['42'])

  // Use two IDs which round to the same JS Number. A profile and its own
  // status must both match before consuming or dismissing the popup.
  const doc = '5926048179931251887'
  async function pack(caseName, channel=null) {
    const inline = caseName === 'inline' ? ' data-sticker-set-title="Design Team"' : ''
    const first = caseName.endsWith('Frame') ? '' : picture('status-emoji')
    const qr = '<div class="row row-with-icon"><div class="row-title">@sample</div>' +
      '<div class="row-subtitle">User</div><div class="row-right"><button>QR</button></div></div>'
    await setup({user:caseName.endsWith('Route') ? info('Other @name')+qr : undefined,
      status:'<span class="emoji-status clickable" data-doc-id="' + doc +
      '" style="display:inline-block;width:28px;height:28px" data-sticker-emoji="⭐"' + inline + '>' + first + '</span>',messages:post(1,'News')})
    await page.evaluate(({caseName,doc,channel})=>{
      window.actions=[]
      const right=document.querySelector('#column-right')
      if (caseName==='self') new MutationObserver(()=>{
        right.querySelector('.profile-content')?.classList.add('is-me')
      }).observe(right,{childList:true})
      right.onclick=event=>{
        if (!event.target.classList.contains('emoji-status')) return
        window.actions.push('status')
        if (caseName==='nothing') return
        if (caseName.endsWith('Route'))
          history.replaceState(null,'',caseName==='aliasRoute' ? '#@Sample' : '#@name')
        if (caseName==='transition') {
          const heading = right.querySelector('.profile-name')
          heading.hidden=true
          setTimeout(()=>{heading.hidden=false},270)
        }
        const dialog=document.createElement('div')
        dialog.className='popup active popup-premium'
        const image=caseName==='otherDoc' ? '5926048179931251886' : doc
        const peer=caseName==='otherUser' ? '43' : '42'
        const sets=caseName==='none' ? '' : caseName==='many' ? '<a href="#">A</a><a href="#">B</a>' :
          caseName==='url' ? '<a href="https://invalid.test">Link</a>' : '<a href="#">Сбер Design</a>'
        dialog.innerHTML='<div class="popup-container"><div class="premium-promo-tab">' +
          '<div class="popup-header"><button class="popup-close">Close</button></div><div class="popup-body">' +
          '<div class="popup-premium-header-image-container is-emoji-status" data-doc-id="'+image+'"></div>' +
          '<div class="popup-premium-heading-text-container"><h3 data-popup-title>' +
          '<span class="peer-title" data-peer-id="'+peer+'">User</span> uses '+sets+'</h3></div>' +
          '<button>Subscribe</button></div></div></div>'
        if(caseName==='gift'){
          dialog.className='popup active popup-star-gift-info'
          dialog.innerHTML='<div class="popup-container"><div class="popup-star-gift-info-container is-collectible">' +
            '<div class="popup-star-gift-info-header"><span data-doc-id="'+doc+'">Star</span></div>' +
            '<button class="popup-star-gift-info-close">Close</button><button>Buy</button></div></div>'
        }
        const paint=node=>{
          const icon=document.createElement('canvas')
          icon.width=icon.height=64
          icon.getContext('2d').fillRect(0,0,64,64)
          node.append(icon)
        }
        if(caseName==='largeFrame'||caseName==='foreignFrame'){
          const target=dialog.querySelector('.is-emoji-status')
          if(caseName==='foreignFrame') target.innerHTML='<span data-doc-id="123"></span>'
          paint(target.firstElementChild||target)
        }
        dialog.onclick=e=>{
          e.preventDefault()
          window.actions.push(e.target.innerText)
          if(caseName==='lateFrame')setTimeout(()=>paint(event.target),290)
          if(caseName==='changedFrame')setTimeout(()=>{
            event.target.dataset.docId='1'
            paint(event.target)
          },290)
          if (e.target.innerText==='Close') setTimeout(()=>dialog.remove(),180)
        }
        setTimeout(()=>{
          document.body.append(dialog)
          if (caseName==='limited') dialog.firstElementChild.insertAdjacentHTML('beforeend','<div class="popup-description">FLOOD_WAIT</div>')
          if (caseName==='changed') event.target.dataset.docId='1'
          if (caseName==='cancel') window.abortScan=true
          if (caseName==='nested') document.body.insertAdjacentHTML('beforeend','<div class="popup-container">Action</div>')
        },180)
      }
      window.pending=webkProfile('42',channel,()=>window.abortScan,undefined,true,undefined,caseName!=='visible')
    },{caseName,doc,channel})
    await page.clock.runFor(19000)
    return page.evaluate(async()=>({data:await window.pending,actions:window.actions,opens:window.opens}))
  }
  const details=await pack('normal','linked')
  assert.deepEqual(details.actions,['status','Close'])
  assert.deepEqual(details.opens,['42','-10'])
  assert.equal(details.data.statusDocId,doc)
  assert.equal(details.data.statusPackTitle,'Сбер Design')
  assert.equal(details.data.channelPosts[0].text,'News')
  const inline=await pack('inline')
  assert.deepEqual(inline.actions,[])
  assert.equal(inline.data.statusPackTitle,'Design Team')
  for (const kind of ['aliasRoute','transition']) {
    const {actions,data}=await pack(kind)
    assert.deepEqual(actions,['status','Close'])
    assert.equal(data.statusPackTitle,'Сбер Design')
  }
  const foreignRoute = await pack('otherRoute')
  assert.deepEqual(foreignRoute.actions,['status'])
  assert.equal(foreignRoute.data.statusPackTitle,undefined)
  for (const kind of ['largeFrame','lateFrame','foreignFrame','blankFrame','changedFrame']) {
    const {data,actions}=await pack(kind)
    assert.deepEqual(actions,['status','Close'])
    if(kind==='changedFrame') {
      assert.deepEqual(data,{status:'unavailable',issue:'changed'})
      continue
    }
    assert.equal(data.statusPackTitle,'Сбер Design')
    if(kind==='largeFrame'||kind==='lateFrame') assert.match(data.statusIcon,jpeg)
    else assert.equal(data.statusIcon,undefined)
  }
  for (const kind of ['visible','self','nothing','none','many','url','gift']){
    const {data,actions,opens}=await pack(kind)
    assert.deepEqual(actions,['visible','self'].includes(kind)?[]:kind==='nothing'?['status']:['status','Close'],kind)
    assert.deepEqual(opens,['42'])
    assert.equal(data.status,'ok',kind)
    assert.equal(data.statusPackTitle,undefined,kind)
    assert.equal(data.statusGift,kind==='gift'?true:undefined,kind)
  }
  for (const kind of ['otherDoc','otherUser','nested','changed','limited','cancel']){
    const {data,actions,opens}=await pack(kind,'linked')
    assert.deepEqual(actions,['status'],kind)
    assert.deepEqual(opens,['42'])
    assert.equal(data.status,kind==='limited'?'limited':kind==='cancel'?'cancelled':'dialog',kind)
    assert.equal(data.statusPackTitle,undefined,kind)
  }

  const resolvedRow = '<div class="row row-with-icon row-clickable hover-danger-effect">' +
    '<div class="row-icon"></div><div class="row-title danger">Action</div></div>'
  async function measured(user) {
    await setup({user})
    await page.evaluate(() => {
      window.metrics = {}
      window.pending = webkProfile('42',null,() => window.abortScan,undefined,true,window.metrics)
    })
    await page.clock.runFor(6500)
    return page.evaluate(async () => ({result: await window.pending, metrics: window.metrics}))
  }
  const fast = await measured(resolvedRow)
  assert.equal(fast.metrics.complete,true)
  assert.ok(fast.metrics.settle>=420 && fast.metrics.settle<750)
  assert.deepEqual(fast.result,{status:'ok',id:'42',bio:'',channelState:'unknown'})
  for (const slow of [
    '<div hidden>'+resolvedRow+'</div>',
    '<div class="search-super">'+resolvedRow+'</div>',
    '<div data-peer-id="91">'+resolvedRow+'</div>',
    '<div class="row-title danger">Unrelated</div>',
    resolvedRow+'<div class="personal-channel-name">Loading</div>',
  ]) {
    const observed=await measured(slow)
    assert.ok(!observed.metrics.complete && observed.metrics.settle>=4200)
  }
  const full = await measured(personal+resolvedRow+info(card.bio))
  assert.deepEqual(full.result,card)
  assert.equal(full.metrics.complete,true)
  // Under load Web K can expose a username seconds before the bio
  // and a broadcast header long before its last post is rendered.
  await setup({user:''})
  await page.evaluate(({body,post})=>{
    setTimeout(()=>document.querySelector('.profile-content').insertAdjacentHTML('beforeend',body),2850)
    const open=window.onhashchange
    window.onhashchange=()=>{
      open()
      if(location.hash==='#-10')setTimeout(()=>{
        document.querySelector('.bubbles-inner').insertAdjacentHTML('beforeend',post)
      },2200)
    }
  },{body:info(card.bio)+personal+resolvedRow,post:post(4,'Late post','42')})
  assert.deepEqual(await read(),{...card,channel:'@News_Design',channelBio:'Design news',
    channelPosts:[{text:'Late post',date:date(4),authored:true}]})
  // A rendered bubble can have nothing but a clock for several seconds.
  await setup({messages:post(4,'','42')})
  await page.evaluate(()=>{
    const open=window.onhashchange
    window.onhashchange=()=>{
      open()
      if(location.hash==='#-10')setTimeout(()=>{
        document.querySelector('.bubble .message').prepend('Late body')
      },2100)
    }
  })
  assert.equal((await read()).channelPosts[0].text,'Late body')
  // Edits can replace an already visible post without changing its length.
  await setup({messages:post(1,'One')+post(2,'Two')+post(3,'Old')})
  await page.evaluate(()=>{
    const open=window.onhashchange
    window.onhashchange=()=>{
      open()
      if(location.hash!=='#-10')return
      const edit=text=>{document.querySelector('.bubble[data-mid="3"] .message').firstChild.nodeValue=text}
      setTimeout(()=>edit('New'),300)
      setTimeout(()=>edit('End'),530)
    }
  })
  assert.equal((await read()).channelPosts[0].text,'End')
  // Web K can hydrate the timestamp after the body. An undated shell
  // must not cause the channel to be counted as ready and then discarded.
  await setup({messages:post(4,'Dated').replace('1700000004','0')})
  await page.evaluate(()=>{
    const open=window.onhashchange
    window.onhashchange=()=>{
      open()
      if(location.hash==='#-10')setTimeout(()=>{
        document.querySelector('.bubble').dataset.timestamp='1700000004'
      },2100)
    }
  })
  assert.equal((await read()).channelPosts[0].text,'Dated')
  await setup({messages:post(2,'Two')+post(3,'Three')+post(4,'Four')+
    post(5,'Hidden').replace('class="bubble channel-post','hidden class="bubble channel-post')+
    post(6,'Transparent').replace('class="bubble channel-post','style="opacity:0" class="bubble channel-post')+
    post(7,'Thread').replace('data-mid=','data-thread-id="13" data-mid=')})
  await page.addStyleTag({content:'.bubble[data-mid="2"]{position:absolute;top:-35px}'})
  assert.deepEqual((await read()).channelPosts.map(p=>p.text),['Four','Three','Two'])
  await setup({messages:post(3,'Wrong feed')})
  await page.evaluate(()=>{
    const open=window.onhashchange
    window.onhashchange=()=>{
      open()
      if(location.hash==='#-10'){
        const area=document.querySelector('.bubbles-inner')
        area.after(area.cloneNode(true))
      }
    }
  })
  assert.equal((await read()).channelState,'unknown')
  await setup({user:''})
  await page.evaluate(()=>setTimeout(()=>{window.abortScan=true},2200))
  assert.deepEqual(await read(null),{status:'cancelled'})

  await setup({user:
    '<div class="search-super">' + info('Other bio') + '</div>' +
    '<div data-peer-id="100">' + info('Another peer') + '</div>' +
    '<div hidden>' + info('Hidden') + '</div><div class="row-title pre-wrap">Other note</div>' +
    info('Мой канал @other')})
  assert.deepEqual(await read(), {status:'ok',id:'42',bio:'Мой канал @other',channelState:'none'})
  assert.deepEqual(await page.evaluate(() => window.opens), ['42'])
  await setup({user:personal.replace('data-peer-id="-10"', 'data-peer-id="-11"')})
  assert.deepEqual(await read(), {status:'ok',id:'42',bio:'',channelState:'unknown'})
  assert.deepEqual(await page.evaluate(() => window.opens), ['42'])

  const qr = handle => '<div class="row row-with-icon"><div class="row-title">'+handle+'</div>'+
    '<div class="row-subtitle">Имя пользователя</div><div class="row-right"><button>QR</button></div></div>'
  await setup({user:info('@unrelated') + qr('public_person')})
  assert.equal((await read()).username, '@public_person')
  for(const rows of [qr('not?a=link'),qr('two_users')+qr('ambiguous'),'<div data-peer-id="71">'+qr('wrong_user')+'</div>']) {
    await setup({user:info('@unrelated') + rows})
    assert.equal((await read()).username, undefined)
  }
  // The bio can arrive before Web K fills the linked-channel placeholder.
  await setup({user:info(card.bio)+'<div class="personal-channel"></div>'})
  await page.evaluate(personal => {
    setTimeout(() => {document.querySelector('.personal-channel').outerHTML = personal}, 1100)
  },personal)
  assert.deepEqual(await read(), {...card,channel:'@News_Design',channelBio:'Design news',channelPosts:[]})
  assert.deepEqual(await page.evaluate(() => window.opens), ['42','-10'])

  await setup({messages: [
    post(1,'Old'), post(3,'Anonymous<span style="display:none">Hidden</span>'), post(2,'Guest','58'), post(4,'My<br>work','42'),
    post(5,'Forward','42','forwarded'), post(6,'Ad','','is-sponsored'), post(7,'Protected','','no-forwards'),
    post(8,'Unrelated','42','','-11'), post(9,'<span class="spoiler">Spoiler</span>','42'),
    post(10,'Old repost<span class="bubble-name-forwarded">Header</span>','42'),
    post(11,'Reply','42','is-reply'), post(12,'Ephemeral','42','is-ephemeral'),
    post(13,'<span class="spoiler-text">Concealed</span>','42'),
    post(14,'Masked forward','42').replace('class="name" data-peer-id="42"', 'class="name"'),
  ].join('')})
  const expected = { ...card, channel:'@News_Design',channelBio:'Design news',channelPosts:[
    {text:'My\nwork', date:date(4), authored:true}, {text:'Anonymous', date:date(3), authored:false},
    {text:'Guest', date:date(2), authored:false},
  ] }
  assert.deepEqual(await read(), expected)
  assert.deepEqual(await page.evaluate(() => window.opens), ['42','-10'])
  assert.deepEqual(await read('-10'), expected)
  assert.deepEqual(await read('@news_design'), expected)
  assert.deepEqual(await read('@wrong'), card)
  await setup({feedClass:'is-chat', messages:post(1,'Not a channel')})
  assert.deepEqual(await read(), {...card,channelState:'unknown'})
  const ids = post(17, 'Post').replace('data-mid="17"', 'data-mid="4294967313"')
  await setup({messages:ids})
  assert.equal((await read()).channelPosts[0].serverId,17)
  for(const mid of ['4294967296','4294967313.1','8589934593','6442450944','429496731x']) {
    await setup({messages:ids.replace('4294967313',mid)})
    assert.equal((await read()).channelPosts[0].serverId,undefined)
  }
  await setup({atEnd:false, messages:post(1,'Old history')})
  assert.deepEqual(await read(), {...expected,channelPosts:[]})
  await setup({messages:post(2,'💬'.repeat(510),'42')})
  assert.deepEqual((await read()).channelPosts, [{text:'💬'.repeat(500),date:date(2),authored:false}])

  for (const [action, status] of Object.entries({
    locked:'login', flood:'limited', cancel:'cancelled', changed:'unavailable', switch:'unavailable',
  })) {
    await setup()
    await page.evaluate(action => {
      setTimeout(() => {
        if (action === 'locked') document.body.classList.add('deactivated')
        if (action === 'cancel') window.abortScan = true
        if (action === 'changed') document.querySelector('.profile-name .peer-title').dataset.peerId = '43'
        if (action === 'switch') document.querySelector('.topbar .peer-title').dataset.peerId = '43'
        if (action === 'flood') document.body.insertAdjacentHTML('beforeend',
          '<div class="toasts-container"><div class="toast is-visible">Too many attempts.</div></div>')
      }, 510)
    }, action)
    assert.deepEqual(await read(), status==='unavailable' ? {status,issue:'changed'} : {status})
    assert.deepEqual(await page.evaluate(() => window.opens), ['42'])
  }
  for (const stuck of [false,true]) {
    await setup()
    await page.evaluate(stuck => {
      const open = window.onhashchange
      window.reopened = 0
      window.onhashchange = () => {
        open()
        document.body.classList.add('is-right-column-shown')
        document.getElementById('column-right').innerHTML = '<div class="shared-media-container active"><div class="profile-content"><div class="profile-name"><b class="peer-title" data-peer-id="43">Other</b></div></div></div>'
        const info=document.querySelector('.chat-info')
        const show=info.onclick
        info.onclick=()=>{window.reopened++;if(!stuck)show()}
      }
    },stuck)
    assert.deepEqual(await read(null),stuck?{status:'unavailable',issue:'panel'}:card)
    assert.equal(await page.evaluate(()=>window.reopened),1)
  }
  await setup()
  await page.evaluate(()=>{window.onhashchange=null})
  const missing = async retry=>{
    await page.evaluate(retry=>{window.pending=webkProfile('42','linked',()=>false,undefined,retry)},retry)
    await page.clock.runFor(retry?13000:2700)
    return page.evaluate(()=>window.pending)
  }
  assert.deepEqual(await missing(false),{status:'deferred'})
  assert.deepEqual(await missing(true),{status:'unavailable',issue:'peer'})
  await setup()
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div class="popup-container">Action</div>'))
  assert.deepEqual(await read(),{status:'dialog'})
  assert.deepEqual(requests, [])
  console.log('OK: Web K profile identity, channel scope, visible posts, limits, cancellation and no network')
} finally {
  await browser.close()
}
