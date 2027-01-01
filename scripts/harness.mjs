// Run from the repository root with Node 24. Synthetic, offline, zero model calls.
// The timing baseline is readQueue at 6bd6db7 (0.14.0), using exactly the same
// 48 seeded inputs in tests/profile-readers-throughput.mjs --sweep.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { strict as assert } from 'node:assert'

const run = promisify(execFile)
const baseline = {
  mixed: [408945, 349020, 350085, 349145, 555030, 461755, 545650, 347720, 700500, 466680, 353615, 350810],
  channels: [1190060, 853385, 1151090, 487790, 673045, 822275, 1148095, 1147675, 2231450, 572090, 1183295, 1180985],
  retries: [735840, 809640, 805075, 808335, 759745, 1810875, 1551000, 784165, 1775550, 1056000, 1495160, 829275],
  capped: [704780, 696990, 702795, 697960, 697930, 697185, 694340, 698750, 699085, 706625, 707910, 698910],
}
const withRetries = [2891, 2860, 2861, 2861, 2883, 2846, 2857, 2868, 2855, 2886, 2869, 2854]
const suites = {
  telegram: ['profileReaders', 'profilePipeline', 'profileQueue', 'webConnection', 'commonChats','telegramCards'],
  analysis: ['analysisQuality', 'batches', 'evidence', 'matching', 'insights', 'review'],
}
const focus = process.argv[2] ?? 'all'
assert.ok(['all', ...Object.keys(suites)].includes(focus), 'Choose all, telegram, or analysis')
const median = values => {
  const sorted = [...values].sort((a,b)=>a-b)
  return +((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2).toFixed(2)
}
async function verifyQueue() {
  const { stdout } = await run(process.execPath, ['tests/profile-readers-throughput.mjs','--sweep'], {windowsHide:true})
  const rows = stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
  const ratios = {}
  assert.equal(rows.length, 48)
  for (const [scenario, durations] of Object.entries(baseline)) {
    ratios[scenario] = durations.map((ms, i) => {
      const row = rows.find(r => r.scenario === scenario && r.seed === i+1)
      assert.ok(row, 'missing ' + scenario + '/' + (i+1))
      const received = scenario === 'retries' ? withRetries[i] : 3180
      assert.equal(row.clock, 'virtual')
      assert.ok(Number.isFinite(row.ms) && row.ms > 0)
      assert.equal(row.received, received)
      assert.equal(row.cards, 3180)
      assert.equal(row.calls, 3180 + (3180 - received))
      assert.ok(Math.max(...row.sizes) <= (scenario === 'capped' ? 6 : 16))
      return ms / row.ms
    })
    assert.ok(median(ratios[scenario]) >= 1, 'Slower than 0.14.0 on ' + scenario)
  }
  const all = Object.values(ratios).flat()
  return {clock:'virtual', runs:all.length, perRun:3180,
    faster:all.filter(v => v>1).length, median:median(all),
    byScenario:Object.fromEntries(Object.entries(ratios).map(([label, values]) => [label,median(values)]))}
}
async function verifyRules() {
  const names = focus === 'all' ? Object.values(suites).flat() : suites[focus]
  const { stdout } = await run(process.execPath,
    ['node_modules/vitest/vitest.mjs','run','--dir','src','--reporter=json',...names.map(n=>'src/'+n+'.test.ts')],
    {maxBuffer:8 * 1024 * 1024, windowsHide:true})
  // Vite can print the selected UI kit before the JSON report.
  const report = JSON.parse(stdout.slice(stdout.indexOf('{"numTotalTestSuites"')))
  assert.ok(report.success)
  assert.equal(report.testResults.length, names.length)
  assert.equal(report.numPassedTests,report.numTotalTests)
  return {suites:report.testResults.length, passed:report.numPassedTests}
}
try {
  const [tests, throughput] = await Promise.all([verifyRules(), focus === 'analysis' ? undefined : verifyQueue()])
  console.log(JSON.stringify({focus,tests,throughput,modelCalls:0}, null, 2))
} catch (error) {
  console.error(error.message)
  if (error.stdout?.includes('{"numTotalTestSuites"')) {
    const report = JSON.parse(error.stdout.slice(error.stdout.indexOf('{"numTotalTestSuites"')))
    for (const suite of report.testResults) {
      for (const test of suite.assertionResults ?? []) {
        if (test.status === 'failed') console.error(test.fullName, ...test.failureMessages)
      }
    }
  }
  if (error.stderr) console.error(error.stderr)
  process.exitCode = 1
}
