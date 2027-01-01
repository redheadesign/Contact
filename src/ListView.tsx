import { Group, Panel, Separator } from 'react-resizable-panels'
import type { ReactNode } from 'react'
import type { Key } from 'react-aria-components'
import { Virtualizer, ListLayout } from 'react-aria-components/Virtualizer'
import { ListBox, ToggleButton, ToggleButtonGroup } from '@heroui/react'
export { EmptyState } from '@heroui/react'
export function Navbar({ children }: Slot) {
  return <nav>{children}</nav>
}
function Switch({
  selectedKey,
  onSelectionChange,
  children,
  ...rest
}: Slot & {
  'aria-label': string
  className: string
  selectedKey: string
  onSelectionChange: (k: Key) => void
  isDisabled?: boolean
}) {
  return (
    <ToggleButtonGroup
      {...rest}
      selectedKeys={[selectedKey]}
      disallowEmptySelection
      selectionMode="single"
      onSelectionChange={(keys) => {
        if (keys.size) onSelectionChange([...keys][0])
      }}
    >
      {children}
    </ToggleButtonGroup>
  )
}
export const Segment = Object.assign(Switch, { Item: ToggleButton })

type Slot = { children: ReactNode }
type List<T extends object> = {
  items?: Iterable<T>
  dependencies?: readonly unknown[]
  children: ReactNode | ((item: T) => ReactNode)
  className?: string
  virtualized?: boolean
  rowHeight?: number
  'aria-label': string
  variant: 'secondary'
  onAction: (id: Key) => void
}

function Root<T extends object>({ children, items, dependencies, onAction,
  className = '', virtualized, rowHeight, 'aria-label': label }: List<T>) {
  const view = (
    <ListBox aria-label={label} onAction={onAction} className={'list-view ' + className}
      items={items} dependencies={dependencies}>
      {children}
    </ListBox>
  )
  return virtualized
    ? <Virtualizer layout={ListLayout} layoutOptions={{ rowHeight }}>{view}</Virtualizer>
    : view
}

function Item({ id, textValue, children }: Slot & { id: string; textValue: string }) {
  return (
    <ListBox.Item className="list-view__item" id={id} textValue={textValue}>
      {children}
    </ListBox.Item>
  )
}

export const ListView = Object.assign(Root, {
  Item,
  ItemContent: ({ children }: Slot) => <div className="list-view__item-content">{children}</div>,
  ItemAction: ({ children }: Slot) => <span className="list-view__item-action">{children}</span>,
  Title: ({ children }: Slot) => <span className="list-view__title">{children}</span>,
  Description: ({ children }: Slot) => <span className="list-view__description">{children}</span>,
})

export const Resizable = Object.assign(Group, { Panel, Handle: Separator })
