import { Label, ListBox, Select } from '@heroui/react'
import './FilterSelect.css'

type FilterSelectProps = {
  label: string
  value: string
  options: [string, string][]
  onChange: (value: string) => void
}

export function FilterSelect({ label, value, options, onChange }: FilterSelectProps) {
  return (
    <Select
      className="filter-select"
      fullWidth
      value={value}
      onChange={(key) => onChange(String(key ?? ''))}
    >
      <Label>{label}</Label>
      <Select.Trigger>
        <Select.Value>{({ selectedText }) => selectedText}</Select.Value>
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover className="filter-options" placement="bottom start" offset={5} maxHeight={270}>
        <ListBox>
          {options.map(([id, text]) => (
            <ListBox.Item key={id} id={id} textValue={text}>
              <span title={text}>{text}</span>
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  )
}
