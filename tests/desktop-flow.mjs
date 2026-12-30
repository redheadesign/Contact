// Run after npm run build, with node tests/desktop-flow.mjs.
// Chromium only. Every Tauri call stays inside this page and all data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
assert.ok(existsSync(join(root, 'dist/index.html')), 'Сначала выполните npm run build')
const localChrome = join(
  homedir(),
  'AppData/Local/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-win64/chrome-headless-shell.exe',
)
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (existsSync(localChrome) ? localChrome : undefined)

function installBridge() {
  const people = [
    { id: '1001', name: 'Алёна Примерова', username: 'test_alena' },
    { id: '1002', name: 'Лев Тестов', username: 'test_lev', snippet: 'Ищем дизайнера для демо' },
    { id: '1003', name: 'Ева Тестова', username: 'test_eva', snippet: 'Ищем дизайнера в команду' },
  ]
  const state = (window.fixture = {
    data: { contacts: [], deleted: {} },
    exports: [],
    cancelled: [],
    failures: [],
    pending: null,
    connected: false,
    profiles: 0,
    searches: [],
    updateChecks: 0,
    auto: true,
    installs: [],
  })
  function invalid(event) {
    state.failures.push(event)
    throw new Error('Неожиданный вызов: ' + event)
  }
  function telegram({ op, args }) {
    switch (op) {
      case 'start':
        if (args.apiId !== 42 || args.apiHash !== '0'.repeat(32)) return invalid('mock credentials')
        return { state: 'qr', link: 'https://example.invalid/mock-qr' }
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
        ]
      case 'search':
        state.searches.push(args)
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
        case 'store_open':
          if (!args.password) return { locked: true, protected: true }
          if (args.password !== 'fixture-vault') return invalid('mock vault')
          return {
            locked: false,
            data: structuredClone(state.data),
            protected: true,
            executable: 'fixture.exe',
            updates: { version: '0.2.0', automatic: location.hash === '#manual' ? false : state.auto },
          }
        case 'update_check':
          return ++state.updateChecks === 1 && location.hash !== '#manual' ? '0.3.0' : null
        case 'update_automatic':
          state.auto = args.enabled
          return
        case 'update_install':
          state.installs.push(args.version)
          throw new Error('Проверка подписи не пройдена')
        case 'store_save':
          state.data = args.data
          return null
        case 'telegram':
          return structuredClone(telegram(args))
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
        default:
          return invalid(cmd)
      }
    },
  }
}

