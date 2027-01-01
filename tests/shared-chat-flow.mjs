import assert from 'node:assert/strict'

// No real Web K navigation. Test the IPC payloads captured by the mock bridge.
export async function exerciseSharedChats(page, snapshot) {
  const button = name => page.getByRole('button',{name,exact:true})
  const find = name => page.locator('.directory .roster .list-view__item').filter({ hasText:name })
  await page.evaluate(() => {
    const f = window.fixture
    const person = (name, tgId, conferences) => ({
      id:crypto.randomUUID(), name, tgId, conferences, source:'Telegram Web',
      role:'',company:'',telegram:'',channel:'',channelSource:'Не проверен',
      updatedAt:'2026-02-01T10:00:00.000Z',bio:'',manual:[],exportable:false,
    })
    const legacy = person('Архивная запись','34',['Чат A','Две группы','Старый чат'])
    const member = person('Автор','38',['Форум','Проект '.repeat(15).trim()])
    member.chatRefs=[{id:'-21',title:'Форум'},{id:'-22',title:'Форум'},{id:'-23',title:member.conferences[1]}]
    member.channel='@test_demo'
    member.channelSource='Профиль'
    member.channelState='available'
    member.channelPeerId='-31'
    member.channelPosts=[{text:'Новости',date:new Date().toISOString(),target:'post:31:99'},
      {text:'Я дизайнер в Т-Банке', date:new Date(Date.now()-86400000).toISOString(),authored:true,target:'post:31:88'}]
    f.data={contacts:[legacy,member],deleted:{}}
    f.webLogin=true
    f.folders=0
    const original=window.__TAURI_INTERNALS__.invoke
    window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
      if(command==='telegram_web_groups'){
        f.folders++
        return {state:'ready',groups:[
          {id:'-11',title:'Чат A'}, {id:'-12',title:'Две группы'}, {id:'-13',title:'Две группы'},
        ]}
      }
      return original(command,args)
    }
  })
  await page.getByLabel('Пароль',{exact:true}).fill('fixture-vault')
  await button('Открыть').click()
  await find('Архивная запись').click()
  assert.equal(await page.evaluate(()=>window.fixture.folders),0)
  await button('Открыть чат Чат A').click()
  await page.waitForFunction(()=>window.fixture.opened.length===1)
  await button('Открыть чат Чат A').click()
  assert.equal(await page.evaluate(()=>window.fixture.folders),1)
  await button('Открыть чат Две группы').click()
  await page.getByText(/есть одноимённые группы/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.fixture.opened),['group:-11','group:-11'])
  assert.deepEqual(await page.evaluate(()=>window.fixture.webPages),[])
  await find('Автор').click()
  assert.equal(await page.getByText(/есть одноимённые группы/).count(),0)
  const groups = button('Открыть чат Форум')
  assert.equal(await groups.count(),2)
  await groups.nth(1).click()
  assert.equal(await page.evaluate(()=>window.fixture.opened.at(-1)),'group:-22')
  assert.ok(await page.locator('.profile-groups').evaluate(node => node.scrollWidth <= node.clientWidth+1))
  await button('Источник компании Т-Банк').click()
  const line = page.locator('.profile-evidence').getByRole('button',{name:/Открыть публикацию/})
  await line.click()
  assert.equal(await page.evaluate(()=>window.fixture.opened.at(-1)),'post:31:88')
  assert.deepEqual(await page.evaluate(()=>window.fixture.batches),[])
  await snapshot(page,'channel-citation')
  console.log('OK: старые группы, одноимённые чаты, длинные названия, ссылка на источник вывода')
}
