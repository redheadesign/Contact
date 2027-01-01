// Run with vitest bench --run src/analysisQuality.bench.ts. This only measures
// the local text pass. No account, stored contacts, network or model calls.
import { bench, describe } from 'vitest'
import { analyzeContact, makeBatch } from './evidence'
import { empty, type Contact } from './model'

const date = new Date(Date.now() - 86400000).toISOString()
const cards: Contact[] = Array.from({length:500}, () => ({
  ...empty(), name:'Тест', source:'Telegram Web', bio:'Я дизайнер в Т-Банке. Пишу про дизайн и продукты',
  channelState:'available', channelBio:'Я продуктовый дизайнер. Рассказываю про нашу команду.',
  channelPosts:[
    'Мы в Т-Банке развиваем платежи и переводы',
    'Я работаю в Т-Банке',
    'Наша команда сделала новый интерфейс для платежей',
  ].map((text, i) => ({text, date, authored:true, target:String(i)})),
}))

function analyze(items: Contact[]) {
  const {people} = makeBatch(items)
  const confirmed = items.filter(c => analyzeContact(c).company === 'Т-Банк')
  if (people.length !== items.length || confirmed.length !== items.length) throw Error('Dropped evidence')
}

describe('500 synthetic contacts, 3 original posts each', () => {
  bench('fresh card objects', () => analyze(cards.map(c => ({...c}))))
  bench('repeated pass on unchanged cards', () => analyze(cards))
})
