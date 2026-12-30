import type { ReactNode } from 'react'
import { Checkbox, Label } from '@heroui/react'

export function CheckField({
  children,
  isSelected,
  onChange,
  isDisabled,
}: {
  children: ReactNode
  isSelected: boolean
  onChange: (value: boolean) => void
  isDisabled?: boolean
}) {
  return (
    <Checkbox className="check" isSelected={isSelected} onChange={onChange} isDisabled={isDisabled}>
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        <Label>{children}</Label>
      </Checkbox.Content>
    </Checkbox>
  )
}
