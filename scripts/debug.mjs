// Run the sealed diagnostic entry point. Its stdout is a single aggregate
// JSON record. Do not pipe native runtime warnings or unknown data to CI.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const installed = args[0] === '--installed'
if (installed) args.shift()
const task = args[0]
if (
  process.platform !== 'win32' ||
  !(
    (args.length === 1 &&
      ['audit', 'queue', 'link', 'timings', 'trace', 'check', 'auto-on', 'auto-off', 'readers'].includes(task)) ||
    (args.length === 2 && task === 'readers' && /^(?:auto|1|2|4|6|8|10|12|16)$/.test(args[1])) ||
    (installed && args.length === 2 && ['resume','previews','packs','directory'].includes(task) && /^[1-9]\d{0,7}$/.test(args[1])) ||
    (installed && args.length === 3 && task==='complete' && args[2]==='--codex' && /^[1-9]\d{0,7}$/.test(args[1])) ||
    (args.length === 2 &&
      ['probe', 'retry', 'source', 'rescue', 'sample'].includes(task) &&
      /^(?:[1-9]|[1-9]\d|100)$/.test(args[1]))
  )
)
  throw Error(
    'Windows only. Use --installed resume <pending> | previews <analysisSize> | packs <analysisSize> | directory <analysisSize> | complete <analysisSize> --codex or [--installed] audit | queue | timings | trace | readers [auto|1|2|4|6|8|10|12|16] | check | auto-on | auto-off | link | probe 1..100 | retry 1..100 | source 1..100 | rescue 1..100 | sample 1..100',
  )
const app = installed
  ? join(process.env.LOCALAPPDATA, 'Contact', 'contact.exe')
  : resolve(root, 'src-tauri/target/release/contact.exe')
if (!existsSync(app)) throw Error('Missing Windows Debug build')
// A stable binary does not implement this CLI. Passing it an unknown
// argument could simply bring the user's normal window to the front.
const version = spawnSync(
  join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    '(Get-Item -LiteralPath $env:CONTACT_DEBUG_BINARY).VersionInfo.ProductVersion',
  ],
  { windowsHide: true, encoding: 'utf8', timeout: 15000, env: { ...process.env, CONTACT_DEBUG_BINARY: app } },
)
if (version.status !== 0 || !/^\d+\.\d+\.\d+-debug\.[1-9]\d{0,8}$/.test(version.stdout.trim()))
  throw Error('Expected a Contact Windows Debug executable')
const result = spawnSync(app, ['--debug', ...args], {
  cwd: root,
  windowsHide: true,
  encoding: 'utf8',
  timeout: ['resume','previews','packs','complete','directory'].includes(task) ? 25000 : args.length === 2 ? 1330000 : 95000,
  maxBuffer: 1024 * 1024,
})
let report
try {
  report = JSON.parse(result.stdout.trim())
} catch {
  throw Error('No diagnostic record. Exit ' + (result.error?.code || result.status))
}
if (!report || typeof report !== 'object' || Array.isArray(report)) throw Error('Invalid diagnostic record')
console.log(JSON.stringify(report))
process.exitCode = result.status || (report.outcome && report.outcome !== 'Ok' ? 2 : 0)
