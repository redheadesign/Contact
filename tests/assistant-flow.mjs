import assert from 'node:assert/strict'

export async function exerciseAssistant(page, snapshot) {
  const button = name => page.getByRole('button', { name, exact:true })
  const panel = name => page.getByRole('region',{ name, exact:true })
  const card = name => page.locator('.roster .list-view__item').filter({ hasText:name })
  const close = () => button('Назад').click()
  const chat = panel('Спросить Codex')
  const ask = () => button('Спросить Codex').click()
  const question = 'Хочу устроиться продуктовым дизайнером в Т-Банк'
  const field = page.getByLabel('Вопрос для Codex')
  await page.evaluate(() => {
    const contacts = [
      {name:'Анна Демо',bio:'Продуктовый дизайнер в Т-Банке. Мой канал — @design_demo'},
      {name:'Константин Демо',company:'Тинькофф',role:'Head of Design'},
      {name:'Вера Демо',company:'Т-Банк',role:'Рекрутер'},
      {name:'Олег Демо',company:'Т-Банк',role:'Аналитик'},
      {name:'Личный Демо',company:'Т-Банк',role:'Дизайнер'},
      {name:'Нет профиля',source:'Telegram Web',channelSource:'Не проверен'},
      {name:'Пустой Демо'},
      {name:'Светлана Демо',company:'Альфа-Банк',role:'Product Designer'},
    ].map((details, i) => ({
      id:crypto.randomUUID(), tgId:String(i+51), telegram:'', company:'', role:'', channel:'',
      channelSource:'', bio:'', updatedAt:'2026-02-01T10:00:00.000Z',
      conferences:['Тестовый чат'], manual:[], source:'Профиль', exportable:true, ...details,
    }))
    window.fixture.data={contacts,deleted:{},mcp:true}
  })
  await page.getByLabel('Пароль', {exact:true}).fill('fixture-vault')
  await button('Открыть').click()
  await card('Личный Демо').click()
  await button('Другие действия').click()
  await button('Личное в архив').click()
  await card('Личный Демо').waitFor({state:'hidden'})
  await button('Разбор контактов').click()
  await button('Проанализировать всё').click()
  await panel('Разбор контактов').getByText(/Проверено 7/).waitFor()
  await snapshot(page,'analysis-all')
  await close()
  assert.equal(await page.locator('.roster .list-view__item').count(),6)
  assert.equal(await card('Нет профиля').count(),1)
  await card('Анна Демо').locator('.battery.n5').waitFor()
  const state = await page.evaluate(() => window.fixture)
  assert.equal(state.data.contacts.length,8)
  assert.equal(state.data.contacts[0].channel,'@design_demo')
  assert.equal(state.data.reviews['tg:55'].archived,'personal')
  assert.equal(state.data.reviews['tg:57'].archived,'empty')
  assert.equal(state.webOpens,0)
  assert.deepEqual(state.questions,[])
  await snapshot(page,'after-analysis')
  await button('Архив').click()
  await button('Вернуть Пустой Демо').waitFor()
  await snapshot(page,'archive')
  await page.locator('.archive-tabs').getByText('Автоматически').click()
  assert.equal(await button('Вернуть Личный Демо').count(),0)
  await button('Вернуть Пустой Демо').click()
  await button('Вернуть Пустой Демо').waitFor({state:'hidden'})
  await close()
  await button('Разбор контактов').click()
  await button('Проанализировать всё').click()
  await panel('Разбор контактов').waitFor()
  await close()
  await card('Пустой Демо').waitFor()
  await ask()
  await button(question).click()
  assert.deepEqual(await page.evaluate(()=>window.fixture.questions),[])
  assert.equal(await field.inputValue(),question)
  await button('Отправить').click()
  await chat.getByText('Найдено 4').waitFor()
  await snapshot(page,'assistant')
  assert.equal(await button('Открыть Личный Демо').count(),0)
  assert.equal(await button('Открыть Светлана Демо').count(),0)
  assert.match(await chat.locator('.codex-result').first().textContent(),/Анна Демо/)
  await button('Открыть Анна Демо').click()
  await panel('Контакт').getByRole('button', {name:'@design_demo',exact:true}).waitFor()
  await close()
  await chat.getByText('Найдено 4').waitFor()
  await field.fill('Только рекрутеры')
  await field.press('Enter')
  await chat.getByText('Найдено 1').waitFor()
  assert.equal(await button('Открыть Вера Демо').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.fixture.questions),[
    {question,previous:null}, {question:'Только рекрутеры',previous:question},
  ])
  await page.evaluate(()=> {window.fixture.stall = true})
  await field.fill('Другая компания')
  await button('Отправить').click()
  await button('Отмена').click()
  await chat.getByText('Найдено 1').waitFor()
  await button('Очистить историю').click()
  await close()
  await page.evaluate(()=> {window.fixture.missingCodex=true})
  await ask()
  await chat.getByText('Codex не найден. Доступен локальный поиск.').waitFor()
  await button(question).click()
  await button('Отправить').click()
  await chat.getByText('Найдено 4').waitFor()
  await close()
  await page.evaluate(()=>{window.fixture.pending={id:'fixture-insight',tool:'analyze_contacts',filters:{}}})
  await panel('Сводка для ассистента').waitFor()
  await button('Передать сводку').click()
  await panel('Сводка для ассистента').waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.fixture.summary.report.total),7)
  assert.deepEqual(await page.evaluate(()=>window.fixture.failures),[])
  console.log('OK: локальный анализ, архив, восстановление, чат, уточнения, отмена, автономный поиск, изоляция от MCP')
}
