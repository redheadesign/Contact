// Run after npm run build, with node tests/desktop-flow.mjs.
// Chromium only. Every Tauri call stays inside this page and all data is synthetic.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { exerciseBattery } from './battery-flow.mjs'
import { exerciseAssistant } from './assistant-flow.mjs'
import { exerciseSummary } from './summary-flow.mjs'
import { exerciseProfiles } from './profile-flow.mjs'
import { exerciseSharedChats } from './shared-chat-flow.mjs'
import { checkEmptyArt, exerciseMotion } from './motion-flow.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const outDir = process.env.CONTACT_TEST_DIST || 'dist'
assert.ok(existsSync(join(root, outDir, 'index.html')), 'Сначала выполните npm run build')
const localChrome = join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-win64/chrome-headless-shell.exe',
)
const executablePath =
  process.env.CHROMIUM ||
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (existsSync(localChrome) ? localChrome : undefined)

function installBridge(releaseVersion) {
  const people = [
    { id: '1001', name: 'Алёна Примерова', username: 'test_alena' },
    { id: '1002', name: 'Лев Тестов', username: 'test_lev', snippet: 'Ищем дизайнера для демо' },
    { id: '1003', name: 'Ева Тестова', username: 'test_eva', snippet: 'Ищем дизайнера в команду' },
  ]
  const roster = people.map(({ id, name, username }) => ({ id, name, username }))
  const state = (window.fixture = {
    data: { contacts: [], deleted: {} },
    exports: [],
    cancelled: [],
    failures: [],
    pending: null,
    questions: [],
    batches: [],
    stopped: [],
    connected: false,
    configured: false,
    setups: 0,
    logins: 0,
    webOpens: 0,
    webBackground: 0,
    webVisible: false,
    webLoading: 0,
    webPages: [],
    webLogin: false,
    webCancel: 0,
    webUnavailable: false,
    profiles: 0,
    searches: [],
    opened: [],
    restricted: false,
    offline: false,
    updateChecks: 0,
    auto: true,
    installs: [],
    idleChecks: 0,
    inTray: false,
  })
  function invalid(event) {
    state.failures.push(event)
    throw new Error('Неожиданный вызов: ' + event)
  }
  function telegram({ op, args }) {
    switch (op) {
      case 'start':
        if (!state.configured || Object.keys(args).length) return invalid('exposed credentials')
        state.logins++
        return { state: 'qr', link: 'https://example.invalid/mock-qr' }
      case 'logout':
      case 'close':
        state.connected = false
        return { state: 'idle' }
      case 'status':
        return { state: state.connected ? 'ready' : 'password' }
      case 'password':
        if (args.password !== 'fixture-telegram') return invalid('mock login')
        state.connected = true
        return { state: 'ready' }
      case 'groups':
        return [
          { id: '-1001', title: 'Тестовый форум' },
          { id: '-1002', title: 'Другая группа' },
          { id: '-1003', title: 'Скрытый состав' },
          { id: '-1004', title: 'Без доступа' },
        ]
      case 'search':
        state.searches.push(args)
        if (args.query === 'Поздний ответ') {
          return new Promise((resolve) => {
            state.finishSearch = () => resolve({ items: [roster[2]], next: '', limited: false })
          })
        }
        if (args.mode === 'members' && args.query === '') {
          if (state.offline) throw new Error('Временно нет сети')
          if (args.chatId === '-1004' || state.restricted)
            return { items: [], access: 'denied', limited: true, next: '' }
          if (args.chatId === '-1003')
            return { items: [roster[2]], access: 'hidden', limited: true, next: '' }
          if (args.chatId === '-1002') return { items: [roster[0]], next: '', limited: false }
          if (args.chatId === '-1001' && args.cursor === '')
            return { items: roster.slice(0, 2), next: '40', limited: true }
          if (args.chatId === '-1001' && args.cursor === '40')
            return { items: roster.slice(1), next: '', limited: false }
        }
        if (args.chatId !== '-1001') return invalid('wrong chat')
        if (args.mode === 'members' && args.query === 'Алёна') {
          return { items: [people[0]], next: '', limited: false }
        }
        if (args.mode === 'messages' && args.query === 'Ищем дизайнера') {
          return { items: people.slice(1), next: '', limited: false }
        }
        return invalid('search')
      case 'profile': {
        if (args.userId !== '1001') return invalid('unexpected profile')
        const bio = ++state.profiles === 1 ? 'CTO в Макет' : 'CEO в Обновлено'
        return { ...people[0], bio, channel: 'test_ideas', channelState: 'available' }
      }
      default:
        return invalid('telegram.' + op)
    }
  }
  window.isTauri = true
  window.__TAURI_INTERNALS__ = {
    async invoke(cmd, payload = {}) {
      const args = structuredClone(payload)
      switch (cmd) {
        case 'codex_lookup':
          state.lookups.push(args)
          return {company:'Т-Банк',url:'https://example.org/team',evidence:'Указано в портфолио'}
        case 'open_professional_source':
          state.source=args.url
          return
        case 'codex_models':
          return [{id:'demo-a',name:'Model A',efforts:['low','high']},{id:'demo-b',name:'Model B',efforts:[]}]
        case 'codex_status':
          return !state.missingCodex
        case 'codex_ask':
          state.questions.push(args)
          if (state.stall) return new Promise(resolve => { state.resume = resolve })
          return {company:'Т-Банк',role:args.previous ? 'Рекрутер' : 'Продуктовый дизайнер',
            goal:args.previous ? 'people' : 'job', group:'', terms:[], advice:'Уточните, какая команда сейчас нанимает дизайнеров.'}
        case 'codex_analyze': {
          if (!state.consent) return invalid('analysis without consent')
          state.batches.push(args)
          const {companies, roles, people} = args.batch
          const rows = people.map(({id, fragments}) => {
            const fragment = fragments.find(item => item.source === 'bio')
            const company = companies.findIndex(s => fragment?.text.includes(s)) + 1
            const role = roles.findIndex(s => fragment?.text.includes(s)) + 1
            return [id, company ? 1 : 0, company, role,
              company ? [fragment.id] : [], role ? [fragment.id] : []]
          })
          if (state.pauseBatch) await new Promise(resolve => { state.resumeBatch = resolve })
          return {rows}
        }
        case 'codex_cancel':
          state.stopped.push(args.kind)
          if (args.kind === 'ask') {
            state.resume?.(null)
            state.stall = false
          } else if (args.kind === 'analyze') {
            state.pauseBatch = false
            state.resumeBatch?.()
          } else return invalid('unscoped cancellation')
          return
        case 'store_lock':
          return null
        case 'store_open':
          if (!args.password) return { locked: true, protected: true }
          if (args.password !== 'fixture-vault') return invalid('mock vault')
          return {
            locked: false,
            data: structuredClone(state.data),
            protected: true,
            telegramConfigured: state.configured,
            executable: 'fixture.exe',
            updates: {
              version: location.hash === '#manual' ? releaseVersion : '0.4.0',
              automatic: location.hash === '#manual' ? false : state.auto,
              debug: location.hash.startsWith('#debug'),
              unattended: location.hash === '#debug-on',
            },
          }
        case 'update_check':
          return ++state.updateChecks === 1 && location.hash !== '#manual' ? releaseVersion : null
        case 'update_automatic':
          state.auto = args.enabled
          return
        case 'update_idle':
          state.idleChecks++
          return state.inTray
        case 'update_install':
          if (args.background) {
            if (!state.inTray || location.hash !== '#debug-on') return invalid('unattended install')
            state.installs.push('background:' + args.version)
            return
          }
          state.installs.push(args.version)
          throw new Error('Проверка подписи не пройдена')
        case 'telegram_configure':
          if (args.apiId !== 42 || args.apiHash !== '0'.repeat(32))
            return invalid('mock credentials')
          state.configured = true
          state.setups++
          return
        case 'telegram_forget':
          state.configured = false
          return
        case 'store_save':
          if ('api' in args.data || JSON.stringify(args.data).includes('0'.repeat(32)))
            return invalid('credentials in UI data')
          state.data = args.data
          return null
        case 'telegram':
          if (location.hash === '#manual') return invalid('unexpected TDLib call')
          return structuredClone(await telegram(args))
        case 'telegram_web_background':
          if (Object.keys(args).length) return invalid('unexpected Web session payload')
          state.webBackground++
          if (state.webUnavailable) throw new Error('Окно Telegram Web недоступно.')
          state.webVisible = false
          return null
        case 'telegram_web_status':
          if (state.webLoading > 0) {
            state.webLoading--
            return 'loading'
          }
          return state.webLogin ? 'ready' : 'login'
        case 'telegram_web_hide':
          state.webVisible = false
          return null
        case 'telegram_web':
          if (Object.keys(args).length) return invalid('unexpected Web login payload')
          state.webOpens++
          if (state.webUnavailable) throw new Error('Окно Telegram Web недоступно.')
          state.webVisible = true
          return null
        case 'telegram_web_groups':
          if (state.webVisible) return invalid('visible chat scan')
          if (!state.webLogin) return { state: 'login', groups: [] }
          return {
            state: 'ready',
            groups: [
              { id: '-71', title: 'Закрытый форум', avatar: state.chatPhoto },
              { id: '-73', title: 'Дизайн' },
              { id: '-77', title: 'Лишняя группа', avatar: state.chatPhoto },
              { id: '-89', title: 'Скрытый состав', uncertain: true },
            ],
          }
        case 'telegram_web_members':
          if (state.webVisible) return invalid('visible roster scan')
          state.webPages.push(args.groupId)
          if (state.webPaused) await new Promise(resolve => { state.resumeWeb = resolve })
          switch (args.groupId) {
            case '-71': return { items: [
              { id: '36', name: 'Ирина Демо', username: '', avatar: state.photo },
              { id: '48', name: 'Егор Тестов', username: '' },
            ], limited: false }
            case '-73': return { items: [
              { id: '36', name: 'Ирина Демо', username: 'test_ira' },
              { id: '49', name: 'Лиза Пример', username: 'test_liza', bio: 'Аналитик в Т-Банке' },
            ], limited: true }
            case '-89': return { items: [], access: 'hidden', limited: true }
            default: return invalid('unselected Web group')
          }
        case 'telegram_web_person':
          state.opened.push('web:' + args.id)
          return null
        case 'telegram_web_group':
          state.opened.push('group:' + args.id)
          return null
        case 'telegram_web_cancel':
          state.webCancel++
          return null
        case 'link':
          state.opened.push(args.target)
          return null
        case 'choose_folder':
          return 'C:/Fixture/JSON'
        case 'export_json':
          state.exports.push(args)
          return 'fixture.json'
        case 'queue_poll': {
          const item = state.pending
          state.pending = null
          return item
        }
        case 'queue_cancel':
          state.cancelled.push(args.id)
          return null
        case 'approve_analysis':
          state.summary = args
          return null
        default:
          return invalid(cmd)
      }
    },
  }
}

