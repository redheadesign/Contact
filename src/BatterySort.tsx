import { Button, Dropdown } from '@heroui/react'
import { ArrowDownUp, BatteryFull, BatteryLow } from 'lucide-react'
import { completeness, fields, type Contact } from './model'
import './battery-sort.css'

const options = [
  { id: 'original', label: 'Исходный порядок', Icon: ArrowDownUp },
  { id: 'full', label: 'Сначала полные', Icon: BatteryFull },
  { id: 'empty', label: 'Сначала пустые', Icon: BatteryLow },
] as const
export type BatteryOrder = (typeof options)[number]['id']

export function orderByBattery(contacts: Contact[], order: BatteryOrder) {
  if (order === 'original') return contacts
  // Keep the original order within each charge level, including across pages.
  const levels = Array.from({ length: Object.keys(fields).length + 1 }, (): Contact[] => [])
  for (const contact of contacts) levels[completeness(contact)].push(contact)
  return (order === 'full' ? levels.reverse() : levels).flat()
}

export function BatterySort({
  order,
  onChange,
}: {
  order: BatteryOrder
  onChange: (value: BatteryOrder) => void
}) {
  const { Icon, label } = options.find((option) => option.id === order)!
  return (
    <Dropdown>
      <Button
        isIconOnly
        variant="ghost"
        className={'icon ' + (order === 'original' ? 'white' : 'active')}
        aria-label="Сортировка по заполненности"
        aria-description={label}
      >
        <span title={'Заполненность · ' + label}>
          <Icon size={20} aria-hidden />
        </span>
      </Button>
      <Dropdown.Popover placement="bottom end" offset={6} className="battery-sort">
        <Dropdown.Menu
          aria-label="Заполненность"
          selectionMode="single"
          selectedKeys={[order]}
          disallowEmptySelection
          shouldCloseOnSelect
          onSelectionChange={(keys) => {
            const next = options.find(({ id }) => keys !== 'all' && keys.has(id))
            if (next) onChange(next.id)
          }}
        >
          {options.map(({ id, label, Icon }) => (
            <Dropdown.Item key={id} id={id} textValue={label}>
              <Icon size={17} aria-hidden />
              {label}
              <Dropdown.ItemIndicator />
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  )
}
