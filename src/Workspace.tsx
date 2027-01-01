import type { ReactNode } from 'react'
import { Button } from './Kit'
import { Navbar } from '#contact-list'
import { useRailMotion } from './useMotion'
import { ArrowLeft, ChevronLeft, UsersRound, ScanSearch, Sparkles, Archive, Settings, Lock, ArrowDownCircle, type LucideIcon } from 'lucide-react'

type Section = 'contacts' | 'tg' | 'analysis' | 'assistant' | 'archive' | 'settings' | 'updates'
type Link = {
  id: Section
  icon: LucideIcon
  title: string
  short: string
}
const main: Link[] = [
  { id: 'contacts', icon: UsersRound, title: 'Картотека', short: 'Картотека' },
  { id: 'assistant', icon: Sparkles, title: 'Спросить Codex', short: 'Codex' },
  { id: 'analysis', icon: ScanSearch, title: 'Разбор контактов', short: 'Разбор' },
  { id: 'archive', icon: Archive, title: 'Архив', short: 'Архив' },
]

export function Navigation({ selected, navigate, minimal, update, lock, count }: {
  selected: Section
  navigate: (id: Section) => void
  minimal: boolean
  update: boolean
  lock?: () => void
  count: number
}) {
  const rail = useRailMotion(selected, update, !!lock)
  const item = ({ id, icon: Icon, title, short }: Link) => (
    <Button key={id} className={'rail-item rail-' + id} variant="ghost"
      aria-current={(selected === 'tg' ? 'contacts' : selected) === id ? 'page' : undefined}
      aria-label={title} title={id === 'archive' ? title + ' (' + count + ')' : title}
      onPress={() => navigate(id)}>
      <Icon aria-hidden size={21} />
      <span>{short}</span>
    </Button>
  )
  return (
    <Navbar>
      <div ref={rail} className="rail">
        <div className="rail-highlight" aria-hidden />
        <svg className="contact-mark" width="34" height="34" viewBox="0 0 32 32" role="img" aria-label="Contact">
          <rect x="1" y="1" width="30" height="30" rx="9" fill="#1464fa" />
          <path d="M20 9a8 8 0 1 0 0 14" stroke="white" fill="none" style={{ strokeWidth: 3.6 }} strokeLinecap="round" />
          <circle cx="22" cy="16" r="3" fill="white" />
        </svg>
        {(minimal ? main.slice(0, 1) : main).map(item)}
        <div className="rail-space" />
        {update && item({ id: 'updates', icon: ArrowDownCircle, title: 'Доступно обновление', short: 'Обновить' })}
        {lock && <Button className="rail-item rail-lock" variant="ghost" title="Заблокировать"
          aria-label="Заблокировать" onPress={lock}><Lock size={19} /><span>Блокировка</span></Button>}
        {item({ id: 'settings', icon: Settings, title: 'Настройки', short: 'Настройки' })}
      </div>
    </Navbar>
  )
}

export function Pane({ title, name, back, children, hidden = false }: {
  title: string
  name: string
  back?: () => void
  children: ReactNode
  hidden?: boolean
}) {
  return (
    <section className={'pane pane-' + name} aria-label={title} hidden={hidden}>
      {back && <header className="pane-header">
        {name === 'profile' && title === 'Сводка'
          ? <Button variant="ghost" className="profile-back" aria-label="Назад" onPress={back}>
              <ChevronLeft size={15} />{title}
            </Button>
          : <>
              <Button isIconOnly variant="ghost" className="icon" aria-label="Назад" title="Назад (Esc)" onPress={back}>
                <ArrowLeft size={20} />
              </Button>
              <h2>{title}</h2>
            </>}
        {name === 'tg' && <div id="telegram-toolbar" />}
      </header>}
      <div className="pane-scroll">
        <div className="pane-body">{children}</div>
      </div>
    </section>
  )
}
