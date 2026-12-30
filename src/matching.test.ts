import { describe, expect, it } from 'vitest'
import { indexContacts } from './insights'
import { localIntent, recommend, type Intent } from './matching'
import { empty, type Contact } from './model'

const card = (values: Partial<Contact> = {}): Contact => ({
  ...empty(), name: 'Тест', source: 'Telegram Web', exportable: false, ...values,
})
const find = (rows: Contact[], intent: Intent) => recommend(rows, indexContacts(rows), intent)
const job = localIntent('Я хочу устроиться продуктовым дизайнером в Т-банк')

describe('offline query parsing', () => {
  it('identifies a job, employer and target role without any contact data', () => {
    expect(job).toMatchObject({ company: 'Т-Банк', role: 'Продуктовый дизайнер', goal: 'job' })
  })
  it.each(['Т‑банк', 'Т Банк', 'Тинькофф', 'Tinkoff', 'T-Bank', 'Т-Банка'])(
    'normalizes %s in requests', name => {
      expect(localIntent('Найди дизайнеров из ' + name)).toMatchObject({
        company: 'Т-Банк', role: 'Дизайнер', goal: 'people',
      })
    })
  it('keeps intent in refinements and resets it for new searches', () => {
    expect(localIntent('А в Альфа-Банке?', job)).toMatchObject({
      company: 'Альфа-Банк', goal: 'job', role: job.role,
    })
    expect(localIntent('Только рекрутеры', job)).toMatchObject({
      company: job.company, goal: 'people', role: 'Рекрутер',
    })
    expect(localIntent('Найди Анну', job)).toMatchObject({ company: '', role: '', terms: ['анну'] })
  })
  it('does not interpret the group as an employer', () => {
    expect(localIntent('Кто из чата «Т-Банк»?')).toMatchObject({ company: '', group: 'Т-Банк' })
  })
})

