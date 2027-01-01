// Trusted Windows maintainer checkout. gh uses the existing local credential manager.
// Only the exact artifacts of a successful workflow on the checked-out SHA qualify.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, readdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkVersion } from './release.mjs'
import { windowsInstaller } from './installer.mjs'

const repo = 'redheadesign/Contact'
const targets = ['windows-x86_64', 'macos-x86_64', 'macos-aarch64']
function text(program, args) {
  return execFileSync(program, args, { encoding: 'utf8', windowsHide: true }).trim()
}
const gh = (...args) => text('gh', args)
const get = (path) => JSON.parse(gh('api', 'repos/' + repo + '/' + path))
export function validateRun(run, sha, version) {
  assert.equal(run.head_repository.full_name, repo)
  assert.equal(run.repository.full_name, repo)
  assert.equal(run.head_sha, sha)
  assert.equal(run.path, '.github/workflows/release.yml')
  assert.equal(run.conclusion, 'success')
  const tag = 'v' + version
  assert.ok(
    (run.event === 'workflow_dispatch' && ['main', tag].includes(run.head_branch)) ||
      (run.event === 'push' && run.head_branch === tag),
    'Unexpected trigger',
  )
}
function prepare(id, publish) {
  assert.equal(process.platform, 'win32', 'Requires the Windows signing profile')
  assert.match(id ?? '', /^[1-9]\d+$/, 'Use node scripts/publish.mjs RUN_ID [--publish]')
  assert.equal(text('git', ['status', '--porcelain']), '', 'Review and commit pending changes first')
  const version = checkVersion()
  assert.ok(!version.includes('-debug.'), 'The Windows Debug channel requires a signed prerelease. See docs/DEBUG.md.')
  const sha = text('git', ['rev-parse', 'HEAD'])
  const tag = 'v' + version
  validateRun(get('actions/runs/' + id), sha, version)
  if (publish) {
    const releases = JSON.parse(
      gh('api', '--paginate', '--slurp', 'repos/' + repo + '/releases?per_page=100'),
    ).flat()
    assert.ok(
      !releases.some((r) => r.tag_name === tag && r.draft),
      'Existing draft for ' + tag + '. Follow the draft publication steps in docs/RELEASE.md.',
    )
  }
  const ref = get('commits/' + encodeURIComponent(sha))
  assert.equal(ref.sha, sha)
  const files = get('actions/runs/' + id + '/artifacts').artifacts.filter((a) =>
    a.name.startsWith('contact-'),
  )
  assert.deepEqual(files.map((a) => a.name).sort(), targets.map((t) => 'contact-' + t).sort())
  for (const a of files) {
    assert.ok(!a.expired && a.size_in_bytes > 0 && a.size_in_bytes <= 160 << 20)
  }
  mkdirSync('artifacts', { recursive: true })
  const root = realpathSync('artifacts')
  assert.equal(root, join(realpathSync('.'), 'artifacts'))
  const dir = mkdtempSync(join(root, 'candidate-'))
  try {
    gh('run', 'download', id, '--repo', repo, '--pattern', 'contact-*', '--dir', dir)
    for (const t of targets) {
      assert.deepEqual(readdirSync(join(dir, 'contact-' + t)).sort(), [
        'Contact-' + t + '.json',
        'Contact-' + t + '.zip',
      ])
    }
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/signing.ps1', '-Action', 'SignAll'],
      {
        env: { ...process.env, CONTACT_CANDIDATE_DIR: dir },
        stdio: 'inherit',
        windowsHide: true,
      },
    )
    const assets = targets.flatMap((t) =>
      ['.zip', '.json', '.json.sig'].map((ext) => join(dir, 'Contact-' + t + ext)),
    )
    assets.push(windowsInstaller(dir))
    if (!publish) {
      console.log('Verified local build. No publication requested.')
      return
    }
    // A pre-existing tag must point to the reviewed SHA. Never move a tag.
    const remote = text('git', [
      'ls-remote',
      '--tags',
      'https://github.com/' + repo + '.git',
      'refs/tags/' + tag,
      'refs/tags/' + tag + '^{}',
    ])
    if (remote) {
      assert.equal(get('commits/' + tag).sha, sha, 'Tag points to another commit')
    }
    const url = gh(
      'release',
      'create',
      tag,
      ...assets,
      '--repo',
      repo,
      '--target',
      sha,
      '--title',
      'Contact ' + version,
      '--generate-notes',
      ...(remote ? ['--verify-tag'] : []),
    )
    console.log(url)
  } finally {
    assert.equal(dirname(realpathSync(dir)), root)
    rmSync(dir, { recursive: true, force: true })
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [, , id, flag, ...rest] = process.argv
  assert.ok((!flag || flag === '--publish') && !rest.length)
  prepare(id, flag === '--publish')
}