async function snapshot(page, label) {
  const dir = process.env.CONTACT_TEST_SCREENS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({
    path: join(dir, label + '.png'),
    animations: 'disabled',
    fullPage: false,
  })
}

async function exerciseWeb(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Подключить Telegram').click()
  await button('Войти по QR-коду').waitFor()
  assert.equal(await page.getByLabel(/^API (ID|Hash)$/).count(), 0)
  assert.equal(await page.evaluate(() => window.fixture.webOpens), 0)
  await snapshot(page, 'telegram-web')
  await page.evaluate(() => {
    window.fixture.webUnavailable = true
  })
  await button('Войти по QR-коду').click()
  await button('Открыть в браузере').waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.opened), [])
  await button('Открыть в браузере').click()
  assert.deepEqual(await page.evaluate(() => window.fixture.opened), ['telegram-web'])
  await page.evaluate(() => {
    window.fixture.webUnavailable = false
  })
  await button('Картотека').click()
  await button('Подключить Telegram').click()
  await button('Войти по QR-коду').click()
  await page.waitForFunction(() => window.fixture.webOpens === 1 && window.fixture.webVisible)
  assert.equal(await page.getByLabel(/^API (ID|Hash)$/).count(), 0)
  assert.deepEqual(await page.evaluate(() => window.fixture.data.contacts), [])
  await page.locator('.pane-tg').getByRole('button', { name: 'Добавить контакт' }).click()
  await page.waitForFunction(() => !window.fixture.webVisible)
  const editor = page.getByRole('region', { name: 'Новый контакт' })
  await editor.getByRole('textbox', { name: 'Имя', exact: true }).fill('Ольга Примерова')
  const username = 'test_person_customer_engineer_01'
  await editor.getByRole('textbox', { name: 'Telegram', exact: true }).fill('https://t.me/' + username)
  const permission = editor.getByRole('checkbox', { name: /выгрузку.*JSON/ })
  assert.equal(await permission.isChecked(), false)
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await editor.waitFor({ state: 'hidden' })
  const state = await page.evaluate(() => window.fixture)
  assert.equal(state.data.contacts.length, 1)
  const [card] = state.data.contacts
  assert.equal(card.name, 'Ольга Примерова')
  assert.equal(card.telegram, '@' + username)
  assert.equal(card.exportable, false)
  assert.deepEqual([state.setups, state.logins, state.profiles], [0, 0, 0])
  assert.equal(state.configured, false)
  assert.deepEqual(state.opened, ['telegram-web'])
  assert.deepEqual(state.exports, [])
  assert.deepEqual(state.failures, [])
  console.log('OK: Telegram Web без ключей, запасной браузер и ручное сохранение без экспорта')
}

