import { describe, expect, it, vi } from 'vitest'
import type { Batch, Row, RunProgress } from './batchTypes'
import { begin, processRun, remaining } from './batches'
import { empty, keyFor, type Contact, type Data } from './model'
import { moveCard } from './review'
import { codexProgress, summarizeRun } from './summary'

const make = (i: number): Contact => ({
  ...empty(), tgId: String(800000 + i), telegram: '@not_for_codex', source: 'Профиль',
  name: 'Фамилия ' + i, conferences: ['Закрытый форум'],
  bio: 'Я дизайнер в Т-Банке', exportable: false, profileState:'checked', channelState:'none',
})
const start = (data: Data, cloud = true) => begin(data, new Set(data.contacts.map(keyFor)), {cloud,effort:'auto'})
const ok = (batch: Batch) => ({ rows: batch.people.map(({id}): Row => [id, 1, 1, 1, [1], [1]]) })
async function fixture(size: number) {
  let db = await start({contacts: Array.from({length:size}, (_,i) => make(i)), deleted:{}})
  let writes = 0
  const progress: RunProgress[] = []
  return {
    progress,
    read: () => db,
    replace: (value:Data) => { db = value },
    writes: () => writes,
    async run(request: (batch: Batch) => Promise<{rows: Row[]}>, signal = new AbortController().signal) {
      await processRun({read:() => db, commit: async update => { db = update(db); writes++ }, request, signal,
        onProgress: event => progress.push(event)})
    },
  }
}

