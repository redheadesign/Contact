import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pin from './kit.lock.json' with { type: 'json' }

const root = fileURLToPath(new URL('../vendor/heroui-pro', import.meta.url))
const label = `HeroUI Pro ${pin.version}`

export function verifyKit() {
  for (const dir of [dirname(root), root]) {
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(
        `${label} отсутствует. Выполните python scripts/kit.py "путь/hero-pro.zip" или выберите CONTACT_PUBLIC_UI=1. См. docs/UI-KIT.md.`,
      )
    }
  }
  const invalid = () => {
    throw new Error(`Папка vendor/heroui-pro не совпадает с ${label}. См. docs/UI-KIT.md.`)
  }
  const names = []
  function visit(prefix) {
    for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name
      if (entry.isDirectory()) visit(name + '/')
      else if (entry.isFile() && names.length < pin.files) names.push(name)
      else invalid()
    }
  }
  visit('')
  if (names.length !== pin.files) invalid()
  // Match kit.py on both platforms. Hash relative POSIX paths and binary digests.
  const tree = createHash('sha256')
  let bytes = 0
  for (const name of names.sort()) {
    const file = join(root, name)
    bytes += lstatSync(file).size
    if (bytes > pin.bytes) invalid()
    tree.update(name + '\0').update(createHash('sha256').update(readFileSync(file)).digest())
  }
  if (bytes !== pin.bytes || tree.digest('hex') !== pin.sha256) invalid()
  return label
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(verifyKit(), '· SHA-256', pin.sha256)
}
