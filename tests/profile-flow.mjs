import assert from 'node:assert/strict'

// The Telegram and model replies are both synthetic. No external traffic or actual vault.
export async function exerciseProfiles(page, snapshot) {
  const button = name => page.getByRole('button',{name,exact:true})
  const consent = page.getByText('Разрешаю отправить данные в Codex через OpenAI')
  const option = page.getByRole('checkbox', {name:'Разрешаю отправить данные в Codex через OpenAI'})
  await page.evaluate(() => {
    const s = window.fixture
    const contacts = ['Мария', 'Антон', 'Дарья', 'Максим', 'Алёна'].map((name,i) => ({
      id:crypto.randomUUID(),tgId:String(i+11),name,source:'Telegram Web',
      role:'',company:'',telegram:'',channel:'',channelSource:'Не проверен',
      conferences:['Демо'],updatedAt:'2026-02-01T10:00:00.000Z',
      bio:'',manual:[],exportable:false,
    }))
    s.data = {contacts,deleted:{},reviews:{'tg:15':{archived:'personal'}}}
    s.webLogin = true
    s.reads = []
    s.poolClosed = 0
    const call = window.__TAURI_INTERNALS__.invoke
    window.__TAURI_INTERNALS__.invoke = async (command,args) => {
      // Short queues stay on lane zero. Both pause and completion must
      // still relinquish the grant for that run before another read.
      if (command === 'telegram_web_pool') {
        if (args.workers !== 0 || args.runId !== s.data.profileRun?.id)
          throw new Error('Unexpected reader pool change')
        s.poolClosed++
        return 0
      }
      if (command === 'telegram_web_profile') {
        if (!s.consent || s.webVisible || args.runId !== s.data.profileRun.id || args.channel!=='linked')
          throw new Error('Invalid web profile scope')
        s.reads.push(args.id)
        if (args.id==='12' && s.reads.length===2) await new Promise(resolve => {s.unblock=resolve})
        if (args.id==='13') return {status:'unavailable'}
        const post = {text:'Наша команда в Т-Банке развивает платежи',date:new Date().toISOString(),authored:true}
        return {status:'ok',id:args.id,bio:args.id==='11' ? 'Я продуктовый дизайнер в Т-Банке @secret_handle' :
          args.id==='12' ? 'Аналитик в Ozon' : 'Привет!',
          ...(args.id==='11' ? {channelState:'available',channel:'@my_channel',channelTitle:'Канал о дизайне',
            channelBio:'Мы делаем продукты в Т-Банке', channelPosts:[post]} : {channelState:'none'})}
      }
      if (command==='telegram_web_cancel') s.unblock?.()
      return call(command,args)
    }
  })
  await page.getByLabel('Пароль',{exact:true}).fill('fixture-vault')
  await button('Открыть').click()
  await button('Разбор контактов').click()
  assert.ok(await option.isChecked())
  assert.ok(await button('Обновить и разобрать все').isEnabled())
  await consent.click()
  assert.ok(await button('Обновить и разобрать все').isDisabled())
  assert.deepEqual(await page.evaluate(()=>window.fixture.reads),[])
  await consent.click()
  await snapshot(page,'telegram-start')
  await page.evaluate(()=>{window.fixture.consent=true})
  await button('Обновить и разобрать все').click()
  await page.waitForFunction(()=>!!window.fixture.unblock)
  const meter = page.getByRole('progressbar',{name:'Профили Telegram'})
  assert.equal(await meter.getAttribute('aria-valuemax'),'4')
  assert.equal(await meter.getAttribute('aria-valuenow'),'1')
  await snapshot(page,'telegram-progress')
  const fraction = await meter.evaluate(async el => {
    const fill = el.querySelector('[data-slot=progress-bar-fill]')
    await Promise.allSettled(fill.getAnimations().map(a => a.finished))
    const track = fill.parentNode.getBoundingClientRect()
    return (fill.getBoundingClientRect().right - track.left) / track.width
  })
  assert.ok(Math.abs(fraction - .25) < .003)
  await button('Пауза').click()
  await page.getByText('Обновление на паузе').waitFor()
  assert.equal(await page.evaluate(()=>window.fixture.poolClosed),1)
  assert.deepEqual(await page.evaluate(()=>[window.fixture.batches.length, window.fixture.data.profileRun.items[0].state]),[0,'ready'])
  assert.ok(await option.isChecked())
  const resume = page.locator('.run-card').getByRole('button',{name:'Продолжить',exact:true})
  assert.ok(await resume.isEnabled())
  assert.ok(await resume.evaluate(button=>{
    const card=button.closest('.run-card')
    const style=getComputedStyle(card)
    return Math.abs(button.getBoundingClientRect().width - card.clientWidth +
      parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)) < 2
  }))
  assert.equal(await page.getByRole('button',{name:/Остановить без отправки|Завершить разбор/}).count(),0)
  assert.equal(await page.getByText('Codex на паузе').count(),0)
  await snapshot(page,'telegram-paused')
  await consent.click()
  assert.ok(await resume.isDisabled())
  assert.equal(await page.evaluate(()=>window.fixture.batches.length),0)
  await consent.click()
  await button('Продолжить').click()
  await page.getByText('Ответы Codex получены').waitFor()
  assert.equal(await page.evaluate(()=>window.fixture.poolClosed),2)
  await snapshot(page,'telegram-finish')
  const result = await page.evaluate(()=>({
    calls:window.fixture.batches,reads:window.fixture.reads,
    opens:window.fixture.webOpens, card:window.fixture.data.contacts[0],
    done:!window.fixture.data.profileRun,stats:window.fixture.data.analysis.profiles,
  }))
  assert.deepEqual(result.reads,['11','12','12','13','14'])
  assert.equal(result.done,true)
  assert.equal(result.opens,0)
  assert.equal(result.calls.length,1)
  assert.equal(result.calls[0].batch.people.length,2)
  assert.ok(result.calls[0].batch.people[0].fragments.some(f=>f.source==='post'))
  assert.doesNotMatch(JSON.stringify(result.calls),/secret_handle|my_channel|Мария|Демо/)
  assert.equal(result.card.channel,'@my_channel')
  assert.equal(result.stats.loaded,3)
  assert.equal(result.stats.unavailable.length,1)
  await page.getByRole('button',{name:/Профиль недоступен\s*1/}).click()
  await page.getByRole('heading',{name:'Профиль недоступен',exact:true}).waitFor()
  console.log('OK: профили Telegram, пауза, публикации, Codex и список недоступных')
}
