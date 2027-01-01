import assert from 'node:assert/strict'

// Four profiles have current job evidence. Names alone do not add fields.
export async function exerciseBattery(page, snapshot) {
  const button = name => page.getByRole('button', { name, exact: true })
  const sort = button('Сортировка по заполненности')
  const item = name => page.getByRole('menuitemradio', { name, exact: true })
  const rows = page.locator('.roster .list-view__item')
  const names = rows.locator('.contact-name__text')
  const list = page.locator('.directory-scroll')
  // The kit recycles rows, so read the first hundred contacts in visual
  // order as the list scrolls. A page must never mount all 3,180 profiles.
  const readNames = () => list.evaluate(async node => {
    const seen = new Map()
    const frame = () => new Promise(requestAnimationFrame)
    const top = node.getBoundingClientRect().top
    for (let y = 0; y < node.scrollHeight && seen.size < 100; y += node.clientHeight * .8) {
      node.scrollTop = y
      await frame()
      await frame()
      const visible = Array.from(node.querySelectorAll('.list-view__item'))
        .map(row => ({row, box: row.getBoundingClientRect()}))
        .filter(({box}) => box.bottom > top && box.top < top + node.clientHeight)
        .sort((a,b) => a.box.top - b.box.top)
      for (const {row} of visible)
        seen.set(row.dataset.key, row.querySelector('.contact-name__text').textContent)
    }
    node.scrollTop = 0
    await frame()
    await frame()
    return [...seen.values()].slice(0,100)
  })
  await names.first().waitFor()
  assert.ok(await rows.count() < 100)
  const initial = await readNames()
  assert.equal(initial.length, 100)
  assert.match(initial[0], /Анна/)
  assert.equal(initial[99], 'Гость 100')

  await sort.press('Enter')
  await item('Сначала пустые').waitFor()
  await snapshot(page, 'sort')
  assert.equal(await item('Исходный порядок').getAttribute('aria-checked'), 'true')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await item('Сначала пустые').waitFor({ state: 'hidden' })
  // The four filled cards move behind all 3176 less complete matches.
  assert.deepEqual(await readNames(), [
    ...initial.slice(4), 'Гость 101', 'Гость 102', 'Гость 103', 'Гость 104',
  ])

  await button('Т-Банк 2').click()
  assert.deepEqual(await readNames(), [initial[1], initial[0]])
  await sort.click()
  assert.equal(await item('Сначала пустые').getAttribute('aria-checked'), 'true')
  await item('Сначала полные').click()
  await item('Сначала полные').waitFor({ state: 'hidden' })
  assert.deepEqual(await readNames(), initial.slice(0, 2))
  await button('Сбросить фильтры').click()
  await sort.click()
  assert.equal(await item('Сначала полные').getAttribute('aria-checked'), 'true')
  await item('Исходный порядок').click()
  await item('Исходный порядок').waitFor({ state: 'hidden' })
  assert.deepEqual(await readNames(), initial)

  const field = page.getByRole('textbox',{name:'Поиск',exact:true})
  const detail = page.getByRole('region',{name:'Контакт',exact:true})
  const chosen = name => detail.getByRole('heading',{name,exact:true}).waitFor()
  await field.click()
  await field.press('ArrowDown')
  await page.keyboard.press('End')
  await chosen('Гость 3180')
  await page.keyboard.press('ArrowUp')
  await chosen('Гость 3179')
  await page.keyboard.press('PageUp')
  await page.waitForFunction(() => {
    const name = document.activeElement?.querySelector('.brief[aria-current] .contact-name__text')?.textContent
    return name && name !== 'Гость 3179' &&
      document.querySelector('.profile-identity')?.textContent.includes(name)
  })
  await field.fill('Гость 3')
  // The third record is named Сергей, so 13 is the first matching guest.
  await chosen('Гость 13')
  await page.waitForFunction(() => document.querySelector('.directory-scroll').scrollTop === 0)
  await field.press('Escape')
  assert.equal(await field.inputValue(), '')
  await chosen('Анна')
  await field.press('ArrowDown')
  assert.equal(await page.locator('.list-view__item:focus .contact-name__text').textContent(),'Анна')
  console.log('OK: сортировка по заполненности, клавиатура, вся картотека, фильтры и сброс')
}
