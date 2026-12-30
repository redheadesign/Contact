import type { ComponentProps, ReactNode } from 'react'
import { Checkbox, Label, Button as HeroButton, Tooltip } from '@heroui/react'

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

// Keep short icon actions discoverable without permanent captions.
export function Button({ title, ...props }: ComponentProps<typeof HeroButton> & { title?: string }) {
  if (!title) return <HeroButton {...props} />
  return (
    <Tooltip delay={650} closeDelay={0}>
      <HeroButton {...props} />
      <Tooltip.Content>{title}</Tooltip.Content>
    </Tooltip>
  )
}