async function exerciseWebGroups(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const check = name => page.getByRole('checkbox', { name: 'Выбрать ' + name, exact: true })
  const row = name => page.locator('.web-picker .list-view__item').filter({ hasText: name })
  await page.getByLabel('Пароль', { exact: true }).fill('fixture-vault')
  await button('Открыть').click()
  await button('Подключить Telegram').click()
  await button('Войти по QR-коду').click()
  await page.waitForFunction(() => window.fixture.webOpens === 1)
  await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const context = canvas.getContext('2d')
    context.fillStyle = '#dbedff'
    context.fillRect(0,0,64,64)
    window.fixture.chatPhoto = canvas.toDataURL('image/jpeg',.65)
    window.fixture.webLogin = true
  })
  await page.getByRole('heading', { name: 'Выберите чаты' }).waitFor()
  assert.equal(await page.evaluate(() => window.fixture.webVisible), false)
  await page.getByLabel('Найти чат').fill('форум')
  await row('Закрытый форум').getByText('Закрытый форум').click()
  assert.ok(await check('Закрытый форум').isChecked())
  await button('Очистить поиск').click()
  await row('Дизайн').locator('[data-slot="checkbox-control"]').click()
  assert.ok(await check('Дизайн').isChecked())
  await row('Скрытый состав').getByText('Скрытый состав').click()
  await snapshot(page, 'web-groups')
  await page.evaluate(() => { window.fixture.webPaused = true })
  await button('Показать участников 3').click()
  await page.waitForFunction(() => !!window.fixture.resumeWeb)
  await button('Отменить').click()
  await page.evaluate(() => {
    window.fixture.webPaused = false
    window.fixture.resumeWeb()
    delete window.fixture.resumeWeb
  })
  await page.waitForFunction(() => window.fixture.webCancel === 1)
  assert.deepEqual(await page.evaluate(() => window.fixture.data.contacts), [])
  await button('Показать участников 3').click()
  await page.getByText('Найдено 3').waitFor()
  await page.getByText(/Скрытый состав.*скрывает/).waitFor()
  await page.getByText(/Дизайн.*часть списка/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.webPages), ['-71', '-71', '-73', '-89'])
  assert.deepEqual(await page.evaluate(() => window.fixture.data.contacts), [])
  assert.equal(await row('Ирина Демо').count(), 1)
  await row('Ирина Демо').getByText(/@test_ira/).waitFor()
  await page.getByLabel('Имя или @username').fill('закрытый')
  await button('Выбрать всех').click()
  await button('Очистить поиск').click()
  assert.ok(await check('Ирина Демо').isChecked())
  assert.ok(await check('Егор Тестов').isChecked())
  assert.ok(!(await check('Лиза Пример').isChecked()))
  await snapshot(page, 'web-members')
  await button('Сохранить выбранных 2').click()
  const pane = page.getByRole('region', { name: 'В картотеку' })
  const confirm = pane.getByRole('button', { name: 'Сохранить', exact: true })
  assert.ok(await confirm.isDisabled())
  await pane.getByText(/разрешение сохранить/).click()
  await confirm.click()
  await pane.waitFor({state:'hidden'})
  const result = await page.evaluate(() => window.fixture)
  assert.deepEqual(result.data.contacts.map(c=>c.tgId).sort(), ['36','48'])
  assert.deepEqual(result.data.contacts.find(c=>c.tgId==='36').conferences.sort(), ['Дизайн','Закрытый форум'])
  assert.deepEqual(result.data.chatPhotos,{'-71':result.chatPhoto})
  assert.ok(!JSON.stringify(result.data.contacts).includes('data:image/'))
  assert.ok(result.data.contacts.every(c=>!c.exportable && c.source==='Telegram Web'))
  assert.deepEqual([result.setups,result.profiles,result.logins], [0,0,0])
  assert.deepEqual(result.exports, [])
  assert.deepEqual(result.failures, [])
  await button('Картотека').click()
  await page.locator('.directory .roster .list-view__item').filter({ hasText: 'Егор Тестов' }).click()
  await button('Открыть в Telegram Web').click()
  assert.deepEqual(await page.evaluate(() => window.fixture.opened), ['web:48'])
  const shared = button('Открыть чат Закрытый форум')
  await shared.locator('img').waitFor()
  assert.equal(await shared.locator('img').getAttribute('src'),result.chatPhoto)
  await shared.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.fixture.opened), ['web:48', 'group:-71'])
  await page.locator('.directory .roster .list-view__item').filter({ hasText: 'Ирина Демо' }).click()
  assert.equal(await page.locator('.profile-groups .chat-bubble').count(),2)
  await snapshot(page,'shared-chats')
  console.log('OK: вход WebK, выбор групп, отмена, скрытые и частичные списки, дубли, сохранение, ID без ника')

  // Repeat with one existing and one new person. Changing selected groups
  // invalidates consent and the resulting list is scoped to this import.
  await page.evaluate(() => { window.fixture.webLoading = 2 })
  await button('Добавить контакт').click()
  await page.getByRole('heading', { name: 'Выберите чаты' }).waitFor()
  assert.deepEqual(await page.evaluate(() => {
    const {webOpens, webBackground, webLoading, webVisible} = window.fixture
    return [webOpens, webBackground, webLoading, webVisible]
  }), [1, 2, 0, false])
  await button('Сменить папку').click()
  await page.waitForFunction(() => window.fixture.webVisible)
  await button('Обновить список чатов').click()
  await page.getByRole('heading', { name: 'Выберите чаты' }).waitFor()
  assert.equal(await page.evaluate(() => window.fixture.webVisible), false)
  await row('Дизайн').getByText('Дизайн').click()
  const consent = page.getByRole('checkbox', { name: 'Разрешаю разбор в Codex через OpenAI' })
  await page.getByText('Разрешаю разбор в Codex через OpenAI').click()
  assert.ok(await consent.isChecked())
  await row('Скрытый состав').getByText('Скрытый состав').click()
  assert.ok(!(await consent.isChecked()))
  await button('Сохранить и разобрать').click()
  const summary = page.getByRole('region', {name:'Сводка', exact:true})
  await summary.getByText('На устройстве 2',{exact:true}).waitFor()
  await summary.getByText(/Скрытый состав.*скрывает/).waitFor()
  await summary.getByText(/Дизайн.*часть списка/).waitFor()
  await page.getByRole('heading', {name:'Контакты', exact:true}).waitFor()
  await button('Все контакты').waitFor()
  const names = page.locator('.directory .roster .contact-name__text')
  assert.deepEqual(await names.allTextContents(), ['Ирина Демо','Лиза Пример'])
  const saved = await page.evaluate(() => window.fixture)
  assert.deepEqual(saved.webPages.slice(-2), ['-73','-89'])
  assert.deepEqual(saved.data.contacts.map(c=>c.tgId).sort(), ['36','48','49'])
  assert.ok(saved.data.contacts.every(c=>!c.exportable))
  assert.deepEqual(saved.batches, [])
  assert.deepEqual(saved.exports, [])
  assert.deepEqual(saved.failures, [])
  await summary.getByRole('button',{name:/Т-Банк\s*1/}).click()
  assert.deepEqual(await names.allTextContents(), ['Лиза Пример'])
  await names.click()
  await button('Почему Аналитик').click()
  await button('Подтвердить должность').click()
  await page.locator('.profile-confirmed').waitFor()
  const lisa = await page.evaluate(() => window.fixture.data.contacts.find(c=>c.tgId==='49'))
  assert.deepEqual(lisa.manual,['role'])
  assert.equal(lisa.company,'Т-Банк')
  await button('Назад').click()
  await summary.getByText('На устройстве 2',{exact:true}).waitFor()
  await button('Все контакты').click()
  assert.equal(await names.count(),3)
  console.log('OK: импорт и разбор WebK, повторный выбор, границы выборки и подтверждение должности')
}

