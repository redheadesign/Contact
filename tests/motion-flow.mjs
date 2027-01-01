import assert from 'node:assert/strict'

// Sample real browser animations at the commit, before a slow CI machine
// can finish them. No change to timings or animation APIs in the application.
export async function exerciseMotion(page, snapshot) {
  const button = name => page.getByRole('button', { name, exact: true })
  const rail = page.locator('.rail')
  const rows = page.locator('.directory .list-view__item')
  const panel = page.locator('.detail-pane .pane:not([hidden])')
  const search = page.getByRole('textbox', { name:'Поиск', exact:true })
  const nav = name => rail.getByRole('button', { name, exact:true })
  const settle = () => page.evaluate(async () => {
    await new Promise(requestAnimationFrame)
    await Promise.allSettled(document.getAnimations().filter(a =>
      a.effect?.getComputedTiming().endTime < 1000).map(a => a.finished))
  })
  const aligned = async () => {
    await settle()
    const active = await rail.locator('[aria-current=page]').boundingBox()
    const background = await rail.locator('.rail-highlight').boundingBox()
    for (const key of ['x','y','width','height'])
      assert.ok(Math.abs(active[key] - background[key]) < 1, 'Indicator ' + key)
  }

  await page.emulateMedia({ colorScheme:'light', reducedMotion:'no-preference' })
  await page.evaluate(() => {
    const contacts = Array.from({length:42},(_,i) => ({
      id:crypto.randomUUID(), name:'Профиль ' + (i+1), tgId:String(i+1), telegram:'',
      company:i%2 ? 'Альфа-Банк' : 'Т-Банк', role:'Дизайнер', manual:['company','role'],
      source:'Профиль', channelSource:'', channel:'', bio:'', updatedAt:'2026-01-01T10:00:00Z',
      conferences:['Конференция'], exportable:false,
    }))
    window.fixture.data={contacts,deleted:{}}
  })
  await page.getByLabel('Пароль', {exact:true}).fill('fixture-vault')
  await button('Открыть').click()
  await rows.first().waitFor()
  await aligned()
  await page.evaluate(() => {
    const events = window.transitions = []
    document.addEventListener('transitionrun', event => {
      if (event.target.matches('.rail-highlight')) events.push('rail')
    })
    const observer = new MutationObserver(() => {
      for (const sel of ['.pane-body','.profile-portrait']) {
        const node = document.querySelector('.pane:not([hidden]) ' + sel)
        if (node?.getAnimations().some(a => a.playState === 'running')) events.push(sel)
      }
    })
    observer.observe(document.querySelector('.detail-pane'),{subtree:true,childList:true})
  })

  await rows.nth(18).click()
  const top = () => page.locator('.directory-scroll').evaluate(el => el.scrollTop)
  const position = await top()
  assert.ok(position > 0)
  await nav('Спросить Codex').click()
  await panel.locator('.codex-chat').waitFor()
  await aligned()
  const events = await page.evaluate(() => window.transitions)
  for (const name of ['rail','.pane-body','.profile-portrait']) assert.ok(events.includes(name), name)
  await nav('Архив').click()
  await panel.locator('.archive-empty').waitFor()
  await snapshot(page, 'archive-empty')
  await nav('Картотека').click()
  await panel.getByRole('heading', {name:'Профиль 19',exact:true}).waitFor()
  assert.equal(await top(),position)
  assert.equal(await panel.count(),1)
  await aligned()

  // Search should switch the focused contact without a succession of bounces.
  await page.evaluate(() => { window.transitions.length = 0 })
  await search.fill('Профиль 3')
  await search.fill('Профиль 305')
  await page.locator('.directory-empty').waitFor()
  await search.fill('Профиль 32')
  await panel.getByRole('heading', {name:'Профиль 32',exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(() => window.transitions),[])
  await button('Очистить поиск').click()
  assert.ok(await search.evaluate(el => el === document.activeElement))
  await settle()

  await page.setViewportSize({width:700,height:580})
  await page.emulateMedia({ colorScheme:'dark', reducedMotion:'reduce' })
  await aligned()
  await page.evaluate(() => { window.transitions.length = 0 })
  await rows.first().click()
  await nav('Спросить Codex').click()
  await panel.locator('.codex-chat').waitFor()
  await nav('Настройки').click()
  await aligned()
  await snapshot(page, 'settings-compact')
  await nav('Картотека').click()
  await aligned()
  assert.deepEqual(await page.evaluate(() => window.transitions),[])
  assert.deepEqual(await page.evaluate(() => window.fixture.failures),[])
  await page.setViewportSize({width:1080,height:820})
  await page.emulateMedia({reducedMotion:'no-preference'})
  console.log('OK: переходы, позиция списка, фокус поиска, узкое окно и уменьшение движения')
}