async function exercise(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const closed = () => page.getByRole('dialog').waitFor({ state: 'hidden' })
  const contacts = () => page.evaluate(() => window.fixture.data.contacts)
  const exports = () => page.evaluate(() => window.fixture.exports)
  const confirmSave = async (allowExport) => {
    const pane = dialog('В картотеку')
    const confirm = pane.getByRole('button', { name: 'Сохранить', exact: true })
    await pane.waitFor()
    assert.ok(await confirm.isDisabled())
    await pane.getByLabel(/разрешение сохранить/).check()
    if (allowExport) await pane.getByLabel(/выгрузка в JSON/).check()
    await confirm.click()
    await closed()
  }

  await page.getByLabel('Пароль', { exact: true }).fill('fixture-vault')
  await click('Открыть')
  await click('Доступно обновление')
  await dialog('Обновления').getByText('Доступна версия 0.3.0').waitFor()
  await click('Позже')
  await closed()
  assert.equal(await button('Доступно обновление').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.fixture.installs), [])
  await click('Настройки')
  await dialog('Настройки').getByRole('button', { name: /^Обновления/ }).click()
  await page.getByLabel('Проверять обновления автоматически').uncheck()
  await page.waitForFunction(() => window.fixture.auto === false)
  await click('Обновить и перезапустить')
  await page.getByText('Проверка подписи не пройдена').waitFor()
  assert.deepEqual(await page.evaluate(() => window.fixture.installs), ['0.3.0'])
  await click('Закрыть')
  await click('Настройки')
  await dialog('Настройки').getByRole('button', { name: /^Обновления/ }).click()
  await page.getByLabel('Проверять обновления автоматически').check()
  await page.waitForFunction(() => window.fixture.auto === true)
  await click('Закрыть')
  console.log('OK: обновление, отложенная установка, отказ при неверной подписи')
  await click('Подключить Telegram')
  await page.getByLabel('API ID').fill('42')
  await page.getByLabel('API Hash').fill('0'.repeat(32))
  await click('Показать QR-код')
  await page.locator('svg').filter({ hasText: 'QR-код для входа в Telegram' }).waitFor()
  await page.getByLabel('Пароль Telegram').fill('fixture-telegram')
  await click('Войти')
  await page.getByLabel('Найти чат конференции').fill('форум')
  assert.equal(await button('Другая группа').count(), 0)
  await click('Тестовый форум')
  await page.getByPlaceholder('Имя или @username').fill('Алёна')
  await click('Искать')
  await page.locator('.chatrow').filter({ hasText: 'Алёна Примерова' }).click()
  await dialog('Контакт').getByText('@test_ideas').waitFor()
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

  await click('Сообщения')
  await page.getByPlaceholder('Например, ищем дизайнера').fill('Ищем дизайнера')
  await click('Искать')
  await click('Выбрать')
  for (const name of ['Лев Тестов', 'Ева Тестова'])
    await page.locator('.chatrow').filter({ hasText: name }).click()
  await click('Сохранить выбранных · 2')
  await confirmSave(false)
  const cards = await contacts()
  assert.deepEqual(cards.map((c) => c.tgId).sort(), ['1001', '1002', '1003'])
  assert.ok(cards.slice(1).every((c) => !c.exportable && !c.role && !('snippet' in c)))
  assert.ok(!JSON.stringify(cards).includes('Ищем дизайнера'))
  assert.deepEqual(await page.evaluate(() => window.fixture.searches.map((s) => s.mode)), [
    'members',
    'messages',
  ])
  console.log('OK: поиск сообщений и групповое сохранение без истории')

  await click('Картотека')
  const saved = page.locator('.roster').getByText('Алёна Примерова', { exact: true })
  await saved.click()
  await click('Изменить')
  await dialog('Изменить контакт').getByLabel('Компания').fill('Вручную')
  await click('Сохранить')
  await closed()
  await saved.click()
  await click('Обновить')
  await dialog('Обновление профиля').getByText('CEO', { exact: true }).waitFor()
  await click('Применить изменения')
  await closed()
  const refreshed = (await contacts()).find((c) => c.tgId === '1001')
  assert.equal(refreshed.id, first.id)
  assert.equal(refreshed.company, 'Вручную')
  assert.equal(refreshed.role, 'CEO')
  assert.equal(refreshed.bio, 'CEO в Обновлено')
  assert.ok(refreshed.manual.includes('company'))
  await click('Фильтры')
  await dialog('Фильтры').getByLabel('Личный канал').selectOption('true')
  await click('Показать · 1')
  await closed()
  await saved.waitFor()
  assert.equal(await page.locator('.roster').getByText('Лев Тестов').count(), 0)
  await click('Сбросить фильтры')
  console.log('OK: ручная правка, обновление из Telegram и фильтры')

  await click('Выгрузить JSON')
  const json = dialog('Выгрузка JSON')
  await json.getByText('Без разрешения на экспорт · 2').waitFor()
  assert.ok(await button('Сохранить JSON').isDisabled())
  await json.getByRole('button', { name: /Папка JSON/ }).click()
  await click('Сохранить JSON')
  await closed()
  assert.deepEqual(await exports(), [{ request: null, ids: [first.id] }])
  await click('Настройки')
  await page.getByRole('button', { name: /Личный MCP/ }).click()
  await page.getByLabel('Принимать запросы MCP').check()
  await page.waitForFunction(() => window.fixture.data.mcp === true)
  await click('Закрыть')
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
  await click('Отмена')
  await closed()
  assert.deepEqual(await page.evaluate(() => window.fixture.cancelled), ['mock-cancel'])
  await request('mock-approve')
  await click('Сохранить JSON')
  await closed()
  assert.deepEqual((await exports())[1], { request: 'mock-approve', ids: [first.id] })
  assert.deepEqual(await page.evaluate(() => window.fixture.failures), [])
  console.log('OK: JSON, права выгрузки, отмена и подтверждение MCP')
}

const server = await preview({
  root,
  configFile: false,
  envFile: false,
  logLevel: 'error',
  preview: { host: '127.0.0.1', port: 0, open: false },
})
let browser
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1080, height: 820 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Внешний запрос в автономном тесте')
    return route.abort()
  })
  await page.addInitScript(installBridge)
  await page.goto(origin)
  try {
    await exercise(page)
    await page.goto(origin + '/?fresh#manual')
    await page.getByLabel('Пароль', { exact: true }).fill('fixture-vault')
    await page.getByRole('button', { name: 'Открыть', exact: true }).click()
    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.getByRole('button', { name: /^Обновления/ }).click()
    assert.equal(await page.evaluate(() => window.fixture.updateChecks), 0)
    await page.getByRole('button', { name: 'Проверить сейчас' }).click()
    await page.getByText('У вас последняя версия').waitFor()
    assert.equal(await page.evaluate(() => window.fixture.updateChecks), 1)
    console.log('OK: отключённая автопроверка и проверка вручную')
    assert.deepEqual(errors, [])
  } catch (error) {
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
