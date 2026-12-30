import { Group, Panel, Separator } from 'react-resizable-panels'
import type { ReactNode } from 'react'
import type { Key } from 'react-aria-components'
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
type List = Slot & {
  'aria-label': string
  variant: 'secondary'
  onAction: (id: Key) => void
}

function Root({ children, onAction, 'aria-label': label }: List) {
  return (
    <ListBox aria-label={label} onAction={onAction} className="list-view">
      {children}
    </ListBox>
  )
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
