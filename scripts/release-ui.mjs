// Run from the project root after npm run build. No network or signing keys.
// stage  -> artifacts/ui/contact-ui.zip (only final, referenced Vite files)
// install/verify -> manual CI builds only, with the independent UI_SHA256 pin.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const limit = 8 * 1024 * 1024
const zipPath = 'artifacts/ui/contact-ui.zip'
const asset = /^assets\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}-[a-zA-Z0-9_-]{8}\.(js|css|woff2)$/
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

function checkedFile(path) {
  const stat = lstatSync(path)
  assert.ok(
    stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= limit,
    'Expected a bounded, regular, unlinked file',
  )
  return readFileSync(path)
}

function directory(path, create = false) {
  if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path)
  assert.ok(lstatSync(path).isDirectory(), 'Expected a real directory, not a link')
}

function text(bytes) {
  const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // Never include matched text, file contents or original source paths in logs.
  const source =
    /sourceMappingURL|sourceURL\s*=|sourcesContent|@vite\/client|\/src\/[^"'\s]+\.[jt]sx?\b/i
  const path =
    /file:\/\/|(?:^|[\s"'=(\x60])[a-z]:[\\/]|\/(?:home|Users|private|Volumes|mnt)\/|(?:node_modules|vendor[\\/]heroui-pro)[\\/]/i
  const secret =
    /-----BEGIN [\w ]*PRIVATE KEY|TAURI_SIGNING_PRIVATE_KEY|github_pat_|gh[pousr]_[a-z0-9]{30,}|\b[a-f0-9]{32}\b/i
  assert.ok(
    !source.test(content) && !path.test(content) && !secret.test(content),
    'Source reference, private path or credential detected in UI build',
  )
  return content
}

export function validate(files) {
  const names = [...files.keys()]
  assert.ok(names.length >= 3 && names.length <= 32 && files.has('index.html'))
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length, 'Duplicate file')
  let size = 0
  for (const [name, bytes] of files) {
    assert.ok(name === 'index.html' || asset.test(name), 'Unexpected UI entry')
    size += bytes.length
    assert.ok(bytes.length > 0 && size <= limit, 'Invalid UI payload size')
  }
  const html = text(files.get('index.html'))
  assert.ok(html.length < 4096 && html.includes('<title>Contact</title>'), 'Not a Contact build')
  const entries = {}
  for (const ext of ['js', 'css']) {
    const matches = names.filter((n) => n.endsWith('.' + ext))
    assert.equal(matches.length, 1, 'Expected one bundled ' + ext + ' entry point')
    const name = matches[0]
    assert.ok(html.includes('"/' + name + '"'), 'Unreferenced entry point')
    const code = text(files.get(name))
    assert.ok(
      code.length > 1024 && code.split('\n').length * 160 < code.length,
      'Expected minified ' + ext + ' output',
    )
    entries[ext] = code
  }
  // The Contact entry point has no inline scripts, preload chunks or external URLs.
  const htmlAssets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
  assert.ok(
    htmlAssets.length === 2 &&
      htmlAssets.every((n) => n.startsWith('/assets/') && files.has(n.slice(1))),
  )
  assert.equal((html.match(/<script\b/gi) || []).length, 1)
  assert.match(html, /<script type="module" crossorigin src="\/assets\/[\w-]+\.js"><\/script>/)
  for (const name of names.filter((n) => n.endsWith('.woff2'))) {
    const font = files.get(name)
    assert.ok(
      font.length >= 48 &&
        font.toString('ascii', 0, 4) === 'wOF2' &&
        font.readUInt32BE(8) === font.length &&
        entries.css.includes('/' + name),
      'Invalid or unreferenced font',
    )
  }
  for (const [, ref] of entries.css.matchAll(/url\(\s*['"]?([^'")\s]+)/gi)) {
    assert.ok(
      (ref.startsWith('/assets/') && files.has(ref.slice(1)) && ref.endsWith('.woff2')) ||
        ref.startsWith('data:image/'),
      'Unpackaged CSS dependency',
    )
  }
}

function readDist() {
  directory('dist')
  assert.deepEqual(readdirSync('dist').sort(), ['assets', 'index.html'], 'Unexpected dist contents')
  directory('dist/assets')
  const names = readdirSync('dist/assets')
    .sort()
    .map((n) => 'assets/' + n)
  assert.ok(names.length < 32 && names.every((n) => asset.test(n)), 'Unexpected Vite assets')
  const files = new Map()
  let size = 0
  for (const name of ['index.html', ...names]) {
    const bytes = checkedFile(join('dist', name))
    size += bytes.length
    assert.ok(size <= limit, 'UI too large')
    files.set(name, bytes)
  }
  return files
}

// Python's standard zipfile handles the ZIP structure, never extraction paths.
// Stored entries, fixed metadata and per-member full SHA-256 make the same
// approved bytes produce the same archive on Windows, Linux and macOS.
const codec = String.raw`
import base64, hashlib, io, json, sys, zipfile

def require(test):
    if not test:
        raise ValueError("Invalid UI archive")

mode, version = sys.argv[1:]
raw = sys.stdin.buffer.read()
if mode == 'pack':
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', allowZip64=False) as archive:
        archive.comment = ('Contact v' + version).encode('ascii')
        for name, encoded in sorted(json.loads(raw).items()):
            data = base64.b64decode(encoded, validate=True)
            entry = zipfile.ZipInfo(name, date_time=(2000, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.compress_type = zipfile.ZIP_STORED
            entry.external_attr = 0o100644 << 16
            entry.comment = hashlib.sha256(data).hexdigest().encode('ascii')
            archive.writestr(entry, data)
    sys.stdout.buffer.write(buf.getvalue())
else:
    files = {}
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        require(3 <= len(archive.infolist()) <= 32)
        require(archive.comment == ('Contact v' + version).encode('ascii'))
        require(sum(e.file_size for e in archive.infolist()) <= 8388608)
        for entry in archive.infolist():
            require(entry.compress_type == zipfile.ZIP_STORED)
            require(entry.file_size == entry.compress_size and entry.file_size > 0)
            require(entry.filename not in files and entry.filename == entry.orig_filename)
            require(entry.external_attr == 0o100644 << 16)
            data = archive.read(entry)
            require(hashlib.sha256(data).hexdigest().encode('ascii') == entry.comment)
            files[entry.filename] = base64.b64encode(data).decode('ascii')
    sys.stdout.buffer.write(json.dumps(files).encode('ascii'))
`

function zip(mode, input, version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-debug\.[1-9]\d{0,8})?$/)
  try {
    return execFileSync(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-I', '-c', codec, mode, version],
      {
        windowsHide: true,
        input,
        maxBuffer: 2 * limit,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      },
    )
  } catch {
    throw Error('UI ZIP or file digest invalid. Check package version and Python 3 availability.')
  }
}

export function pack(files, version) {
  validate(files)
  const encoded = Object.fromEntries([...files].map(([n, bytes]) => [n, bytes.toString('base64')]))
  const bytes = zip('pack', JSON.stringify(encoded), version)
  assert.ok(bytes.length <= limit, 'UI ZIP too large')
  return bytes
}

export function unpack(bytes, pin, version) {
  assert.ok(typeof pin === 'string' && /^[a-fA-F0-9]{64}$/.test(pin), 'Full SHA-256 required')
  assert.ok(bytes.length <= limit && digest(bytes) === pin.toLowerCase(), 'UI SHA-256 mismatch')
  const encoded = JSON.parse(zip('unpack', bytes, version))
  const files = new Map(Object.entries(encoded).map(([n, value]) => [n, Buffer.from(value, 'base64')]))
  // Reject unexpected metadata, hidden payloads, and non-canonical headers.
  assert.ok(pack(files, version).equals(bytes), 'Unexpected UI archive layout')
  return files
}

function run(action) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  if (action === 'stage' || action === 'check') {
    const bytes = pack(readDist(), version)
    const pin = digest(bytes)
    unpack(bytes, pin, version)
    if (action === 'stage') {
      directory('artifacts', true)
      directory('artifacts/ui', true)
      writeFileSync(zipPath, bytes, { flag: 'wx' })
      console.log(zipPath)
    }
    console.log('ui_sha256=' + pin)
    return
  }
  assert.ok(action === 'install' || action === 'verify', 'Use stage, check, install or verify')
  const { UI_SHA256: pin, GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GITHUB_ACTIONS } = process.env
  assert.ok(
    GITHUB_ACTIONS === 'true' &&
      GITHUB_REPOSITORY === 'redheadesign/Contact' &&
      GITHUB_EVENT_NAME === 'workflow_dispatch',
    'Manual Contact CI builds only',
  )
  directory('artifacts')
  directory('artifacts/ui')
  const bytes = checkedFile(zipPath)
  const files = unpack(bytes, pin, version)
  if (action === 'install') {
    directory('dist')
    assert.ok(!lstatSync('dist-public', { throwIfNoEntry: false }), 'Unexpected dist-public')
    renameSync('dist', 'dist-public')
    mkdirSync('dist')
    mkdirSync('dist/assets')
    for (const [name, data] of files) {
      writeFileSync(join('dist', name), data, { flag: 'wx' })
    }
  }
  assert.ok(pack(readDist(), version).equals(bytes), 'The native build changed the approved UI')
  console.log('Verified Contact UI ' + digest(bytes))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv[2])
}
