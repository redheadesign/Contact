import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { candidates, checkVersion, manifest, packWindows } from './release.mjs'
import { validateRun } from './publish.mjs'

test('only successful release builds from the approved repository and exact commit can be signed', () => {
  const repo = { full_name: 'redheadesign/Contact' }
  const run = {
    head_repository: repo,
    repository: repo,
    head_sha: 'fixture',
    path: '.github/workflows/release.yml',
    event: 'workflow_dispatch',
    head_branch: 'main',
    conclusion: 'success',
  }
  validateRun(run, 'fixture', '1.2.3')
  validateRun({ ...run, event: 'push', head_branch: 'v1.2.3' }, 'fixture', '1.2.3')
  for (const change of [
    { head_repository: { full_name: 'untrusted/fork' } },
    { head_sha: 'other' },
    { conclusion: 'failure' },
    { event: 'pull_request' },
    { path: 'other.yml' },
    { head_branch: 'v1.2.2' },
    { event: 'push' },
  ]) {
    assert.throws(() => validateRun({ ...run, ...change }, 'fixture', '1.2.3'))
  }
})

// Fixtures run in this test's isolated Node process. Never use real packages or signing keys.
function fixture(t) {
  const root = process.cwd()
  mkdirSync('.tmp', { recursive: true })
  const tmp = realpathSync('.tmp')
  assert.equal(dirname(tmp), realpathSync(root))
  const work = mkdtempSync(join(tmp, 'release-test-'))
  process.chdir(work)
  t.after(() => {
    process.chdir(root)
    assert.equal(dirname(realpathSync(work)), tmp)
    rmSync(work, { recursive: true, force: true })
  })
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

test('the release tag must match the stable package, Tauri and Cargo versions', (t) => {
  fixture(t)
  write('package.json', '{"version":"1.2.3"}')
  write('src-tauri/tauri.conf.json', '{"version":"1.2.3"}')
  write('src-tauri/Cargo.toml', '[package]\r\nversion = "1.2.3"\r\n[dependencies]\r\n')
  assert.equal(checkVersion('v1.2.3'), '1.2.3')
  for (const tag of ['v1.2.4', 'v1.2.3-beta', '1.2.3', 'v1.2.3+build']) {
    assert.throws(() => checkVersion(tag), /Expected tag/)
  }
  write('src-tauri/Cargo.toml', '[package]\nversion = "1.2.2"\n')
  assert.throws(() => checkVersion('v1.2.3'), /Cargo version mismatch/)
  write('package.json', '{"version":"1.2.3-beta"}')
  assert.throws(() => checkVersion('v1.2.3-beta'))
})

test('Windows Debug requires an exact, bounded pre-release tag', (t) => {
  fixture(t)
  for(const version of ['1.2.3-debug.1','1.2.3-debug.09','1.2.3-debug.0','1.2.3-debug.1+build','1.2.3-debug.4444444444']){
    write('package.json',JSON.stringify({version}))
    write('src-tauri/tauri.conf.json',JSON.stringify({version}))
    write('src-tauri/Cargo.toml','[package]\nversion = "'+version+'"\n')
    if(version==='1.2.3-debug.1'){
      assert.equal(checkVersion('v'+version),version)
      assert.throws(()=>checkVersion('v1.2.3'))
      const file=resolve('artifacts/release/Contact-windows-x86_64')
      write(file+'.zip','sample')
      write(file+'.json',JSON.stringify(manifest(version,file+'.zip')))
      assert.equal(candidates(version).length,1)
    } else assert.throws(()=>checkVersion())
  }
})

test('the Windows ZIP contains exactly the three application files', (t) => {
  fixture(t)
  write('src-tauri/target/release/contact.exe', 'application')
  write('src-tauri/target/release/WebView2Loader.dll', 'loader')
  write('src-tauri/target/release/contact.pdb', 'private symbols')
  write('src-tauri/tdlib/tdjson.dll', 'tdlib')
  write('src-tauri/tdlib/.keep', 'exclude')
  const file = 'Contact-windows-x86_64.zip'
  packWindows(file)
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-', file], {
    input: `
import sys
from zipfile import ZipFile
with ZipFile(sys.argv[1]) as archive:
    assert archive.namelist() == ['contact.exe', 'WebView2Loader.dll', 'tdlib/tdjson.dll']
    assert [archive.read(f) for f in archive.namelist()] == [b'application', b'loader', b'tdlib']
`,
  })
  const info = manifest('1.2.3', file)
  assert.equal(info.asset, file)
  assert.equal(info.size, readFileSync(file).length)
  assert.match(info.sha256, /^[a-f0-9]{64}$/)
})

for (const nested of [true, false]) {
  test(
    'offline signing validates all ' + (nested ? 'nested' : 'flat') + ' artifacts before signing',
    (t) => {
      fixture(t)
      const paths = ['windows-x86_64', 'macos-aarch64', 'macos-x86_64'].map((target) => {
        const file = resolve('artifacts/release', nested ? 'contact-' + target : '', 'Contact-' + target)
        write(file + '.zip', 'sample')
        write(file + '.json', JSON.stringify(manifest('1.2.3', file + '.zip')))
        return file
      })
      assert.equal(candidates('1.2.3').length, 3)
      assert.throws(() => candidates('1.2.4'), /Incorrect version/)
      const json = paths[1] + '.json'
      const original = readFileSync(json)
      for (const change of [{ asset: '../mac.zip' }, { size: 1 }, { uri: 'unexpected' }]) {
        write(json, JSON.stringify({ ...JSON.parse(original), ...change }))
        assert.throws(() => candidates('1.2.3'), /Incorrect version/)
      }
      write(json, original)
      write(paths[2] + '.zip', 'tamper')
      assert.throws(() => candidates('1.2.3'), /digest/)
      rmSync(paths[2] + '.zip')
      assert.throws(() => candidates('1.2.3'), /ENOENT/)
    },
  )
}
