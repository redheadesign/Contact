// Offline group profiles, modeled on Web K sharedMedia.tsx, appSearchSuper.ts,
// sortedUserList.ts and dialogElement.ts. No Telegram account or requests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const reader = readFileSync(new URL('../src-tauri/src/webk_roster.js', import.meta.url), 'utf8')
const executablePath = process.env.CHROMIUM || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
const browser = await chromium.launch({ executablePath })
const page = await browser.newPage({ offline: true })
const requests = []
page.on('request', (req) => requests.push(req.url()))

function row(id, name, subtitle = 'last seen recently', extra = '') {
  return `<a class="chatlist-chat" data-peer-id="${id}" ${extra}>
    <div class="dialog-title">
      <div class="user-title"><span class="peer-title" data-peer-id="${id}">
        <span class="peer-title-inner">${name}</span><span>badge</span>
      </span></div><i>Owner</i>
    </div>
    <div class="dialog-subtitle">${subtitle}</div>
  </a>`
}

async function profile({ rows, count = '2 участника, 2 в сети', hidden = false, virtual = false }) {
  await page.setContent(`<style>
    .scrollable-y { height: 190px; overflow-y: auto }
    .search-super-tab-container:not(.active), .hide { display: none }
    .chatlist-chat { display: block; height: 64px }
  </style>
  <body class="is-right-column-shown">
  <div id="column-center">${row('500', 'Message author')}</div>
  <div id="column-right">
    <div class="shared-media-container active">
      <div class="scrollable scrollable-y"><div class="profile-content">
        <div class="profile-name"><span class="peer-title" data-peer-id="-55" data-thread-id="0">Group</span></div>
        <div class="profile-subtitle-status">${count}</div>
        <div class="search-super">
          <div class="search-super-tabs">
            <div class="menu-horizontal-div-item hide">Stories</div>
            <div class="menu-horizontal-div-item active">Files</div>
            <div class="menu-horizontal-div-item ${hidden ? 'hide' : ''}" id="members">Участники</div>
          </div>
          <div class="search-super-tabs-container">
            <div class="search-super-tab-container search-super-container-stories"></div>
            <div class="search-super-tab-container search-super-container-files active">${row('501', 'File sender')}</div>
            <div class="search-super-tab-container search-super-container-members">
              <div class="search-super-content-members">
                <div class="search-super-ghost"><ul class="chatlist">${row('502', 'Stale')}</ul></div>
                <ul class="chatlist ${virtual ? 'virtual-chatlist' : ''}" id="list">${rows}</ul>
              </div>
            </div>
          </div>
        </div>
      </div></div>
    </div>
  </div></body>`)
  await page.addScriptTag({ content: reader })
  await page.evaluate(() => {
    window.touched = []
    window.abortScan = false
    document.body.addEventListener('click', (e) => {
      window.touched.push(e.target.id)
      if (e.target.id !== 'members') throw new Error('Unrelated control clicked')
      document.querySelectorAll('.search-super .active').forEach(el => el.classList.remove('active'))
      e.target.classList.add('active')
      document.querySelector('.search-super-container-members').classList.add('active')
    })
  })
}

async function read(id = '-55') {
  return page.evaluate((id) => webkRoster(id, () => window.abortScan), id)
}

