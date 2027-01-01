import welcome from './art/welcome.webp?inline'
import archive from './art/archive.webp?inline'
import search from './art/search.webp?inline'
import ask from './art/ask.webp?inline'

// Bundled locally. The neighbouring heading already announces the state.
const artwork = { welcome, archive, search, ask }

export function EmptyArt({ name }: { name: keyof typeof artwork }) {
  return <img className="empty-art" data-art={name} src={artwork[name]}
    width={96} height={96} alt="" aria-hidden draggable={false} />
}
