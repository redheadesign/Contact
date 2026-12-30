// TDLib 1.8.72 (tdlib/td ba53e6aefe05047ca11c476bfad519c5d580e7d5).
// Pin each npm tarball. Never run package scripts or extract archive paths to disk.
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const version = '0.1008072.0'
const pins = {
  'win32-x64':
    '+w/A+4wxkDUb0F6AZbqcV/pcQAdzyC6g1X605jMfr8xXS2AeN2Qz0MqIbzL7ZmRxdP8Vuqu8mOItSasn3SL4tA==',
  'darwin-x64':
    '722sdEMIzpvuDaqmVTfm5lTSwzC5g/V3hvtmuG++pidcn8C6FGt0xDIbIN9l141wINLoAbGiNigQkSp4ysSwfA==',
  'darwin-arm64':
    '58ABTo389II7OnFUSDnGpu86nXKhH+c6uTYDS0aX2mrBGgO450UfZRuoZwi22qmxle4T8/KqY2LiT7Axjd4HUg==',
}
const platform = process.platform
const arch = process.argv[2] || process.arch
const target = platform + '-' + arch
const dir = join(dirname(fileURLToPath(import.meta.url)), '../src-tauri/tdlib')
const file = platform === 'win32' ? 'tdjson.dll' : 'libtdjson.dylib'
const lib = join(dir, file)
const digest = (data) => createHash('sha512').update(data).digest('base64')
const tar = (data, name) =>
  execFileSync('tar', ['-xOzf', '-', 'package/' + name], {
    input: data,
    maxBuffer: 128 << 20,
    windowsHide: true,
  })

async function download(target) {
  const pin = pins[target]
  if (!pin) throw Error('Unsupported TDLib target: ' + target)
  const url =
    'https://registry.npmjs.org/@prebuilt-tdlib/' + target + '/-/' + target + '-' + version + '.tgz'
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120000) })
  if (!res.ok) throw Error('TDLib download error: ' + res.status)
  const data = Buffer.from(await res.arrayBuffer())
  if (digest(data) !== pin) throw Error('TDLib integrity mismatch: ' + target)
  const pkg = JSON.parse(tar(data, 'package.json'))
  if (pkg.name !== '@prebuilt-tdlib/' + target || pkg.version !== version)
    throw Error('Wrong TDLib archive')
  const bin = tar(data, file)
  if (bin.length < 1_000_000) throw Error('Truncated TDLib binary')
  return bin
}

await mkdir(dir, { recursive: true })
const universal = target === 'darwin-universal'
const binaries = await Promise.all((universal ? ['darwin-arm64', 'darwin-x64'] : [target]).map(download))
const tmp = lib + '.' + process.pid
if (universal) {
  const paths = [tmp + '.arm64', tmp + '.x64']
  await Promise.all(paths.map((path, i) => writeFile(path, binaries[i], { flag: 'wx', mode: 0o755 })))
  try {
    execFileSync('lipo', ['-create', ...paths, '-output', tmp])
    execFileSync('lipo', [tmp, '-verify_arch', 'x86_64', 'arm64'])
  } finally {
    const { unlink } = await import('node:fs/promises')
    await Promise.all(paths.map((path) => unlink(path)))
  }
} else {
  await writeFile(tmp, binaries[0], { flag: 'wx', mode: 0o755 })
}
await rename(tmp, lib)
console.log('TDLib 1.8.72 verified', target, file, digest(await readFile(lib)))