try {
  await profile({ rows: [
    row('1', 'Alice', '@example_one'), row('2', 'Alice'), row('1', 'Duplicate'),
    row('-3', 'Group'), row('0', 'Unknown'), row('5', 'Hidden', '', 'hidden'),
    row('6', 'Wrong title').replace('class="peer-title" data-peer-id="6"', 'class="peer-title" data-peer-id="8"'),
  ].join('') })
  assert.deepEqual(await read(), {
    status: 'ok',
    members: [{ id: '1', name: 'Alice', username: 'example_one' }, { id: '2', name: 'Alice' }],
  })
  assert.deepEqual(await page.evaluate(() => window.touched), ['members'])

  await profile({
    count: '5 members',
    rows: [
      row(1, 'Visible', '<span class="username">@own_name</span><span class="user-bio">Дизайнер. Мой канал — @demo</span>'),
      row(2, 'Status', 'CEO в Example'),
      row(3, 'Hidden', '<span class="bio" hidden>private</span>'),
      row(4, 'Wrong peer', '<span class="bio" data-peer-id="2">other</span>'),
      row(5, 'Bio mention', '<span class="bio"><span class="username">@other</span></span>'),
    ].join(''),
  })
  assert.deepEqual((await read()).members, [
    { id: '1', name: 'Visible', username: 'own_name', bio: 'Дизайнер. Мой канал — @demo' },
    { id: '2', name: 'Status' },
    { id: '3', name: 'Hidden' },
    { id: '4', name: 'Wrong peer' },
    { id: '5', name: 'Bio mention', bio: '@other' },
  ])
  assert.deepEqual(await page.evaluate(() => window.touched), ['members'])

  // Only fully rendered photos from this row's own avatar. Web K often
  // renders a story ring first, followed by a low-resolution preview.
  await profile({
    count: '9 members',
    rows: Array.from({ length: 9 }, (_, i) => row(i + 1, 'Photo ' + (i + 1))).join(''),
  })
  await page.evaluate(() => {
    const make = (cls) => {
      const el = document.createElement('canvas')
      el.width = 120
      el.height = 80
      el.className = cls
      const ctx = el.getContext('2d')
      ctx.fillStyle = '#ff0000'
      ctx.fillRect(0, 0, 120, 80)
      return el
    }
    for (const [i, el] of [...document.querySelectorAll('#list .chatlist-chat')].entries()) {
      const holder = document.createElement('div')
      holder.className = 'avatar avatar-like dialog-avatar has-stories'
      holder.dataset.peerId = i === 3 ? '900' : el.dataset.peerId
      holder.style.cssText = 'float:left;width:42px;height:42px;overflow:hidden'
      el.prepend(holder)
      if (i === 0 || i === 8) {
        const image = new Image()
        image.className = 'avatar-photo'
        image.src = make('').toDataURL()
        // The second image is made available only as its row approaches.
        if (i === 0) setTimeout(() => holder.append(image), 300)
        else document.querySelector('.scrollable-y').addEventListener('scroll', () => {
          if (holder.getBoundingClientRect().top < 200) holder.append(image)
        })
      } else if (i === 1) {
        holder.append(make('avatar-stories-svg'))
      } else if (i === 2) {
        holder.append(make('avatar-photo avatar-photo-thumbnail'))
      } else if (i === 4) {
        el.querySelector('.dialog-subtitle').append(make('avatar-photo'))
      } else if (i === 5) {
        holder.hidden = true
        holder.append(make('avatar-photo'))
      } else if (i === 6) {
        holder.textContent = 'AB'
      } else {
        holder.append(make('avatar-photo'))
      }
    }
  })
  const withPhotos = await read()
  assert.equal(withPhotos.status, 'ok')
  assert.deepEqual(withPhotos.members.filter(m => m.avatar).map(m => m.id), ['1', '8', '9'])
  for (const { avatar } of withPhotos.members.filter(m => m.avatar)) {
    assert.match(avatar, /^data:image\/jpeg;base64,\/9j\//)
    assert.ok(avatar.length <= 4096)
    assert.deepEqual(await page.evaluate(async src => {
      const img = new Image()
      img.src = src
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    }, avatar), [64, 64])
  }
  assert.deepEqual(await page.evaluate(() => window.touched), ['members'])

  await profile({ rows: row(32, 'No access'), count: '1 member' })
  await page.evaluate(() => {
    document.querySelector('#list .chatlist-chat').insertAdjacentHTML('afterbegin',
      '<div class="dialog-avatar" data-peer-id="32"><canvas class="avatar-photo"></canvas></div>')
    const encode = HTMLCanvasElement.prototype.toDataURL
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      if (args[0] === 'image/jpeg') throw new DOMException('Unavailable avatar', 'SecurityError')
      return encode.apply(this, args)
    }
    window.restoreCanvas = () => { HTMLCanvasElement.prototype.toDataURL = encode }
  })
  assert.deepEqual(await read(), {
    status: 'ok', members: [{ id: '32', name: 'No access' }], avatarsLimited: true,
  })
  await page.evaluate(() => window.restoreCanvas())

  await profile({ rows: row(11, 'First') + row(12, 'Second') + row(13, 'Third'), count: '4 members' })
  await page.evaluate((markup) => {
    document.querySelector('.scrollable-y').addEventListener('scroll', () => {
      setTimeout(() => document.getElementById('list').insertAdjacentHTML('beforeend', markup), 380)
    }, { once: true })
  }, row(14, 'Late'))
  assert.deepEqual((await read()).members.map(m => m.id), ['11', '12', '13', '14'])

  await profile({ rows: row(81, 'First'), count: '3 members', virtual: true })
  await page.evaluate((pages) => {
    const list = document.getElementById('list')
    list.style.height = '430px'
    const scroller = document.querySelector('.scrollable-y')
    scroller.addEventListener('scroll', () => {
      list.innerHTML = pages[scroller.scrollTop > 215 ? 1 : 0]
    })
  }, [row(82, 'Second'), row(83, 'Third')])
  assert.deepEqual((await read()).members.map(m => m.id), ['81', '82', '83'])

  await profile({ rows: row(101, 'First') + row(102, 'Second'), count: '3 members' })
  const prepared = await page.evaluate(async () => {
    const [fixed, recycled] = document.querySelectorAll('#list .chatlist-chat')
    const layout = fixed.getClientRects.bind(fixed)
    let checks = 0
    fixed.getClientRects = () => { checks++; return layout() }
    let phase = 0
    const roster = await webkRoster('-55', () => window.abortScan, true, async ms => {
      if (checks && phase++ === 0) recycled.dataset.peerId = '104'
      else if (phase === 2) {
        recycled.dataset.peerId = '103'
        recycled.querySelector('.peer-title').dataset.peerId = '103'
      }
      await new Promise(resolve => setTimeout(resolve, ms))
    })
    return { roster, checks, touched: window.touched }
  })
  assert.deepEqual(prepared, {
    roster: { status: 'ok', members: [{ id: '101' }, { id: '102' }, { id: '103' }] },
    checks: 1, touched: ['members'],
  })

  await profile({ rows: row(20, 'Hidden'), hidden: true })
  assert.deepEqual(await read(), { status: 'hidden', members: [] })
  assert.deepEqual(await page.evaluate(() => window.touched), [])
  assert.deepEqual(await read('55'), { status: 'unavailable', members: [] })

  for (const reason of ['switch', 'lock', 'cancel', 'close']) {
    await profile({ rows: row(20, 'Private'), count: '20 members' })
    await page.evaluate((reason) => {
      setTimeout(() => {
        if (reason === 'switch') document.querySelector('.profile-name .peer-title').dataset.peerId = '-56'
        if (reason === 'lock') document.body.classList.add('deactivated')
        if (reason === 'cancel') window.abortScan = true
        if (reason === 'close') document.body.classList.remove('is-right-column-shown')
      }, 300)
    }, reason)
    assert.deepEqual(await read(), { status: reason === 'cancel' ? 'cancelled' : 'unavailable', members: [] })
  }
  await profile({ rows: row(50, 'Only shown'), count: '2 000 участников' })
  assert.deepEqual(await read(), { status: 'partial', members: [{ id: '50', name: 'Only shown' }] })

  await profile({ rows: '', count: '10 001 members' })
  await page.evaluate(() => {
    document.getElementById('list').innerHTML = Array.from({ length: 10001 }, (_, i) =>
      `<a class="chatlist-chat" data-peer-id="${i + 1}"><div class="user-title"><span class="peer-title">Test</span></div></a>`,
    ).join('')
  })
  const limited = await read()
  assert.equal(limited.status, 'partial')
  assert.equal(limited.members.length, 10000)

  await profile({ rows: '', count: '100 members' })
  await page.clock.install()
  await page.evaluate(() => { window.scan = webkRoster('-55', () => false) })
  await page.clock.runFor(8200)
  assert.deepEqual(await page.evaluate(() => window.scan), { status: 'unavailable', members: [] })
  assert.deepEqual(requests, [])
  console.log('OK: Web K tabs, identity, names, paging, virtualization, restricted lists, lock and cancellation')
} finally {
  await browser.close()
}
