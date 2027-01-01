import { useLayoutEffect, useRef } from 'react'

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)')
const settle = 'cubic-bezier(.2, .8, .2, 1)'

// Animate the new view only. The previous contact is never painted over it or
// left focusable while the user is moving through results with the keyboard.
function enter(node: HTMLElement | null, transform: string, duration: number, opacity = .7) {
  if (!node?.animate || reduced().matches) return
  const effect = node.animate([
    { transform, opacity },
    { transform: 'none', opacity: 1 },
  ], { duration, easing: settle })
  return () => effect.cancel()
}

function depth(screen: string) {
  if (screen === 'directory') return 0
  if (['settings', 'tg', 'analysis', 'archive', 'assistant', 'filters'].includes(screen)) return 1
  if (['edit', 'delete', 'refresh', 'save'].includes(screen)) return 3
  return 2
}

export function useDetailMotion(screen: string, contact?: string) {
  const panel = useRef<HTMLDivElement>(null)
  const previous = useRef<string>(undefined)
  useLayoutEffect(() => {
    const from = previous.current
    previous.current = screen
    if (!from || !panel.current || reduced().matches) return
    const body = panel.current.querySelector<HTMLElement>('.pane:not([hidden]) .pane-body')
    if (screen === from) {
      // Typing in search can change the best match on every keystroke.
      if (!contact || document.activeElement?.closest('.search')) return
      const portrait = enter(body?.querySelector('.profile-portrait') ?? null, 'scale(.94)', 195)
      const details = enter(body, 'translateY(3px)', 145, .82)
      return () => { portrait?.(); details?.() }
    }
    const direction = Math.sign(depth(screen) - depth(from))
    return enter(body, direction ? 'translateX(' + direction * 11 + 'px)' : 'translateY(5px)', 185)
  }, [screen, contact])
  return panel
}

// One background follows the selection. Never slide it across the large
// gap between navigation and settings. Resize and first layout are instant.
export function useRailMotion(selected: string, update: boolean, lock: boolean) {
  const rail = useRef<HTMLDivElement>(null)
  const last = useRef<number>(undefined)
  useLayoutEffect(() => {
    const root = rail.current
    const item = root?.querySelector<HTMLElement>('[aria-current="page"]')
    const highlight = root?.querySelector<HTMLElement>('.rail-highlight')
    if (!highlight || !root) return
    highlight.hidden = !item
    if (!item) { last.current = undefined; return }
    const motion = reduced()
    const position = (animate: boolean) => {
      const y = item.offsetTop
      const height = item.offsetHeight
      const distance = Math.abs(y - (last.current ?? y))
      last.current = y
      highlight.style.transitionDuration = animate && !motion.matches &&
        distance > 0 && distance < height * 3.6 ? '215ms' : '0s'
      highlight.style.height = height + 'px'
      highlight.style.transform = 'translateY(' + y + 'px)'
    }
    position(true)
    const snap = () => position(false)
    const observer = new ResizeObserver(() => {
      if (item.offsetTop !== last.current || item.offsetHeight !== highlight.offsetHeight) snap()
    })
    observer.observe(root)
    observer.observe(item)
    motion.addEventListener('change', snap)
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', snap)
    }
  }, [selected, update, lock])
  return rail
}
