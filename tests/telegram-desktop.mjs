// Run after npm run build. A mock bridge simulates the system picker and Telegram links.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { preview } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const screenshots = process.env.CONTACT_TEST_SCREENS

function installBridge() {
  const group = {
    id: '123',
    title: 'Тестовый форум',
    public: false,
    authors: [
      { id: '1001', name: 'Алёна Примерова', post: '17' },
      { id: '1002', name: 'Лев Тестов', post: '23' },
      { id: '1003', name: 'Ева Тестова' },
    ],
  }
  const state = (window.fixture = {
    data: { contacts: [], deleted: {} },
    links: [],
    picks: 0,
    saves: 0,
    unexpected: [],
  })
  window.isTauri = true
  window.__TAURI_INTERNALS__ = {
    async invoke(cmd, payload = {}) {
      switch (cmd) {
        case 'store_open':
          return {
            locked: false,
            protected: false,
            executable: 'fixture.exe',
            data: structuredClone(state.data),
            telegramConfigured: false,
          }
        case 'link':
          state.links.push(payload.target)
          return
        case 'desktop_export':
          if (Object.keys(payload).length) state.unexpected.push('picker arguments')
          ++state.picks
          if (state.picks === 1) return null
          if (state.picks === 2) return []
          if (state.picks === 4)
            return structuredClone([
              group,
              {
                id: '124',
                title: 'Второй форум',
                public: true,
                authors: [{ id: '1001', name: 'Другое имя', post: '34' }],
              },
            ])
          return structuredClone([group])
        case 'store_save':
          ++state.saves
          state.data = structuredClone(payload.data)
          return
        default:
          state.unexpected.push(cmd)
          throw new Error('Неожиданный вызов ' + cmd)
      }
    },
  }
}

async function exercise(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const row = (name) => page.locator('.chatrow').filter({ hasText: name })
  const state = () => page.evaluate(() => window.fixture)
  async function snap(name) {
    if (!screenshots) return
    await mkdir(screenshots, { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' })
  }
  async function confirmSave(allowExport) {
    const pane = dialog('В картотеку')
    const save = pane.getByRole('button', { name: 'Сохранить', exact: true })
    await pane.waitFor()
    assert.ok(await save.isDisabled())
    await pane.getByText(/разрешение сохранить/).click()
    if (allowExport) await pane.getByText(/выгрузка в JSON/).click()
    await save.click()
    await pane.waitFor({ state: 'hidden' })
  }

  await click('Подключить Telegram')
  const choose = button('Выбрать файл JSON')
  await choose.waitFor()
  assert.equal(await page.getByLabel('API ID').count(), 0)
  assert.equal(await page.getByLabel('API Hash').count(), 0)
  assert.equal((await state()).picks, 0)
  await snap('telegram-desktop')
  await click('Открыть Telegram Desktop')
  assert.deepEqual((await state()).links, ['desktop'])
  for (const n of [1, 2]) {
    await choose.click()
    await page.waitForFunction((n) => window.fixture.picks === n, n)
    if (n === 2)
      await page.getByText('В файле нет авторов групп. Попробуйте выгрузку закрытой группы.').waitFor()
    await choose.waitFor()
    assert.equal((await state()).saves, 0)
    assert.equal(await page.locator('.chatrow').count(), 0)
  }

  await choose.click()
  const search = page.getByLabel('Найти автора', { exact: true })
  await search.waitFor()
  await row('Лев Тестов').waitFor()
  assert.equal(await page.locator('.chatrow').count(), 3)
  assert.equal((await state()).saves, 0)
  await snap('telegram-authors')
  await search.fill('алена')
  await row('Алёна Примерова').waitFor()
  assert.equal(await page.locator('.chatrow').count(), 1)
  await search.fill('')
  await row('Алёна Примерова').click()
  const profile = dialog('Контакт')
  await profile.getByRole('button', { name: 'Открыть сообщение' }).click()
  assert.deepEqual((await state()).links, ['desktop', 'post:123:17'])
  await profile.getByRole('button', { name: 'Сохранить', exact: true }).click()
  assert.equal((await state()).saves, 0)
  await confirmSave(true)
  const [first] = (await state()).data.contacts
  assert.equal(first.tgId, '1001')
  assert.equal(first.exportable, true)
  assert.deepEqual(first.conferences, ['Тестовый форум'])
  await click('Выбрать')
  await row('Алёна Примерова').click()
  await row('Лев Тестов').click()
  await click('Сохранить выбранных · 2')
  await confirmSave(false)
  const saved = await state()
  assert.equal(saved.picks, 3)
  assert.equal(saved.saves, 2)
  assert.deepEqual(saved.data.contacts.map((c) => c.tgId).sort(), ['1001', '1002'])
  assert.deepEqual(
    saved.data.contacts.find((c) => c.tgId === '1001'),
    first,
  )
  assert.equal(saved.data.contacts.find((c) => c.tgId === '1002').exportable, false)
  for (const contact of saved.data.contacts) {
    assert.equal(contact.telegram, '')
    assert.equal(contact.bio, '')
    for (const field of ['post', 'messageId', 'messages', 'snippet', 'text', 'authors'])
      assert.ok(!Object.hasOwn(contact, field), field)
  }
  assert.ok(!JSON.stringify(saved.data).includes('Ева Тестова'))
  await page.locator('.view-tabs').getByText('Картотека', { exact: true }).click()
  await page.locator('.roster').getByText('Лев Тестов', { exact: true }).waitFor()
  await page.locator('.roster').getByText('Алёна Примерова').click()
  await dialog('Контакт').getByRole('button', { name: 'Открыть сообщение' }).click()
  assert.equal((await state()).links.at(-1), 'post:123:17')
  await click('Закрыть')
  await page.locator('.view-tabs').getByText('Telegram', { exact: true }).click()
  await choose.click()
  await page.getByLabel('Найти группу').fill('второй')
  await page.getByRole('button', { name: /Второй форум/ }).click()
  await page.getByText(/В публичных группах/).waitFor()
  await row('Другое имя').click()
  await profile.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await confirmSave(false)
  const updated = (await state()).data
  assert.equal(updated.contacts.length, 2)
  assert.equal(updated.desktopPosts['1001'], 'post:124:34')
  assert.deepEqual(
    updated.contacts.find((c) => c.tgId === '1001'),
    { ...first, conferences: ['Тестовый форум', 'Второй форум'] },
  )
  await page.locator('.view-tabs').getByText('Картотека', { exact: true }).click()
  await page.locator('.roster').getByText('Алёна Примерова').click()
  await click('Удалить контакт')
  await click('Удалить')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal((await state()).data.desktopPosts['1001'], undefined)
  assert.deepEqual((await state()).unexpected, [])
}

const server = await preview({
  root,
  configFile: false,
  envFile: false,
  logLevel: 'error',
  build: { outDir: process.env.CONTACT_TEST_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false },
})
let browser
try {
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || process.env.CHROMIUM || undefined,
    headless: true,
  })
  const page = await browser.newPage({
    viewport: { width: 1060, height: 790 },
    locale: 'ru-RU',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Внешний запрос в автономном тесте')
    return route.abort()
  })
  await page.addInitScript(installBridge)
  await page.goto(origin)
  await exercise(page)
  assert.deepEqual(errors, [])
  console.log(
    'OK: Telegram Desktop, отмена, пустой экспорт, поиск, ссылки, выбор и повторное сохранение',
  )
} finally {
  try {
    await browser?.close()
  } finally {
    await server.close()
  }
}
