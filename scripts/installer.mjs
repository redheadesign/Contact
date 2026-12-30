// Build the initial installer from the exact signed payload used by the updater.
// Windows only. Requires 7-Zip, Tauri CLI, Rust and this version's release files.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { checkVersion } from './release.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const paths = ['contact.exe', 'WebView2Loader.dll', 'tdlib/tdjson.dll']

export function windowsInstaller(directory) {
  assert.equal(process.platform, 'win32')
  assert.equal(process.arch, 'x64')
  const version = checkVersion()
  const output = realpathSync(directory)
  const zip = join(output, 'Contact-windows-x86_64.zip')
  const setup = join(output, 'Contact-' + version + '-windows-x64-setup.exe')
  assert.ok(!existsSync(setup), 'Installer already exists. Choose a clean output directory.')
  const seven = join(process.env.ProgramFiles, '7-Zip', '7z.exe')
  assert.ok(existsSync(seven), 'Install 7-Zip for installer verification.')
  const env = { ...process.env, CONTACT_CANDIDATE_DIR: output }
  for (const key of Object.keys(env)) {
    if (key.startsWith('TAURI_SIGNING_PRIVATE_KEY')) delete env[key]
  }
  function run(program, args, extra = {}) {
    return execFileSync(program, args, { env, windowsHide: true, stdio: 'inherit', ...extra })
  }
  // The verifier checks the version, app public key, ZIP contents and SHA-256,
  // then exercises a real replacement in a disposable directory.
  run(process.execPath, ['scripts/release.mjs', 'verify'])
  mkdirSync('src-tauri/target', { recursive: true })
  const parent = realpathSync('src-tauri/target')
  assert.equal(parent, join(realpathSync('src-tauri'), 'target'))
  const scratch = mkdtempSync(join(parent, 'target-installer-'))
  try {
    const release = join(scratch, 'release')
    mkdirSync(join(release, 'tdlib'), { recursive: true })
    const unpack = (archive, name) =>
      run(seven, ['x', '-so', '-bd', archive, name], {
        stdio: ['ignore', 'pipe', 'inherit'],
        maxBuffer: 160 << 20,
      })
    const hashes = new Map()
    for (const name of paths) {
      const bytes = unpack(zip, name)
      assert.ok(bytes.length > 1024 && bytes.toString('ascii', 0, 2) === 'MZ', 'Missing ' + name)
      hashes.set(name, sha256(bytes))
      writeFileSync(join(release, name), bytes, { flag: 'wx' })
    }
    const config = join(scratch, 'nsis.json')
    const resources = Object.fromEntries(paths.slice(1).map((name) => [join(release, name), name]))
    writeFileSync(config, JSON.stringify({ bundle: { resources } }), { flag: 'wx' })
    // Keep the release binary identical to the signed archive. This project
    // uses its own updater, independent of Tauri's bundle-type detection.
    env.CARGO_TARGET_DIR = scratch
    run(process.execPath, [
      'node_modules/@tauri-apps/cli/tauri.js',
      'bundle',
      '--ci',
      '--bundles',
      'nsis',
      '--no-binary-patching',
      '--config',
      config,
    ])
    const installer = join(release, 'bundle', 'nsis', 'Contact_' + version + '_x64-setup.exe')
    assert.ok(lstatSync(installer).isFile())
    run(seven, ['t', '-bd', installer], { stdio: ['ignore', 'ignore', 'inherit'] })
    for (const name of paths) {
      assert.equal(sha256(unpack(installer, name)), hashes.get(name), 'Installer mismatch: ' + name)
    }
    const recipe = readFileSync(join(release, 'nsis', 'x64', 'installer.nsi'), 'utf8')
    assert.match(recipe, /!define INSTALLMODE "currentUser"/)
    assert.match(recipe, /WriteUninstaller /)
    assert.match(recipe, /!define BUNDLEID "app\.contact\.local"/)
    copyFileSync(installer, setup, constants.COPYFILE_EXCL)
    console.log('Verified installer', setup, sha256(readFileSync(setup)))
    return setup
  } finally {
    assert.equal(dirname(realpathSync(scratch)), parent)
    assert.equal(realpathSync(scratch), scratch)
    rmSync(scratch, { recursive: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  windowsInstaller(process.env.CONTACT_CANDIDATE_DIR || 'artifacts/release')
}
