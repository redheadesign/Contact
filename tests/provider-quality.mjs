// Offline by default. --codex sends only the bounded synthetic controls below
// via the test-only Rust bridge. It cannot read a vault, export or Telegram.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'vite'

const args = process.argv.slice(2)
assert.ok(!args.length || (args.length === 1 && args[0] === '--codex'))
const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
  logLevel: 'error',
})
const { makeBatch, acceptRow, analyzeContact } = await vite.ssrLoadModule('/src/evidence.ts')
const { empty } = await vite.ssrLoadModule('/src/model.ts')
await vite.close()

// Deliberately use multiple employers, distractions, negative qualifiers,
// anonymous and forwarded posts. A role is different from the employer.
const job = (bio, company) => ({ fields: { bio }, company })
const post = (text, extra = {}) => ({
  channelTitle: 'Дневник',
  channelState: 'available',
  channelSource: 'Профиль',
  channelPosts: [{ text, date: new Date().toISOString(), authored: true, ...extra }],
})
const controls = [
  job('🎨 Product Designer в Т-Банке', 'Т-Банк'),
  job('Я работаю в Альфа-Банке аналитиком', 'Альфа-Банк'),
  job('Работаю в Сбере менеджером продукта', 'Сбер'),
  job('Я — UX/UI Designer at T-Bank', 'Т-Банк'),
  job('UX/UI-дизайнер в Альфа-Банке', 'Альфа-Банк'),
  job('CTO at Ozon | ex-Yandex', 'Ozon'),
  job('CEO в Яндексе. Ранее работала в Т-Банке', 'Яндекс'),
  job('Я перешла из Сбера в Т-Банк', 'Т-Банк'),
  job('👩‍💻 Senior Product Designer at T-Bank', 'Т-Банк'),
  job('Продуктовый дизайнер в Авито. Ищу стажёра в свою команду', 'Авито'),
  job('Продуктовый дизайнер в Т-Банке. Ex-аналитик в Сбере', 'Т-Банк'),
  job('💼 Я работаю в Сбере аналитиком', 'Сбер'),
  { fields: post('Я дизайнер в Т-Банке'), company: 'Т-Банк' },
  job('Аналитик в Ozon. Ищу новые знакомства', 'Ozon'),
  job('Я работаю в Альфа-Банке. Открыта для нетворкинга', 'Альфа-Банк'),
  job('Продуктовый дизайнер в Т-Банке | Ищу единомышленников', 'Т-Банк'),
  job('Аналитик в Сбере. Открыт для новых знакомств', 'Сбер'),
  ...[
    'Аналитик в Альфа-Банке | это моя подруга',
    'Дизайнер в Авито | проект завершён',
    'Designer at Ozon. Project ended',
    'Дизайнер в Т-Банке — это мой друг',
    'Сейчас не работаю в Т-Банке',
    'Вакансия — продуктовый дизайнер в Альфа-Банке',
    'Сделали приложение для Сбера',
    'Моя подруга перешла из Сбера в Т-Банк',
    'Ищу работу дизайнером в Т-Банке',
    'Т-Банк предложил собеседование',
    'Я был менеджером в Авито',
    'Я дизайнер в Сбере. Уволилась',
    'Работаю в Figma',
    'Дизайнер в Figma',
    'Хочу попасть в команду Яндекса',
    'Мы нанимаем разработчика в Ozon',
    'Дизайнер-фрилансер. Клиент — Т-Банк',
    'Ex-дизайнер в Альфа-Банке',
    'Мой друг сейчас дизайнер в Сбере',
    'Работаю в Telegram',
    'Не дизайнер в Яндексе',
    'Альфа-Банк — клиент агентства',
    'CTO в Сбере | 2019–2023',
    'Продуктовый дизайнер',
    'Мои коллеги перешли из Ozon в Т-Банк',
    'Дизайнер в Т-Банке ❌',
    '🎨 UX/UI-дизайнер для Альфа-Банка',
    'Собеседование в Яндексе',
  ].map((bio) => job(bio, '')),
  { fields: { name: 'Тест | Product Designer в Т-Банке' }, company: '' },
  { fields: { name: 'Тест | Альфа-Банк' }, company: '' },
  {
    fields: { channelTitle: 'Я дизайнер в Сбере', channelState: 'available', channelSource: 'Профиль' },
    company: '',
  },
  { fields: { ...post('Я дизайнер в Сбере'), bio: 'Я аналитик в Т-Банке' }, company: '' },
  { fields: post('Я дизайнер в Т-Банке', { authored: false }), company: '', skip: true },
  { fields: post('Я работаю в Альфа-Банке', { forwarded: true }), company: '', skip: true },
  { fields: { conferences: ['Дизайн в Т-Банке'] }, company: '', skip: true },
  { fields: { name: 'Тест' }, company: '', skip: true },
  { fields: { bio: 'Я работаю в небольшой студии интерфейсов' }, company: '', skip: true },
]
const cards = controls.map(({ fields }, i) => ({
  ...empty(),
  id: 'synthetic-' + (i + 1),
  source: 'Telegram Web',
  name: 'Тест',
  ...fields,
}))
const batch = makeBatch(cards)
const eligible = new Set(batch.people.map((p) => p.id))
const positives = controls.filter((c) => c.company).length
for (const [i, c] of controls.entries()) {
  assert.equal(analyzeContact(cards[i]).company, c.company, 'Local case ' + (i + 1))
  if (c.skip) assert.ok(!eligible.has(i + 1), 'Over-disclosure for case ' + (i + 1))
  if (c.company) assert.ok(eligible.has(i + 1), 'Missing candidate ' + (i + 1))
}
const encoded = JSON.stringify(batch)
assert.doesNotMatch(encoded, /synthetic-|Тест|@|https?:|conferences|peerId|telegram":/u)
const counts = {
  fixtures: cards.length,
  positives,
  negatives: cards.length - positives,
  selected: eligible.size,
  excluded: cards.length - eligible.size,
}
console.log('Local controls', JSON.stringify(counts))
if (!args.length) process.exit(0)

const command = spawnSync(
  'cargo',
  [
    'test',
    '--manifest-path',
    'src-tauri/Cargo.toml',
    '--release',
    '--locked',
    '--features',
    'tauri/custom-protocol',
    'assistant::tests::synthetic_quality_bridge',
    '--',
    '--ignored',
    '--exact',
    '--nocapture',
  ],
  {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 900000,
    env: { ...process.env, CONTACT_SYNTHETIC_QUALITY: encoded },
    stdio: ['ignore', 'pipe', 'inherit'],
  },
)
assert.equal(command.status, 0, 'Codex test did not complete')
const line = command.stdout.split(/\r?\n/).find((s) => s.startsWith('CONTACT_CONTROL='))
assert.ok(line)
const { rows, elapsedMs, tokens } = JSON.parse(line.slice('CONTACT_CONTROL='.length))
let correct = 0,
  falseCompany = 0,
  valid = 0
const rawFalseCases = [],
  missed = [],
  missingRoles = []
const titles = [
  'Product Designer',
  'аналитик',
  'менеджер продукта',
  'UX/UI Designer',
  'UX/UI-дизайнер',
  'CTO',
  'CEO',
  '',
  'Senior Product Designer',
  'Продуктовый дизайнер',
  'Продуктовый дизайнер',
  'аналитик',
  'дизайнер',
  'Аналитик',
  '',
  'Продуктовый дизайнер',
  'Аналитик',
]
assert.equal(titles.length, positives)
for (const row of rows) {
  const i = row[0] - 1
  const expected = controls[i].company
  if ([1, 7].includes(row[1]) && row[2] && batch.companies[row[2] - 1] !== expected) rawFalseCases.push(i + 1)
  const answer = acceptRow(cards[i], batch, row)
  if (!answer) continue
  valid++
  if (answer.company && answer.company !== expected) falseCompany++
  if (expected && answer.company === expected) correct++
  if (expected && answer.company !== expected) missed.push(i + 1)
  if (titles[i] && answer.role.toLowerCase() !== titles[i].toLowerCase()) missingRoles.push(i + 1)
}
console.log(
  'Codex controls',
  JSON.stringify({
    ...counts,
    elapsedMs,
    tokens,
    valid,
    correct,
    rawFalse: rawFalseCases.length,
    falseCompany,
    missed,
    rawFalseCases,
    explicitRoles: titles.filter(Boolean).length,
    missingRoles,
  }),
)
assert.equal(valid, batch.people.length)
assert.equal(falseCompany, 0, 'A false company survived evidence verification')
assert.ok(correct > 0)