describe('Первичная обработка', () => {
  it('обновление миниатюры чата не требует нового ответа по профилю',async()=>{
    const store=await fixture(1)
    await store.run(async b=>ok(b))
    const data=store.read()
    const repeated=await start({...data,contacts:data.contacts.map(c=>({...c,
      chatArt:[{title:c.conferences[0],id:'-123'}]}))})
    expect(summarizeRun(repeated)?.counts.reused).toBe(1)
    expect(remaining(repeated.analysis)).toBe(0)
  })
  it('подсказывает номера только в повторе и не принимает чужую компанию по этой подсказке', async () => {
    const cards=[make(1),{...make(2),bio:'Аналитик в Альфа-Банке'}, {...make(3),bio:'Дизайнер в Яндексе'}]
    let data=await start({contacts:cards,deleted:{}})
    const seen:Batch[]=[]
    await processRun({read:()=>data,commit:async apply=>{data=apply(data)},signal:new AbortController().signal,
      request:async b=>{
        seen.push(b)
        if (seen.length===1) return {rows:[[1,1,1,1,[1],[1]]]}
        const row = (i:number):Row=>{
          const [[cs,rs]]=b.codes![i]
          return [i+1,1,cs[0],rs[0],[1],[1]]
        }
        if (seen.length===2) {
          const wrong=row(1)
          wrong[2]=row(0)[2]
          return {rows:[row(0),wrong]}
        }
        return {rows:[row(0)]}
      }})
    expect(seen.map(b=>b.people.length)).toEqual([3,2,1])
    expect(seen[0]).not.toHaveProperty('codes')
    expect(seen[1].codes).toEqual([[[[1],[1]]],[[[2],[2]]]])
    expect(seen[2].codes).toEqual([[[[1],[1]]]])
    expect(seen[2].people[0].fragments).toEqual(seen[0].people[2].fragments)
    expect(JSON.stringify(seen)).not.toMatch(/not_for_codex|Закрытый форум|Фамилия/)
    expect(data.contacts.map(c=>c.company)).toEqual(['Т-Банк','Альфа-Банк','Яндекс'])
    expect(JSON.stringify(data)).not.toContain('"codes":')
    expect(remaining(data.analysis)).toBe(0)
  })

  it('после возобновления сохраняет 119 готовых ответов, повторяет только недостающий', async () => {
    const store=await fixture(120)
    let calls=0
    await expect(store.run(async batch=>{
      if (++calls===2) throw Error('лимит')
      const out=ok(batch)
      out.rows.pop()
      return out
    })).rejects.toThrow('лимит')
    expect(remaining(store.read().analysis)).toBe(1)
    const saved=JSON.parse(JSON.stringify(store.read()))
    store.replace(saved)
    const ids:string[]=[]
    await store.run(async batch=>{
      expect(batch.people).toHaveLength(1)
      ids.push(JSON.stringify(batch.people[0]))
      const out=ok(batch)
      out.rows[0][4]=[987654]
      return out
    })
    expect(new Set(ids).size).toBe(1)
    expect(ids).toHaveLength(3)
    expect(store.read().contacts.slice(0,119)).toEqual(saved.contacts.slice(0,119))
    expect(summarizeRun(store.read())?.counts).toMatchObject({codex:119,review:1})
    expect(remaining(store.read().analysis)).toBe(0)
    expect(store.read().analysis?.items[119]).toEqual({id:saved.contacts[119].id,state:'review'})
    const next=await start(store.read())
    expect(remaining(next.analysis)).toBe(1)
  },15000)

  it('оставляет запрос в очереди, если нет ни одного принятого ответа', async () => {
    const store=await fixture(10)
    await expect(store.run(async()=>({rows:[]}))).rejects.toThrow('не прошла проверку')
    expect(remaining(store.read().analysis)).toBe(10)
    expect(summarizeRun(store.read())?.counts.review).toBe(0)
    expect(store.read().analysis?.calls).toBe(3)
  })

  it('изменённая во время последней попытки карточка не попадает в спорные', async () => {
    const store=await fixture(3)
    let calls=0
    await store.run(async batch=>{
      const out=ok(batch)
      out.rows.pop()
      if (++calls===3) {
        const db=store.read()
        store.replace({...db,contacts:db.contacts.map((c,i)=>i===2?{...c,bio:'Исправлено'}:c)})
      }
      return out
    })
    expect(store.read().analysis?.items[2].state).toBe('changed')
    expect(store.read().contacts[2].bio).toBe('Исправлено')
  })
  it('продолжает очередь после истечения срока поста без повторной отправки старого текста', async () => {
    const now = Date.now()
    const old = {...make(1), bio:'', channelState:'available' as const, channelPosts:[{
      text:'Я аналитик в Сбере', date:new Date(now - 179 * 86400000).toISOString(), authored:true,
    }]}
    const group = await fixture(1)
    group.replace(await start({contacts:[old,make(2)],deleted:{}}))
    expect(remaining(group.read().analysis)).toBe(2)
    const time = vi.spyOn(Date, 'now').mockReturnValue(now + 2 * 86400000)
    try {
      await group.run(async batch => {
        expect(batch.people.map(p=>p.id)).toEqual([1])
        expect(batch.companies).toEqual(['Т-Банк'])
        return ok(batch)
      })
      expect(group.read().analysis?.items.map(i=>i.state)).toEqual(['changed','codex'])
      expect(group.read().contacts[1].proof?.company?.value).toBe('Т-Банк')
      expect(remaining(group.read().analysis)).toBe(0)
    } finally { time.mockRestore() }
  })

  it('исключает пустые карточки из прогресса и считает только проверенные ответы текущего запуска', async () => {
    const contacts = Array.from({length:3125}, (_,i) => ({
      ...make(i), bio: i < 3 || (i >= 500 && i < 522) ? 'Я дизайнер в Т-Банке' : '',
      profileState:'unavailable' as const,
    }))
    let data = await start({contacts,deleted:{}})
    const controller = new AbortController()
    await processRun({
      read: () => data, commit: async update => { data = update(data) }, signal: controller.signal,
      request: async batch => {
        if (batch.people.length === 22) controller.abort()
        return ok(batch)
      },
    })
    const summary = summarizeRun(data)!
    expect(codexProgress(summary.run)).toMatchObject({next:2,batches:7,total:25,answered:3,pending:22,percent:12})
    expect(summary.groups.empty).toHaveLength(3100)
    expect(summary.groups.checked).toHaveLength(3)
    expect(summary.groups.pending).toHaveLength(22)
    expect(Object.values(data.reviews!).filter(r => r.analyzedAt)).toHaveLength(3)
    expect(codexProgress((await start(data)).analysis!)).toMatchObject({total:22,answered:0,pending:22})
  },30000)

  it('фиксирует модель в очереди и не переиспользует вывод другой модели', async () => {
    const card = make(1)
    const keys = new Set([keyFor(card)])
    const options = {cloud:true, model:'demo-a', effort:'high' as const, instruction:'Пример'}
    let data = await begin({contacts:[card],deleted:{}},keys,options)
    await processRun({
      read: () => data, commit: async update => { data = update(data) }, signal: new AbortController().signal,
      request: async (batch, effort, model) => {
        expect([batch.instruction,effort,model]).toEqual(['Пример','high','demo-a'])
        return ok(batch)
      },
    })
    expect(remaining((await begin(data,keys,options)).analysis)).toBe(0)
    const changed = await begin(data,keys,{...options,model:'demo-b'})
    expect(remaining(changed.analysis)).toBe(1)
    expect(changed.reviews?.[keyFor(card)].analyzedAt).toBeUndefined()
    expect(data.reviews?.[keyFor(card)].analyzedAt).toBeTruthy()
  })

  it('показывает фактический запрос после локального разбора и пропуска изменившихся карточек', async () => {
    const store = await fixture(3)
    const db = store.read()
    const run = db.analysis!
    const local = Array.from({ length: 500 }, (_, i) => ({ id: 'local-' + i, state: 'local' as const }))
    store.replace({ ...db, contacts: db.contacts.slice(1), analysis: { ...run, items: [...local, ...run.items] } })
    await store.run(async batch => {
      expect(store.progress.at(-1)?.phase).toBe('waiting')
      expect(batch.people).toHaveLength(2)
      return ok(batch)
    })
    const base = { runId: run.id, batch: 2, retry: false }
    expect(store.progress).toEqual([
      { ...base, phase: 'preparing', size: 3 },
      { ...base, phase: 'waiting', size: 2 },
      { ...base, phase: 'checking', size: 2 },
      { ...base, phase: 'saving', size: 2 },
    ])
    expect(store.read().analysis).not.toHaveProperty('phase')
  })

  it('проверяет независимые прямые и косвенные выводы на смешанной базе и отбрасывает ложные связи', async () => {
    const date = new Date(Date.now() - 86400000).toISOString()
    const examples = [
      {bio:'Я дизайнер в Т-Банке'},
      {bio:'Мы в Т-Банке развиваем платежи', channelState:'available' as const,
        channelPosts:[{date, text:'Наша команда Т-Банка запустила переводы',authored:true}]},
      {bio:'Дизайнер в Т-Банке, больше не работаю там'},
      {bio:'Наша команда сделала продукт для Т-Банка'},
      {bio:'Вакансия в Т-Банке'},
    ]
    const contacts = Array.from({length:3000}, (_,i) => ({...make(i),...examples[i%examples.length]}))
    let data = await start({contacts,deleted:{}})
    await processRun({
      read: () => data, commit: async update => { data = update(data) },
      signal: new AbortController().signal,
      request: async batch => ({
        tokens: 123,
        // Even a model claiming every example is a current job must not be
        // able to turn a vacancy, contractor or former employee into a logo.
        rows: batch.people.map(({id,fragments}): Row => fragments.length > 1 ?
          [id,7,1,0,[1,2],[]] : [id,1,1,0,[1],[]]),
      }),
    })
    expect(data.analysis).toMatchObject({calls:6,tokens:738})
    expect(data.contacts.filter(c => c.company).length).toBe(1200)
    expect(data.contacts.every((c,i) => c.company === (i%5 < 2 ? 'Т-Банк' : ''))).toBe(true)
    expect(summarizeRun(data)?.counts.codex).toBe(3000)
  },60000)

  it('проверяет 3000 карточек, останавливается после третьей партии и продолжает из зашифрованного состояния', async () => {
    const store = await fixture(3000)
    const calls: number[] = []
    const controller = new AbortController()
    const invoke = async (batch: Batch) => {
      calls.push(batch.people.length)
      expect(batch.people[0].id).toBe(1)
      expect(batch.companies).toEqual(['Т-Банк'])
      expect(JSON.stringify(batch)).not.toMatch(/Закрытый форум|Фамилия|not_for_codex|80000|tgId|avatar/)
      return ok(batch)
    }
    await store.run(async batch => {
      if (calls.length === 3) { controller.abort(); return {rows:[]} }
      return invoke(batch)
    }, controller.signal)
    expect(remaining(store.read().analysis)).toBe(1500)
    store.replace(JSON.parse(JSON.stringify(store.read())))
    await store.run(invoke)
    expect(calls).toEqual(Array(6).fill(500))
    expect(store.progress.filter(p => p.phase === 'waiting').map(p => p.batch)).toEqual([1,2,3,4,4,5,6])
    expect(store.writes()).toBe(6)
    expect(summarizeRun(store.read())?.counts.codex).toBe(3000)
    expect(store.read().contacts.every(c => c.company === 'Т-Банк' && c.proof?.relation === 1)).toBe(true)
    const repeated = await start(store.read())
    expect(remaining(repeated.analysis)).toBe(0)
    expect(summarizeRun(repeated)?.counts.reused).toBe(3000)
  }, 60000)

  it('делит только переполненный запрос, повторяет пропуск и дубликат, затем возобновляет после лимита', async () => {
    const store = await fixture(10)
    const sizes: number[] = []
    await expect(store.run(async batch => {
      sizes.push(batch.people.length)
      if (sizes.length === 1) throw 'SPLIT'
      if (sizes.length === 4) throw Error('лимит')
      const result = ok(batch)
      if (sizes.length === 2) {
        result.rows.pop()
        result.rows.push(result.rows[0])
      }
      return result
    })).rejects.toThrow('лимит')
    expect(sizes).toEqual([10,5,2,5])
    expect(store.progress.filter(p => p.phase === 'waiting').map(p => [p.batch,p.size,p.retry]))
      .toEqual([[1,10,false], [1,5,false], [1,2,true], [1,5,false]])
    expect(store.progress.at(-1)?.phase).toBe('saving')
    expect(remaining(store.read().analysis)).toBe(5)
    expect(store.read().analysis?.calls).toBe(4)
    await store.run(async batch => { expect(batch.people).toHaveLength(5); return ok(batch) })
    expect(remaining(store.read().analysis)).toBe(0)
    expect(store.read().analysis?.calls).toBe(5)
  })

  it('не применяет устаревшие ответы после редактирования, удаления, архива и отзыва согласия', async () => {
    const store = await fixture(4)
    await store.run(async batch => {
      const current = store.read()
      const [a,b,,d] = current.contacts
      store.replace(moveCard({...current,contacts:[{...a,company:'Другое', manual:['company']}, b,d]},b,'manual'))
      return ok(batch)
    })
    expect(store.read().contacts[0].company).toEqual('Другое')
    expect(store.read().contacts[1].proof).toBeUndefined()
    expect(store.read().contacts[2].proof?.relation).toBe(1)
    expect(summarizeRun(store.read())?.counts.codex).toBe(1)
    expect(summarizeRun(store.read())?.counts.missing).toBe(1)
    const stopped = await fixture(2)
    const abort = new AbortController()
    await stopped.run(async batch => { abort.abort(); return ok(batch) }, abort.signal)
    expect(stopped.progress.map(p => p.phase)).toEqual(['preparing', 'waiting'])
    expect(stopped.writes()).toBe(0)
    expect(remaining(stopped.read().analysis)).toBe(2)
  })

  it('отмечает пропуск работодателя, даже если для модели нет фрагментов',async()=>{
    const c={...make(1),bio:'Я работаю в небольшой студии интерфейсов'}
    const db=await begin({contacts:[c],deleted:{}},new Set([keyFor(c)]),{cloud:true,effort:'auto'})
    const summary=summarizeRun(db)!
    expect(summary.groups.review.map(row=>row.id)).toEqual([c.id])
    expect(summary.groups.empty).toHaveLength(0)
    expect(summary.groups.checked).toHaveLength(0)
    expect(summary.groups.pending).toHaveLength(0)
    expect(db.contacts[0].company).toEqual('')
    expect(db.reviews?.[keyFor(c)]?.codexRevision).toBeUndefined()
  })
  it('отделяет неполный профиль от пустого и не относит локальные выводы к Codex', async () => {
    const [a,b,c,d,e] = [1,2,3,4,5].map(make)
    const db = await begin({contacts:[a,{...b,bio:'',name:'Ира | Дизайнер',profileState:'unavailable'},
      {...c,bio:''},d,e], deleted:{[keyFor(e)]:'then'}}, new Set([a,b,c,e].map(keyFor)), {cloud:false, effort:'auto'})
    const summary = summarizeRun(db)!
    expect(summary.groups.checked).toHaveLength(0)
    expect(summary.groups.local.map(c => c.id)).toEqual([a.id])
    expect(summary.groups.review.map(c => c.id)).toEqual([b.id])
    expect(summary.groups.archived.map(c => c.id)).toEqual([c.id])
    expect(summary.run.items).toHaveLength(3)
    expect(summary.counts.codex).toBe(0)
    expect(summary.counts.empty).toBe(1)
    expect(db.contacts[3]).toBe(d)
  })
})
