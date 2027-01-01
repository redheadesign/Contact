// Called from the project root. Only "sign" receives the signing secret in CI.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const targets = {
  'win32-x64': 'windows-x86_64',
  'darwin-arm64': 'macos-aarch64',
  'darwin-x64': 'macos-x86_64',
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const cargoFile = 'src-tauri/Cargo.toml'
const binaryDir = 'src-tauri/target/release'
const output = process.env.CONTACT_CANDIDATE_DIR || 'artifacts/release'
const cargoFlags = ['--manifest-path', cargoFile, '--release', '--locked']

export function checkVersion(tag) {
  const { version } = readJson('package.json')
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-debug\.[1-9]\d{0,8})?$/)
  const cargo = readFileSync(cargoFile, 'utf8').split('[package]')[1]?.split(/\r?\n\[/)[0]
  assert.equal(cargo?.match(/^version\s*=\s*"([^"]+)"/m)?.[1], version, 'Cargo version mismatch')
  assert.equal(readJson('src-tauri/tauri.conf.json').version, version, 'Tauri version mismatch')
  if (tag !== undefined) assert.equal(tag, 'v' + version, 'Expected tag v' + version)
  console.log('Contact v' + version)
  return version
}

function run(cmd, args, options = {}) {
  // Avoid passing the key to archivers, Cargo or the test executable on local builds.
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (name.startsWith('TAURI_SIGNING_PRIVATE_KEY')) delete env[name]
  }
  return execFileSync(cmd, args, { windowsHide: true, stdio: 'inherit', env, ...options })
}

function loaderDll() {
  const local = join(binaryDir, 'WebView2Loader.dll')
  if (existsSync(local)) return local
  // MSVC links the loader statically. Include the matching DLL for portable installs.
  const metadata = JSON.parse(run('cargo', [
    'metadata', '--locked', '--format-version', '1', '--manifest-path', cargoFile,
    '--filter-platform', 'x86_64-pc-windows-msvc',
  ], { stdio: 'pipe', maxBuffer: 64 << 20 }))
  const candidates = metadata.packages.filter((pkg) => pkg.name === 'webview2-com-sys')
  assert.equal(candidates.length, 1, 'Expected a single webview2-com-sys dependency')
  return join(dirname(candidates[0].manifest_path), 'x64', 'WebView2Loader.dll')
}

export function packWindows(file) {
  const files = [join(binaryDir, 'contact.exe'), loaderDll(), 'src-tauri/tdlib/tdjson.dll']
  for (const path of files) assert.ok(statSync(path).size > 0, 'Empty ' + path)
  run(process.platform === 'win32' ? 'python' : 'python3', ['-', file, ...files], {
    stdio: ['pipe', 'inherit', 'inherit'],
    input: `
from zipfile import ZipFile, ZIP_DEFLATED
import sys
with ZipFile(sys.argv[1], 'w', compression=ZIP_DEFLATED) as archive:
    for source, name in zip(sys.argv[2:], ['contact.exe', 'WebView2Loader.dll', 'tdlib/tdjson.dll']):
        archive.write(source, name)
`,
  })
}

function packMac(file) {
  const app = join(binaryDir, 'bundle/macos/Contact.app')
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
  for (const name of ['MacOS/contact', 'Resources/tdlib/libtdjson.dylib']) {
    run('lipo', [join(app, 'Contents', name), '-verify_arch', arch])
  }
  run('codesign', ['--verify', '--deep', '--strict', app])
  run('ditto', ['-c', '-k', '--norsrc', '--keepParent', app, file])
}

export function manifest(version, file) {
  const data = readFileSync(file)
  assert.ok(data.length > 0, 'Empty update')
  return {
    version,
    asset: basename(file),
    sha256: createHash('sha256').update(data).digest('hex'),
    size: data.length,
  }
}

function sign(json) {
  assert.ok(process.env.TAURI_SIGNING_PRIVATE_KEY || process.env.TAURI_SIGNING_PRIVATE_KEY_PATH,
    'Missing Tauri signing key')
  const signer = 'node_modules/@tauri-apps/cli/tauri.js'
  const env = { ...process.env }
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= ''
  try {
    run(process.execPath, [signer, 'signer', 'sign', '--app-version', readJson(json).version, json],
      { env, stdio: 'ignore' })
  } catch {
    throw Error('Tauri signing failed. Check the CLI, key and password.')
  }
  assert.ok(statSync(json + '.sig').size > 0, 'Missing signature')
}

function verify(json) {
  const test = 'updates::tests::verify_release_artifact'
  process.env.CONTACT_MANIFEST_PATH = resolve(json)
  const stdout = run('cargo', ['test', ...cargoFlags, test, '--', '--ignored', '--exact'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  })
  console.log(stdout)
  assert.ok(stdout.includes('test ' + test + ' ... ok'), 'The native verification test did not run')
}

// gh run download --pattern 'contact-*' creates one directory per platform.
// Validate the full set before using a local key, even if a stale build exists.
export function candidates(version) {
  const platforms = version.includes('-debug.') ? [targets['win32-x64']] : Object.values(targets)
  const nested = platforms.some((target) => existsSync(join(output, 'contact-' + target)))
  return platforms.map((target) => {
    const root = nested ? join(output, 'contact-' + target) : output
    const file = 'Contact-' + target
    const src = join(root, file)
    assert.ok(lstatSync(root).isDirectory(), 'Expected an artifact directory')
    for (const ext of ['.zip', '.json']) {
      assert.ok(lstatSync(src + ext).isFile(), 'Expected a regular file')
    }
    assert.deepEqual(readJson(src + '.json'), manifest(version, src + '.zip'),
      'Incorrect version, name, size or digest for ' + file)
    return { src, dest: join(output, file) }
  })
}

function signAll(version) {
  const files = candidates(version)
  for (const { src, dest } of files) {
    rmSync(dest + '.json.sig', { force: true })
    if (src !== dest) {
      for (const ext of ['.zip', '.json']) {
        if (existsSync(dest + ext)) assert.ok(lstatSync(dest + ext).isFile())
        copyFileSync(src + ext, dest + ext)
      }
    }
    assert.deepEqual(readJson(dest + '.json'), manifest(version, dest + '.zip'))
    sign(dest + '.json')
    verify(dest + '.json')
  }
  console.log('Verified ' + files.length + ' update(s) in ' + output)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [, , action, tag] = process.argv
  assert.ok(['check', 'pack', 'sign', 'verify', 'all', 'sign-all'].includes(action),
    'Usage: node scripts/release.mjs check [vX.Y.Z] | pack | sign | verify | all | sign-all')
  const version = checkVersion(tag ?? (process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined))
  if (action === 'sign-all') {
    signAll(version)
  } else if (action !== 'check') {
    const target = targets[process.platform + '-' + process.arch]
    assert.ok(target, 'Unsupported release platform')
    if (version.includes('-debug.')) assert.equal(target, 'windows-x86_64', 'Windows Debug only')
    const stem = join(output, 'Contact-' + target)
    const zip = stem + '.zip'
    const json = stem + '.json'
    if (action === 'pack' || action === 'all') {
      mkdirSync(output, { recursive: true })
      rmSync(json + '.sig', { force: true })
      if (process.platform === 'win32') packWindows(zip)
      else packMac(zip)
      writeFileSync(json, JSON.stringify(manifest(version, zip)) + '\n')
    }
    assert.deepEqual(readJson(json), manifest(version, zip), 'Manifest does not match the ZIP')
    if (action === 'sign' || action === 'all') sign(json)
    if (action === 'verify' || action === 'all') verify(json)
    console.log(json)
  }
}