async function exerciseEmployers(page) {
  const button = name => page.getByRole('button',{name,exact:true})
  const row = name => page.locator('.roster .list-view__item').filter({hasText:name})
  await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=64
    canvas.getContext('2d').fillRect(0,0,64,64)
    const photo=canvas.toDataURL('image/jpeg',.65)
    const contacts=Array.from({length:34},(_,i)=>({
      id:crypto.randomUUID(),tgId:String(90+i),name:'Тест '+i,telegram:'@fixture_'+i,
      company:i ? 'Студия '+i : '',role:'',bio:i ? '' : 'Дизайн интерфейсов',
      channel:'',channelSource:'',conferences:[],source:'Telegram Web',manual:i?['company']:[],
      exportable:false,profileState:'checked',updatedAt:'2026-03-01T10:00:00.000Z',
    }))
    Object.assign(contacts[0],{statusPackTitle:'Сбер Design',statusIcon:photo,
      channel:'@demo_channel',channelTitle:'Канал',channelSource:'Профиль',channelState:'available',
      channelPeerId:'-782',channelAvatar:photo,
      channelPreview:{text:'Последняя публикация',date:'2026-11-28T15:00:00Z',target:'post:782:7',thumbnail:photo}})
    window.fixture.lookups=[]
    window.fixture.data={contacts,deleted:{}}
  })
  await page.getByLabel('Пароль',{exact:true}).fill('fixture-vault')
  await button('Открыть').click()
  await button('Сбер 1').waitFor()
  const chips=page.locator('.index-scroll button[data-kind=company]')
  assert.equal(await chips.count(),34)
  await chips.last().click()
  await page.waitForFunction(()=>document.querySelectorAll('.roster .list-view__item').length===1)
  await button('Сбросить фильтры').click()
  await row('Тест 0').click()
  await page.locator('.profile-evidence').getByText('Вероятно, по набору эмодзи').waitFor()
  assert.equal(await page.locator('.premium-icon').getAttribute('title'),'Сбер Design')
  assert.equal(await page.getByText('Канал из профиля',{exact:true}).count(),0)
  assert.equal(await page.locator('.channel-icon img,.channel-thumbnail,.premium-icon').count(),3)
  assert.equal(await page.locator('.profile-identity h2').evaluate(title=>{
    const range=document.createRange()
    range.selectNodeContents(title.firstChild)
    const line=range.getBoundingClientRect()
    const icon=title.querySelector('.premium-icon').getBoundingClientRect()
    return icon.left>=line.right && icon.top<line.bottom && icon.bottom>line.top
  }),true)
  await page.locator('.profile-evidence .evidence-heading').click()
  await page.locator('.profile-evidence').getByText('Набор эмодзи «Сбер Design»').waitFor()
  assert.equal(await page.locator('.profile-evidence .evidence-details > small').count(),1)
  await page.getByText(/В веб-поиск Codex уйдёт только @fixture_0/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.fixture.lookups),[])
  await button('Найти компанию').click()
  await button('Подтвердить Т-Банк').waitFor()
  const [lookup]=await page.evaluate(()=>window.fixture.lookups)
  assert.deepEqual(lookup,{id:await page.evaluate(()=>window.fixture.data.contacts[0].id),query:'@fixture_0',effort:'auto'})
  assert.equal(await page.evaluate(()=>window.fixture.data.contacts[0].company),'')
  await button('Открыть источник https://example.org/team').click()
  assert.equal(await page.evaluate(()=>window.fixture.source),'https://example.org/team')
  await button('Подтвердить Т-Банк').click()
  await button('Т-Банк 1').waitFor()
  assert.equal(await page.evaluate(()=>window.fixture.data.contacts[0].company),'Т-Банк')
}

