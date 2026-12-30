// Exercise the installed binary over stdio. This test never submits a valid
// export, never opens the contact store and never requires a signed-in account.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'

if (process.argv.length !== 3) {
  console.error(
    'Укажите бинарник. Пример: node scripts/mcp-smoke.mjs src-tauri/target/release/contact.exe',
  )
  process.exit(2)
}

const child = spawn(resolve(process.argv[2]), ['--mcp'], {
  stdio: ['pipe', 'pipe', 'ignore'],
  windowsHide: true,
})
const closed = once(child, 'close')
const timeout = setTimeout(() => child.kill(), 12_000)
let output = ''
let writeFailed = false
child.stdin.on('error', () => {
  writeFailed = true
})
child.stdout.setEncoding('utf8')
child.stdout.on('data', (chunk) => {
  output += chunk
  if (output.length > 128 * 1024) child.kill()
})

const requests = [
  {
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'contact-smoke', version: '1.0' },
    },
  },
  { method: 'notifications/initialized' },
  { id: 2, method: 'tools/list', params: {} },
  {
    id: 3,
    method: 'tools/call',
    params: {
      name: 'export_contacts',
      arguments: { path: 'invalid-path.json' },
    },
  },
]
child.stdin.end(
  requests.map((message) => JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n').join(''),
)

try {
  const [code] = await closed
  assert.ok(code === 0 && !writeFailed, 'Процесс MCP не завершился штатно.')
  const messages = output
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
  assert.ok(messages.length === 3 && messages.every((r) => r.jsonrpc === '2.0'))
  const hello = messages.find((r) => r.id === 1)?.result
  assert.ok(hello?.protocolVersion === '2025-11-25' && hello.capabilities?.tools)
  const tools = messages.find((r) => r.id === 2)?.result?.tools
  assert.deepEqual(tools.map(t => t.name).sort(), ['analyze_contacts', 'export_contacts'])
  assert.ok(tools.every(t => t.inputSchema?.additionalProperties === false))
  assert.ok(messages.find((r) => r.id === 3)?.error?.code === -32602)
  assert.ok(!output.includes('invalid-path.json'), 'Сервер отразил недопустимый путь.')
  console.log('MCP работает. Рукопожатие, список инструментов и отклонение пути проверены.')
} finally {
  clearTimeout(timeout)
}
