import assert from 'node:assert/strict'

// Four profiles have current job evidence. Names alone do not add fields.
export async function exerciseBattery(page, snapshot) {
  const button = name => page.getByRole('button', { name, exact: true })
  const sort = button('Сортировка по заполненности')
  const item = name => page.getByRole('menuitemradio', { name, exact: true })
  const rows = page.locator('.roster .list-view__item')
  const names = rows.locator('.contact-name__text')
  await names.first().waitFor()
  const initial = await names.allTextContents()
  assert.equal(initial.length, 100)
  assert.match(initial[0], /Анна/)

  await sort.press('Enter')
  await item('Сначала пустые').waitFor()
  await snapshot(page, 'sort')
  assert.equal(await item('Исходный порядок').getAttribute('aria-checked'), 'true')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await item('Сначала пустые').waitFor({ state: 'hidden' })
  // The four filled cards move behind all 3176 less complete matches.
  assert.deepEqual(await names.allTextContents(), [
    ...initial.slice(4), 'Гость 101', 'Гость 102', 'Гость 103', 'Гость 104',
  ])

  await button('Т-Банк 2').click()
  assert.deepEqual(await names.allTextContents(), [initial[1], initial[0]])
  await sort.click()
  assert.equal(await item('Сначала пустые').getAttribute('aria-checked'), 'true')
  await item('Сначала полные').click()
  await item('Сначала полные').waitFor({ state: 'hidden' })
  assert.deepEqual(await names.allTextContents(), initial.slice(0, 2))
  await button('Сбросить фильтры').click()
  await sort.click()
  assert.equal(await item('Сначала полные').getAttribute('aria-checked'), 'true')
  await item('Исходный порядок').click()
  await item('Исходный порядок').waitFor({ state: 'hidden' })
  assert.deepEqual(await names.allTextContents(), initial)
  console.log('OK: сортировка по заполненности, клавиатура, вся картотека, фильтры и сброс')
}