async function exerciseInsights(page) {
  const button = name => page.getByRole('button', {name,exact:true})
  const dialog = name => page.getByRole('region',{name,exact:true})
  const row = name => page.locator('.roster .list-view__item').filter({ hasText:name })
  await page.evaluate(() => {
    const cards = Array.from({length:3180}, (_,i) => ({
      id:crypto.randomUUID(), tgId:String(i+36), name:'Гость ' + (i+1), telegram:'',
      company:'', role:'', channel:'', channelSource:'Не проверен', bio:'',
      updatedAt:'2026-02-01T10:00:00.000Z', conferences:['Закрытый форум'],
      manual:[], source:'Telegram Web', exportable:false,
    }))
    cards[0].name='Анна'
    cards[0].bio='Продуктовый дизайнер в Т-Банке'
    cards[1].name='Михаил / Тинькофф'
    cards[1].bio='Работаю в Тинькофф'
    cards[2].name='Сергей Альфа-Банк'
    cards[2].bio='Работаю в Альфа-Банке'
    cards[3].name='Екатерина Alfa Bank'
    cards[3].bio='Работаю в Alfa Bank'
    cards[4].telegram='@test_alfa_bank'
    cards[5].conferences=['Закрытый форум','Т-Банк']
    cards[6].name='Только имя'
    cards[7].name='Ирина | Т-Банк Product Designer'
    window.fixture.data={contacts:cards,deleted:{},mcp:true}
    window.fixture.webLogin=true
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=64
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#0944aa'
    ctx.fillRect(0,0,64,64)
    window.fixture.photo=canvas.toDataURL('image/jpeg',.65)
  })
  await page.getByLabel('Пароль', { exact:true }).fill('fixture-vault')
  await button('Открыть').click()
  await button('Альфа-Банк 2').waitFor()
  await button('Т-Банк 2').waitFor()
  assert.equal(await page.locator('.index-tools [data-brand="alfa"]').count(),1)
  assert.equal(await page.locator('.index-tools [data-brand="tbank"]').count(),1)
  assert.equal(await page.evaluate(()=>window.fixture.webOpens),0)
  assert.equal(await page.evaluate(()=>window.fixture.data.contacts[0].company),'')
  await snapshot(page,'directory-3180')
  const list = page.locator('.directory-scroll')
  await list.evaluate(node => node.scrollTop = 850)
  await row('Гость 15').click()
  const top = await list.evaluate(node => node.scrollTop)
  assert.ok(top > 0)
  await button('Настройки').click()
  await page.keyboard.press('Escape')
  await dialog('Контакт').getByText('Гость 15').waitFor()
  assert.equal(await list.evaluate(node => node.scrollTop), top)
  await button('Т-Банк 2').click()
  assert.equal(await page.locator('.roster .list-view__item').count(),2)
  const chip = button('Альфа-Банк 2')
  const position = await chip.boundingBox()
  await chip.click()
  assert.equal(await page.locator('.roster .list-view__item').count(),2)
  assert.equal(await row('Анна').count(),0)
  await button('Т-Банк 2').click()
  assert.deepEqual(await chip.boundingBox(), position)
  await snapshot(page, 'switch-filter')
  assert.equal(await row('Ирина').count(),0)
  await row('Анна').click()
  await button('Почему Т-Банк').click()
  await dialog('Контакт').getByText('Указано в профиле').waitFor()
  await snapshot(page,'evidence')
  await button('Подтвердить компанию').click()
  await dialog('Контакт').getByText('Подтверждено').waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.equal(await page.evaluate(()=>window.fixture.data.contacts[0].company),'Т-Банк')
  await button('Сбросить фильтры').click()
  await exerciseBattery(page, snapshot)
  await button('Разбор контактов').click()
  await button('Состав картотеки').click()
  await dialog('Разбор контактов').getByText('Компании',{exact:true}).waitFor()
  await snapshot(page,'summary')
  await dialog('Разбор контактов').getByRole('button',{name:/Нужно проверить/}).click()
  assert.equal(await page.locator('.roster .list-view__item').count(),2)
  await row('Ирина').getByText('Нужно проверить').waitFor()
  assert.equal(await row('Ирина').locator('[data-brand="tbank"]').count(),0)
  await row('Гость 5').waitFor()
  await button('Сбросить фильтры').click()
  await button('Загрузить фото').click()
  await button('Найти фото 1').click()
  assert.deepEqual(await page.evaluate(() => [window.fixture.webOpens, window.fixture.webBackground]), [0, 1])
  await button('Сохранить фото').click()
  await row('Анна').locator('img.person-photo').waitFor()
  assert.ok(await row('Анна').locator('img.person-photo').evaluate(el=>el.naturalWidth===64))
  assert.deepEqual(await page.evaluate(()=>[window.fixture.data.contacts.length,window.fixture.data.contacts[0].company,
    window.fixture.data.contacts[0].avatar===undefined, Object.keys(window.fixture.data.avatars),
    window.fixture.webPages]),[3180,'Т-Банк',true,['36'],['-71']])
  await snapshot(page,'with-photo')
  await page.evaluate(()=>{window.fixture.pending={id:'fixture-insight',tool:'analyze_contacts',filters:{}}})
  await dialog('Сводка для ассистента').waitFor()
  await snapshot(page, 'mcp-summary')
  assert.equal(await page.evaluate(()=>window.fixture.summary),undefined)
  await button('Передать сводку').click()
  await dialog('Сводка для ассистента').waitFor({state:'hidden'})
  const result=await page.evaluate(()=>window.fixture.summary)
  assert.equal(result.report.total,3180)
  assert.equal(result.report.companies.length,2)
  assert.deepEqual(result.report.groups,[{name:'Закрытый форум',count:3180}])
  assert.doesNotMatch(JSON.stringify(result),/Анна|Михаил|base64|tgId|@test_alfa_bank/)
  assert.deepEqual(await page.evaluate(()=>window.fixture.exports),[])
  assert.deepEqual(await page.evaluate(()=>window.fixture.failures),[])
  console.log('OK: 3180 старых карточек, разбор, быстрые фильтры, подтверждение, фото без дублей, сводка для MCP')
}

