import type { ReactNode } from 'react'
import { GridList, GridListItem, type Key } from 'react-aria-components'

type Slot = { children: ReactNode }
type List = Slot & {
  'aria-label': string
  variant: 'secondary'
  onAction: (id: Key) => void
}

function Root({ children, onAction, 'aria-label': label }: List) {
  return (
    <GridList aria-label={label} onAction={onAction} className="list-view">
      {children}
    </GridList>
  )
}

function Item({ id, textValue, children }: Slot & { id: string; textValue: string }) {
  return (
    <GridListItem className="list-view__item" id={id} textValue={textValue}>
      {children}
    </GridListItem>
  )
}

export const ListView = Object.assign(Root, {
  Item,
  ItemContent: ({ children }: Slot) => <div className="list-view__item-content">{children}</div>,
  ItemAction: ({ children }: Slot) => <span className="list-view__item-action">{children}</span>,
  Title: ({ children }: Slot) => <span className="list-view__title">{children}</span>,
  Description: ({ children }: Slot) => <span className="list-view__description">{children}</span>,
})