describe('local recommendations', () => {
  it('prioritizes the target role, then the team, recruiters, other connections and weak hints', () => {
    const hint = card({ telegram: '@dev_tbank' })
    const lead = card({ name: 'Демо | Design Lead | Т-Банк' })
    const recruiter = card({ company: 'Tinkoff', role: 'IT Recruiter' })
    const designer = card({ company: 'Тинькофф', role: 'Senior Product Designer', manual: ['company'] })
    const byName = card({ name: 'Гость Т-Банк Product Designer' })
    const other = card({ company: 'Т-Банк' })
    const rows = [hint, other, byName, recruiter, lead, designer, designer]
    const before = structuredClone(rows)
    const list = find(rows, job)
    expect(list.map(m => m.contact)).toEqual([designer, byName, lead, recruiter, other, hint])
    expect(list.map(m => m.tier)).toEqual(['direct', 'direct', 'related', 'related', 'related', 'review'])
    expect(list[1].reason).toContain('Возможно')
    expect(list[3].reason).toContain('Подбор персонала')
    expect(list[5].reason).toContain('Проверить')
    expect(rows).toEqual(before)
  })

  it('rejects former employers, conflicts, other companies and membership alone', () => {
    const rows = [
      card({ name: 'Тест | Т-Банк', company: 'Яндекс', manual: ['company'] }),
      card({ bio: 'Раньше работал в Тинькофф' }),
      card({ bio: 'Product Designer at Tinkoff', name: 'Гость | Сбер' }),
      card({ name: 'Гость | Тинькофф', company: '', manual: ['company'] }),
      card({ role: 'Product Designer', conferences: ['Т-Банк', 'Tinkoff IT'] }),
      card({ role: 'Product Designer', company: 'Альфа-Банк' }),
    ]
    expect(find(rows, job)).toEqual([])
  })
  it('only returns requested titles in people mode and respects manual overrides', () => {
    const hr = card({ bio: 'HR в Т-Банке' })
    const rows = [card({ company: 'T-Bank', role: 'Product Designer' }), hr,
      card({ name: 'Тест | HR | Т-Банк', manual: ['role'] }),
      card({ bio: 'HR в Т-Банке', manual: ['role'], role: 'CTO' }),
      card({ company: 'VK', role: 'HR' })]
    expect(find(rows, localIntent('А теперь только HR', job)).map(m => m.contact)).toEqual([hr])
  })
  it('combines hard group, role and employer filters with aliases', () => {
    const hit = card({ conferences: ['Design Weekend 2026'], company: 'Т-Банк', role: 'UX Designer' })
    const rows = [hit, card({ company: 'Тинькофф', role: 'Дизайнер' }),
      card({ conferences: ['Design Weekend 2024'], company: 'Т-Банк', role: 'HR' })]
    const intent = { ...job, goal: 'people' as const, role: 'Дизайнер', company: 'Tinkoff', group: 'Design Weekend' }
    expect(find(rows, intent).map(m => m.contact)).toEqual([hit])
    expect(find(rows, { ...intent, group: 'Design Weekly' })).toEqual([])
  })
  it('supports roles without employers and does not invent a company for job requests', () => {
    const peer = card({ role: 'Product Designer' })
    const rows = [peer, card({ role: 'HR' }), card({ role: 'Product Manager' })]
    expect(find(rows, { ...job, company: '' }).map(m => m.contact)).toEqual([peer])
  })
  it('uses AND for free text and avoids partial name, handle and empty matches', () => {
    const hit = card({ name: 'Анна Демо', telegram: '@anna_demo', bio: 'Люблю Rust' })
    const rows = [hit, card({ name: 'Анна Демо', telegram: '@anna_demouser' }), card({ bio: 'Rust' })]
    expect(find(rows, localIntent('Анна Rust')).map(m => m.contact)).toEqual([hit])
    expect(find(rows, localIntent('@anna_demo')).map(m => m.contact)).toEqual([hit])
    expect(find(rows, localIntent(' '))).toEqual([])
    expect(find(rows, localIntent('Найди контакты'))).toEqual([])
    expect(find(rows, localIntent('Привет'))).toEqual([])
  })
  it('keeps different employers with a shared logo separate', () => {
    const market = card({ company: 'Яндекс Маркет' })
    expect(find([market, card({ company: 'Яндекс' })], localIntent('Яндекс Маркет')).map(m => m.contact))
      .toEqual([market])
  })
  it('ranks the same people when Codex responds in English, with only display names available', () => {
    const lead = card({ name: 'Павел Т-Банк Design Lead' })
    const hiring = card({ name: 'Ирина Т-Банк IT Recruiter' })
    const product = card({ name: 'Елена Т-Банк Продуктовый дизайнер' })
    const staff = card({ company: 'Tinkoff', role: 'Lead Product Designer' })
    const rows = [lead, staff, hiring, product]
    const ru = find(rows, job)
    expect(ru.map(m => m.contact)).toEqual([product, staff, lead, hiring])
    expect(ru.map(m => m.tier)).toEqual(['direct', 'related', 'related', 'related'])
    expect(find(rows, { ...job, role: 'Product Designer', company: 'T-Bank' })).toEqual(ru)
    expect(find(rows, { ...job, role: 'HR', company: 'T-Bank', goal: 'people' }).map(m => m.contact))
      .toEqual([hiring])
  })
  it('keeps emoji and punctuation as part of chat titles and prefers an exact group name', () => {
    const hit = card({ conferences: ['🔒', 'C++ [2026]', 'Design / Product'] })
    const other = card({ conferences: ['🔑', 'C# [2026]', 'Design / Product 2'] })
    for (const group of hit.conferences) {
      expect(find([hit, other], localIntent('Из чата «' + group + '»')).map(m => m.contact)).toEqual([hit])
    }
    expect(find([hit], localIntent('Из чата «C++ [2026].*»'))).toEqual([])
  })
  it('keeps name punctuation literal and matches @handles only against the requested username', () => {
    const hit = card({ name: "Анна-Мария О'Нил", telegram: '@dev_hr' })
    const other = card({ name: 'Dev HR', telegram: '@dev_hr_2' })
    const rows = [hit, other]
    expect(find(rows, { ...localIntent(''), terms: ["Анна-Мария О'Нил"] }).map(m => m.contact)).toEqual([hit])
    expect(find(rows, localIntent('Найди @dev_hr')).map(m => m.contact)).toEqual([hit])
    expect(find(rows, localIntent('@DEV_HR')).map(m => m.contact)).toEqual([hit])
  })
})