async function exercise(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const dialog = (name) => page.getByRole('region', { name, exact: true })
  const closed = async () => {
    await page.locator('.pane:not([hidden]):not(.pane-profile, .pane-tg)').waitFor({ state: 'hidden' })
    assert.equal(await page.getByRole('dialog').count(), 0)
  }
  const row = (name) => page.locator('.pane-tg:not([hidden]) .roster .list-view__item').filter({ hasText: name })
  const contacts = () => page.evaluate(() => window.fixture.data.contacts)
  const exports = () => page.evaluate(() => window.fixture.exports)
  const confirmSave = async (allowExport) => {
    const pane = dialog('В картотеку')
    const confirm = pane.getByRole('button', { name: 'Сохранить', exact: true })
    await pane.waitFor()
    assert.ok(await confirm.isDisabled())
    await snapshot(page, 'save')
    await pane.getByText(/разрешение сохранить/).click()
    if (allowExport) await pane.getByText(/выгрузка в JSON/).click()
    await confirm.click()
    await closed()
  }

  await page.getByLabel('Пароль', { exact: true }).fill('fixture-vault')
  await snapshot(page, 'unlock')
  await click('Открыть')
  await checkEmptyArt(page, 'welcome')
  await snapshot(page, 'welcome')
  await click('Доступно обновление')
  await dialog('Обновления').getByText('Доступна версия ' + version).waitFor()
  await snapshot(page, 'update')
  await click('Позже')
  await closed()
  assert.equal(await button('Доступно обновление').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.fixture.installs), [])
  await click('Настройки')
  await snapshot(page, 'settings')
  for (const [label, name] of [[/^Пароль приложения/, 'password'],
    [/^Перенести картотеку/, 'transfer'], [/^Импортировать файл/, 'import']]) {
    await dialog('Настройки').getByRole('button', { name:label }).click()
    await snapshot(page, name)
    await click('Назад')
    await dialog('Настройки').waitFor()
  }
  await dialog('Настройки')
    .getByRole('button', { name: /^Обновления/ })
    .click()
  await page.getByText('Проверять обновления автоматически', { exact: true }).click()
  await page.waitForFunction(() => window.fixture.auto === false)
  await click('Обновить и перезапустить')
  await page.getByText('Проверка подписи не пройдена').waitFor()
  await snapshot(page, 'update-failed')
  assert.deepEqual(await page.evaluate(() => window.fixture.installs), [version])
  await click('Назад')
  await dialog('Настройки')
    .getByRole('button', { name: /^Обновления/ })
    .click()
  await page.getByText('Проверять обновления автоматически', { exact: true }).click()
  await page.waitForFunction(() => window.fixture.auto === true)
  await click('Назад')
  await click('Назад')
  console.log('OK: обновление, отложенная установка, отказ при неверной подписи')
  await click('Подключить Telegram')
  assert.equal(await page.getByText(/Выбрать файл JSON|Из файла Telegram Desktop/).count(), 0)
  await click('Подключить через API')
  await snapshot(page,'telegram-api')
  await page.getByLabel('API ID').evaluate((input) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'App api_id:\n42\nApp api_hash:\n' + '0'.repeat(32))
    input.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
    )
  })
  assert.equal(await page.getByLabel('API ID').inputValue(), '42')
  assert.equal((await page.getByLabel('API Hash').inputValue()).length, 32)
  await click('Показать QR-код')
  await page.locator('svg').filter({ hasText: 'QR-код для входа в Telegram' }).waitFor()
  await page.getByLabel('Пароль Telegram').fill('fixture-telegram')
  await snapshot(page, 'telegram-password')
  await click('Войти')
  await row('Другая группа').waitFor()
  await snapshot(page, 'groups')
  await page.getByLabel('Найти чат конференции').fill('форум')
  assert.equal(await row('Другая группа').count(), 0)
  await row('Тестовый форум').click()
  await row('Алёна Примерова').waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.searches), [
    { chatId: '-1001', mode: 'members', query: '', cursor: '' },
  ])
  assert.equal(await page.evaluate(() => window.fixture.profiles), 0)
  await click('Ещё участники')
  await row('Ева Тестова').waitFor()
  assert.equal(await row('Лев Тестов').count(), 1)
  assert.deepEqual(await contacts(), [])
  await snapshot(page, 'members')
  await page.setViewportSize({ width: 690, height: 580 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await snapshot(page, 'members-dark')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.setViewportSize({ width: 1080, height: 820 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.getByPlaceholder('Имя или @username').fill('Поздний ответ')
  await click('Искать')
  await page.waitForFunction(() => !!window.fixture.finishSearch)
  await page.getByPlaceholder('Имя или @username').fill('Алёна')
  await click('Искать')
  await row('Алёна Примерова').waitFor()
  await page.evaluate(() => window.fixture.finishSearch())
  await page.evaluate(() => new Promise(requestAnimationFrame))
  assert.equal(await row('Ева Тестова').count(), 0)
  await row('Алёна Примерова').click()
  await dialog('Контакт').getByText('@test_ideas').waitFor()
  await dialog('Контакт').locator('.company-logo[title="Компания Макет"]').waitFor()
  await page.getByRole('button', { name: /Заполненность/ }).click()
  await page.getByText('Все пять полей заполнены.').waitFor()
  await click('Сохранить')
  await confirmSave(true)
  const [first] = await contacts()
  assert.equal(first.tgId, '1001')
  assert.equal(first.channel, '@test_ideas')
  assert.equal(first.role, 'CTO')
  assert.equal(first.company, 'Макет')
  assert.deepEqual(first.conferences, ['Тестовый форум'])
  assert.equal(first.exportable, true)
  console.log('OK: вход, QR, тестовая 2FA, участники, профиль, батарейка, сохранение')

  await click('Очистить поиск')
  await click('Выбрать')
  await row('Лев Тестов').getByText('Лев Тестов').click()
  const checked = (name) => page.getByRole('checkbox', { name: 'Выбрать ' + name })
  assert.ok(await checked('Лев Тестов').isChecked())
  await click('Ещё участники')
  assert.ok(await checked('Лев Тестов').isChecked())
  await row('Ева Тестова').locator('[data-slot="checkbox-control"]').click()
  assert.ok(await checked('Ева Тестова').isChecked())
  assert.ok(!(await checked('Алёна Примерова').isChecked()))
  await row('Алёна Примерова').getByRole('img', { name:'В картотеке' }).waitFor()
  await snapshot(page, 'selection')
  await click('Сохранить выбранных 2')
  await confirmSave(false)
  assert.equal((await contacts()).length, 3)
  assert.equal(await page.evaluate(() => window.fixture.profiles), 1)
  assert.equal(
    await page.evaluate(() => window.fixture.searches.some((s) => s.mode === 'messages')),
    false,
  )
  console.log('OK: просмотр без сообщений, страницы без дублей и групповой выбор')

  await page.locator('.view-tabs').getByText('Сообщения', { exact: true }).click()
  await page.getByPlaceholder('Например, ищем дизайнера').fill('Ищем дизайнера')
  await click('Искать')
  await row('Лев Тестов').waitFor()
  await page.getByText('Ищем дизайнера в команду', { exact: true }).waitFor()
  const cards = await contacts()
  assert.deepEqual(cards.map((c) => c.tgId).sort(), ['1001', '1002', '1003'])
  assert.ok(cards.slice(1).every((c) => !c.exportable && !c.role && !('snippet' in c)))
  assert.ok(!JSON.stringify(cards).includes('Ищем дизайнера'))
  assert.equal(await page.evaluate(() => window.fixture.searches.at(-1).mode), 'messages')
  await click('К списку групп')
  await click('Очистить поиск')
  await row('Скрытый состав').click()
  await page.getByText('Telegram скрывает часть участников').waitFor()
  await row('Ева Тестова').waitFor()
  await click('К списку групп')
  await row('Без доступа').click()
  await page.getByText('Список участников недоступен').waitFor()
  assert.equal(await page.getByText('Совпадений нет').count(), 0)
  await snapshot(page, 'denied')
  await click('К списку групп')
  await page.evaluate(() => {
    window.fixture.offline = true
  })
  await row('Тестовый форум').click()
  await page.getByText('Временно нет сети').waitFor()
  await page.evaluate(() => {
    window.fixture.offline = false
  })
  await click('Повторить')
  await click('Выбрать')
  await row('Алёна Примерова').click()
  await page.evaluate(() => {
    window.fixture.restricted = true
  })
  await click('Ещё участники')
  await page.getByText('Список участников недоступен').waitFor()
  assert.equal(await row('Алёна Примерова').count(), 0)
  assert.equal(await button('Сохранить выбранных 1').count(), 0)
  await page.evaluate(() => {
    window.fixture.restricted = false
  })
  await click('К списку групп')
  await row('Другая группа').click()
  await click('Выбрать')
  await row('Алёна Примерова').click()
  await click('Сохранить выбранных 1')
  await page.getByText(/добавим только группу/).waitFor()
  await confirmSave(false)
  assert.deepEqual(await contacts(), [
    { ...first, conferences: ['Тестовый форум', 'Другая группа'] },
    ...cards.slice(1),
  ])
  console.log('OK: нет доступа, скрытый список, повтор, отзыв доступа и добавление второй группы')

  await button('Картотека').click()
  const saved = page.locator('.roster').getByText('Алёна Примерова', { exact: true })
  await saved.click()
  await click('Изменить')
  await dialog('Изменить контакт')
    .getByRole('textbox', { name: 'Компания', exact: true })
    .fill('Вручную')
  const chooser = page.waitForEvent('filechooser')
  await snapshot(page, 'edit')
  await click('Загрузить логотип')
  await (await chooser).setFiles(join(root, 'src-tauri/icons/32x32.png'))
  await dialog('Изменить контакт').locator('[data-brand="custom"] img').waitFor()
  await click('Сохранить')
  await closed()
  await page.locator('.roster [data-brand="custom"] img').waitFor()
  await saved.click()
  await dialog('Контакт').locator('.profile-portrait [data-brand="custom"] img').waitFor()
  await dialog('Контакт').locator('.profile-evidence [data-brand="custom"] img').waitFor()
  await click('Другие действия')
  await click('Обновить')
  await dialog('Обновление профиля').getByText('CEO', { exact: true }).waitFor()
  await snapshot(page, 'refresh')
  await click('Применить изменения')
  await closed()
  const refreshed = (await contacts()).find((c) => c.tgId === '1001')
  assert.equal(refreshed.id, first.id)
  assert.equal(refreshed.company, 'Вручную')
  assert.equal(refreshed.role, 'CEO')
  assert.equal(refreshed.bio, 'CEO в Обновлено')
  assert.ok(refreshed.manual.includes('company'))
  await click('Фильтры')
  await dialog('Фильтры')
    .getByRole('button', { name: /Личный канал/ })
    .click()
  await page.getByRole('option', { name: 'С каналом', exact: true }).click()
  await click('Показать 1')
  await closed()
  await saved.waitFor()
  assert.equal(await page.locator('.roster').getByText('Лев Тестов').count(), 0)
  await click('Сбросить фильтры')
  console.log('OK: ручная правка, обновление из Telegram и фильтры')

  await click('Выгрузить JSON')
  const json = dialog('Выгрузка JSON')
  await json.getByText('Без разрешения на экспорт 2').waitFor()
  assert.ok(await button('Сохранить JSON').isDisabled())
  await json.getByRole('button', { name: /Папка JSON/ }).click()
  await snapshot(page, 'export')
  await click('Сохранить JSON')
  await closed()
  assert.deepEqual(await exports(), [{ request: null, ids: [first.id] }])
  await click('Настройки')
  await page.getByRole('button', { name: /Личный MCP/ }).click()
  await snapshot(page, 'mcp')
  await page.getByText('Принимать запросы MCP', { exact: true }).click()
  await page.waitForFunction(() => window.fixture.data.mcp === true)
  await click('Назад')
  await click('Назад')
  const request = async (id) => {
    await page.evaluate((id) => {
      window.fixture.pending = {
        id,
        filters: { role: 'CEO', hasChannel: true, conference: 'Тестовый форум' },
      }
    }, id)
    await dialog('Запрос через MCP').waitFor()
    assert.equal((await exports()).length, 1, 'Нельзя писать файл до подтверждения')
  }
  await request('mock-cancel')
  await snapshot(page, 'approve')
  await click('Отмена')
  await closed()
  assert.deepEqual(await page.evaluate(() => window.fixture.cancelled), ['mock-cancel'])
  await request('mock-approve')
  await click('Сохранить JSON')
  await closed()
  assert.deepEqual((await exports())[1], { request: 'mock-approve', ids: [first.id] })
  assert.deepEqual(await page.evaluate(() => window.fixture.failures), [])
  console.log('OK: JSON, права выгрузки, отмена и подтверждение MCP')
  await click('Настройки')
  await click('Отключить Telegram')
  await snapshot(page,'logout')
  await click('Отключить')
  await closed()
  await button('Добавить контакт').click()
  await page.locator('svg').filter({ hasText: 'QR-код для входа в Telegram' }).waitFor()
  await snapshot(page,'telegram-qr')
  assert.equal(await page.getByLabel('API ID').count(), 0)
  assert.deepEqual(
    await page.evaluate(() => [window.fixture.logins, window.fixture.setups]),
    [2, 1],
  )
  await click('Изменить параметры приложения')
  await click('Сбросить параметры')
  await button('Войти по QR-коду').waitFor()
  assert.equal(await page.getByLabel('API ID').count(), 0)
  await click('Подключить через API')
  await page.getByLabel('API ID').waitFor()
  assert.equal(await page.getByLabel('API Hash').inputValue(), '')
  assert.equal((await contacts()).length, 3)
  console.log('OK: повторный вход сразу по QR, сброс параметров отдельно от контактов')
  await page.evaluate(() => {
    const data = window.fixture.data
    data.contacts[0].source = 'Telegram Desktop'
    data.desktopPosts = { [data.contacts[0].tgId]: 'post:1001:32' }
  })
  await click('Заблокировать')
  await page.getByLabel('Пароль', { exact: true }).fill('fixture-vault')
  await click('Открыть')
  await page.locator('.directory .roster').getByText('Алёна Примерова').click()
  await click('Открыть сообщение')
  assert.deepEqual(await page.evaluate(() => window.fixture.opened), ['post:1001:32'])
  assert.deepEqual(await page.evaluate(() => window.fixture.failures), [])
  console.log('OK: контакт из прежней версии и сохранённая ссылка открываются')
}

const server = await preview({
  root,
  build: { outDir },
  configFile: false,
  envFile: false,
  logLevel: 'error',
  preview: { host: '127.0.0.1', port: 0, open: false },
})
let browser
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({
    viewport: { width: 1080, height: 820 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Внешний запрос в автономном тесте')
    return route.abort()
  })
  await page.addInitScript(installBridge, version)
  await page.goto(origin)
  try {
    await exercise(page)
    await page.goto(origin + '/?fresh#manual')
    await page.getByLabel('Пароль', { exact: true }).fill('fixture-vault')
    await page.getByRole('button', { name: 'Открыть', exact: true }).click()
    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.getByRole('button', { name: /^Обновления/ }).click()
    await page
      .getByRole('region', { name: 'Обновления', exact: true })
      .getByText('Contact ' + version, { exact: true })
      .waitFor()
    assert.equal(await page.evaluate(() => window.fixture.updateChecks), 0)
    await page.getByRole('button', { name: 'Проверить сейчас' }).click()
    await page.getByText('У вас последняя версия').waitFor()
    assert.equal(await page.evaluate(() => window.fixture.updateChecks), 1)
    console.log('OK: отключённая автопроверка и проверка вручную')
    await page.getByRole('button', { name: 'Назад', exact: true }).click()
    await page.getByRole('button', { name: 'Назад', exact: true }).click()
    await exerciseWeb(page)
    await page.goto(origin + '/?picker#manual')
    await exerciseWebGroups(page)
    await page.goto(origin + '/?shared-chats#manual')
    await exerciseSharedChats(page,snapshot)
    await page.goto(origin + '/?employers#manual')
    await exerciseEmployers(page)
    await page.goto(origin + '/?index#manual')
    await exerciseInsights(page)
    await page.goto(origin + '/?assistant#manual')
    await exerciseAssistant(page, snapshot)
    await page.goto(origin + '/?summary#manual')
    await page.emulateMedia({ colorScheme:'dark' })
    await exerciseSummary(page, snapshot)
    await page.goto(origin + '/?profiles#manual')
    await exerciseProfiles(page,snapshot)
    await page.goto(origin + '/?motion#manual')
    await exerciseMotion(page,snapshot)
    await page.clock.install()
    for (const mode of ['debug-off','debug-on']) {
      // Reload the app for each flag. Changing only the fragment would
      // reuse the first test's already unlocked store.
      await page.goto(origin+'/?beta='+mode+'#'+mode)
      await page.getByLabel('Пароль',{exact:true}).fill('fixture-vault')
      await page.getByRole('button',{name:'Открыть',exact:true}).click()
      await page.getByRole('button',{name:'Доступно обновление'}).waitFor()
      await page.clock.fastForward(16000)
      assert.deepEqual(await page.evaluate(()=>window.fixture.installs),[])
      await page.evaluate(()=>{window.fixture.inTray=true})
      await page.clock.fastForward(16000)
      if(mode==='debug-on') {
        await page.waitForFunction(()=>window.fixture.installs.length===1)
        await page.clock.fastForward(45000)
        assert.deepEqual(await page.evaluate(()=>window.fixture.installs),['background:'+version])
      } else {
        assert.equal(await page.evaluate(()=>window.fixture.idleChecks),0)
        assert.deepEqual(await page.evaluate(()=>window.fixture.installs),[])
      }
    }
    console.log('OK: фоновая установка Debug только с разрешением, в трее и без повторного запуска')
    assert.deepEqual(errors, [])
  } catch (error) {
    if (process.env.CONTACT_TEST_SCREENS)
      await page.screenshot({ path: join(process.env.CONTACT_TEST_SCREENS, 'failure.png') })
    console.error('Ошибки страницы:', errors, await page.locator('.error').allTextContents())
    throw error
  }
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}
