import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const server = await preview({
  build: { outDir: process.env.CONTACT_TEST_DIST || 'dist' },
  preview: { port: 0, host: '127.0.0.1', open: false },
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  headless: true,
})
const url = server.resolvedUrls.local[0]
const dir = process.env.CONTACT_TEST_SCREENS || 'artifacts/screens'
await mkdir(dir, { recursive: true })
try {
  const page = await browser.newPage({ viewport: { width: 1060, height: 790 }, locale: 'ru-RU' })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  await page.goto(url)
  const get = (name) => page.getByRole('button', { name, exact: true })
  const rows = page.locator('.roster [role="row"], .roster [role="option"]')
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' })
  }
  const filters = page.getByRole('region', { name: 'Фильтры' })
  const field = (name) => filters.getByRole('button', { name: new RegExp(name) })
  const option = (name) => page.getByRole('option', { name, exact: true })
  const menu = page.locator('.filter-options')
  const choose = async (name) => {
    await option(name).click()
    await menu.waitFor({ state: 'hidden' })
  }
  const checkMenu = async (direction) => {
    await menu.waitFor()
    await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    assert.equal(await menu.getAttribute('data-placement'), direction)
    const box = await menu.boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height)
  }
  await page.getByText('Анна Соколова').first().waitFor()
  const [book, telegram, settings] = await Promise.all(
    ['Картотека', 'Telegram', 'Настройки'].map(name => get(name).boundingBox()),
  )
  assert.ok(book.y < telegram.y && telegram.y < settings.y && book.x === telegram.x && book.x === settings.x)
  assert.equal(await page.getByRole('dialog').count(), 0)
  const detail = page.getByRole('region', {name:'Контакт',exact:true})
  await detail.getByText('Анна Соколова').waitFor()
  const divider = page.getByRole('separator')
  const left = page.locator('.directory')
  const initialWidth = (await left.boundingBox()).width
  await divider.press('ArrowRight')
  await page.waitForFunction(w => document.querySelector('.directory').clientWidth > w, initialWidth)
  await divider.press('ArrowLeft')
  await page.keyboard.press('Control+k')
  const search = page.getByRole('textbox', { name: 'Поиск', exact: true })
  assert.ok(await search.evaluate(el => el === document.activeElement))
  await search.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await detail.getByText('Илья Миронов').waitFor()
  await page.keyboard.press('ArrowUp')
  await detail.getByText('Анна Соколова').waitFor()
  await search.fill('Ким')
  await detail.getByText('Майя Ким').waitFor()
  await get('Настройки').click()
  await get('Назад').click()
  assert.equal(await search.inputValue(), 'Ким')
  await get('Очистить поиск').click()
  await detail.getByText('Анна Соколова').waitFor()
  await snap('contacts')
  assert.equal(await rows.count(), 5)
  await get('Фильтры').click()
  await field('Должность').waitFor()
  await snap('filters-default')
  const triggers = filters.locator('[data-slot="select-trigger"]')
  assert.equal(await triggers.count(), 5)
  for (const trigger of await triggers.all()) {
    const box = await trigger.boundingBox()
    const icon = await trigger.locator('svg').boundingBox()
    const inset = box.x + box.width - icon.x - icon.width
    assert.ok(inset >= 14 && inset <= 16, 'Отступ стрелки ' + inset)
    assert.ok(Math.abs(box.y + box.height / 2 - (icon.y + icon.height / 2)) < 1)
  }
  const before = await field('Компания').boundingBox()
  await field('Должность').click()
  await checkMenu('bottom')
  await snap('filters-menu')
  await choose('CTO')
  assert.deepEqual(await field('Компания').boundingBox(), before)
  await field('Личный канал').click()
  await choose('Канал не указан')
  await field('Личный канал').click()
  await choose('Любой')
  await field('Компания').press('Enter')
  await option('Flow').waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await field('Компания').waitFor()
  await snap('filter')
  await get('Показать 1').click()
  await page.getByText('Илья Миронов').first().click()
  await snap('profile')
  await get('Изменить').click()
  await page.locator('.pane').getByRole('textbox', { name: 'Компания', exact: true }).fill('Orbit')
  await get('Сохранить').click()
  await page.getByText('CTO, Orbit').first().waitFor()
  await get('Сбросить фильтры').click()
  await get('Добавить контакт').click()
  await page.getByLabel('Имя', { exact: true }).fill('Тестовый контакт')
  await page.locator('.pane').getByLabel('Описание').fill('CTO в Example. Мой канал — @my_demo')
  const longName = 'Форум ' + 'о продуктах и технологиях '.repeat(4).trim()
  const conferences = Array.from({ length: 28 }, (_, i) => 'IT Conference ' + (10 + i))
  await page.getByLabel('Конференции').fill([...conferences, longName].join(', '))
  await get('Сохранить').click()
  await get('Фильтры').click()
  await field('Конференция').click()
  await option(longName).scrollIntoViewIfNeeded()
  assert.ok(await menu.evaluate((el) => el.scrollHeight > el.clientHeight))
  await choose(longName)
  const selected = field('Конференция').locator('[data-slot="select-value"]')
  assert.ok(
    await selected.evaluate(
      (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
    ),
  )
  await get('Показать 1').click()
  await get('Сбросить фильтры').click()
  await page.getByText('Тестовый контакт').first().click()
  await page.getByText('@my_demo', { exact: true }).waitFor()
  await get('Другие действия').click()
  await get('Удалить контакт').click()
  await get('Удалить').click()
  assert.equal(await rows.count(), 5)
  await page.setViewportSize({ width: 700, height: 580 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('.toast').waitFor({ state: 'hidden' })
  await rows.last().click()
  await rows.first().hover()
  await rows.first().evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  assert.equal(await rows.first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(44, 45, 53)')
  await snap('compact-dark')
  await get('Фильтры').click()
  await filters.waitFor()
  await snap('filters-compact-dark')
  const body = await filters.locator('.pane-scroll').boundingBox()
  const actions = await filters.locator('.actions').boundingBox()
  assert.ok(actions.y + actions.height <= body.y + body.height)
  await field('Заполненность').press('Enter')
  await checkMenu('top')
  await snap('filters-menu-dark')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await menu.waitFor({ state: 'hidden' })
  assert.match(await field('Заполненность').innerText(), /5 из 5/)
  await get('Сбросить').click()
  await filters.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('PASS пять контактов, фильтры, правка, добавление, подсказки, удаление')
} finally {
  await browser.close()
  await server.close()
}
