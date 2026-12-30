import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const server = await preview({ preview: { port: 0, host: '127.0.0.1', open: false } })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  headless: true,
})
const url = server.resolvedUrls.local[0]
const dir = 'artifacts/screens'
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
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: dir + '/' + name + '.png' })
  }
  await page.getByText('Анна Соколова').first().waitFor()
  await snap('contacts')
  assert.equal(await page.getByRole('row').count(), 5)
  await get('Фильтры').click()
  await page.getByRole('dialog').getByLabel('Должность').selectOption({ label: 'CTO' })
  await snap('filter')
  await get('Показать · 1').click()
  await page.getByText('Илья Миронов').first().click()
  await snap('profile')
  await get('Изменить').click()
  await page.getByRole('dialog').getByLabel('Компания').fill('Orbit')
  await get('Сохранить').click()
  await page.getByText('CTO · Orbit').first().waitFor()
  await get('Сбросить фильтры').click()
  await get('Добавить контакт').click()
  await page.getByLabel('Имя', { exact: true }).fill('Тестовый контакт')
  await page.getByRole('dialog').getByLabel('Описание').fill('CTO в Example. Мой канал — @my_demo')
  await get('Сохранить').click()
  await page.getByText('Тестовый контакт').first().click()
  await page.getByText('@my_demo', { exact: true }).waitFor()
  await get('Удалить контакт').click()
  await get('Удалить').click()
  assert.equal(await page.getByRole('row').count(), 5)
  await page.setViewportSize({ width: 700, height: 580 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(150)
  await snap('compact-dark')
  assert.deepEqual(errors, [])
  console.log('PASS · пять контактов, фильтры, правка, добавление, подсказки, удаление')
} finally {
  await browser.close()
  await server.close()
}
