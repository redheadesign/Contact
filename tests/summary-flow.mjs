import assert from 'node:assert/strict'

// Mirrors a sparse conference roster. No real data and no real network calls.
export async function exerciseSummary(page, snapshot) {
  const button = name => page.getByRole('button',{name,exact:true})
  const summary = page.getByRole('region',{name:'Сводка',exact:true})
  await page.evaluate(() => {
    const contacts = Array.from({length:3125}, (_,i) => ({
      id:crypto.randomUUID(), tgId:String(i+1000),
      name:'Участник ' + (i+1) + (i < 3 || i >= 500 && i < 514 || i >= 1000 && i < 1004 || i >= 2500 && i < 2504 ? ' | Дизайнер' : ''),
      telegram:'',company:'',role:'',bio:'',channel:'',channelSource:'Не проверен',
      conferences:['Тестовый чат'],updatedAt:'2026-02-01T10:00:00.000Z',
      source:'Telegram Web',manual:[],exportable:false,
    }))
    window.fixture.data={contacts,deleted:{},analysisDraft:{effort:'high',instruction:'Различай должности'}}
    const original = window.__TAURI_INTERNALS__.invoke
    window.__TAURI_INTERNALS__.invoke = async (command,args) => {
      if (command === 'codex_analyze' && window.fixture.batches.length === 1) window.fixture.pauseBatch = true
      return original(command,args)
    }
  })
  await page.getByLabel('Пароль',{exact:true}).fill('fixture-vault')
  await button('Открыть').click()
  await button('Разбор контактов').click()
  await page.getByRole('button',{name:/Режим/}).click()
  await page.getByRole('option',{name:'Только Codex',exact:true}).click()
  await page.getByText('Есть согласие каждого автора на разбор в OpenAI').click()
  await page.getByText(/С данными для Codex 25 из 3.125/).waitFor()
  await button('Настроить разбор').click()
  assert.equal(await page.getByLabel('Инструкция для Codex').inputValue(),'Различай должности')
  await page.getByRole('button',{name:/Модель/}).click()
  await page.getByRole('option',{name:'Model A',exact:true}).click()
  await snapshot(page,'choose-model')
  await page.evaluate(()=>{window.fixture.consent=true})
  await button('Разобрать все').click()
  await page.waitForFunction(()=>window.fixture.batches.length === 2)
  await button('Пауза').waitFor()
  await snapshot(page,'sparse')
  const progress = summary.getByRole('progressbar',{name:'Ответы Codex'})
  assert.equal(await progress.getAttribute('aria-valuenow'),'3')
  assert.equal(await progress.getAttribute('aria-valuemax'),'25')
  await summary.getByText('12%').waitFor()
  await summary.getByText('Партия 2 из 7').waitFor()
  await summary.getByText('В запросе 14').waitFor()
  await summary.getByRole('button',{name:/Без данных для Codex\s*3.100/}).click()
  await page.getByRole('heading',{name:'Без данных для Codex',exact:true}).waitFor()
  await button('Пауза').click()
  await summary.getByText('На паузе').waitFor()
  await summary.getByText('Разрешаю разбор в Codex через OpenAI').click()
  await button('Продолжить').click()
  await summary.getByText('Ответы Codex получены').waitFor()
  await summary.locator('.run-result').filter({ hasText:/25 из 3.125/ }).waitFor()
  const check = await page.evaluate(()=>({
    calls: window.fixture.batches.map(({batch,effort,model})=> [batch.people.length,effort,model,batch.instruction]),
    reviewed: Object.values(window.fixture.data.reviews).filter(r=>!!r.analyzedAt).length,
  }))
  assert.equal(check.reviewed,25)
  assert.deepEqual(check.calls,[3,14,14,4,4].map(n=>[n,'high','demo-a','Различай должности']))
  await snapshot(page,'sparse-done')
  console.log('OK: разреженная очередь, повтор партии после паузы и сохранение модели')
}
