import { describe, expect, it } from 'vitest'
import type { Batch, Row } from './batchTypes'
import { begin, processRun, remaining } from './batches'
import { empty, keyFor, type Contact, type Data } from './model'
import { moveCard } from './review'
import { summarizeRun } from './summary'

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
  return {
    read: () => db,
    replace: (value:Data) => { db = value },
    writes: () => writes,
    async run(request: (batch: Batch) => Promise<{rows: Row[]}>, signal = new AbortController().signal) {
      await processRun({read:() => db, commit: async update => { db = update(db); writes++ }, request, signal})
    },
  }
}

describe('Первичная обработка', () => {
  it('проверяет независимые прямые и косвенные выводы на смешанной базе и отбрасывает ложные связи', async () => {
    const date = new Date(Date.now() - 86400000).toISOString()
    const examples = [
      {bio:'Я дизайнер в Т-Банке'},
      {bio:'Мы в Т-Банке развиваем платежи',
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
    expect(stopped.writes()).toBe(0)
    expect(remaining(stopped.read().analysis)).toBe(2)
  })

  it('отделяет неполный профиль от пустого и не относит локальные выводы к Codex', async () => {
    const [a,b,c,d,e] = [1,2,3,4,5].map(make)
    const db = await begin({contacts:[a,{...b,bio:'',name:'Ира | Дизайнер',profileState:'unavailable'},
      {...c,bio:''},d,e], deleted:{[keyFor(e)]:'then'}}, new Set([a,b,c,e].map(keyFor)), {cloud:false, effort:'auto'})
    const summary = summarizeRun(db)!
    expect(summary.groups.checked.map(c => c.id)).toEqual([a.id])
    expect(summary.groups.review.map(c => c.id)).toEqual([b.id])
    expect(summary.groups.archived.map(c => c.id)).toEqual([c.id])
    expect(summary.run.items).toHaveLength(3)
    expect(summary.counts.codex).toBe(0)
    expect(summary.counts.empty).toBe(1)
    expect(db.contacts[3]).toBe(d)
  })
})
