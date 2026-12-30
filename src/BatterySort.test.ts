import { describe, expect, it } from 'vitest'
import { orderByBattery } from './BatterySort'
import { empty } from './model'

describe('battery order', () => {
  it('sorts the entire selection stably by saved fields without modifying the source', () => {
    const contacts = Array.from({ length: 135 }, () => ({ ...empty(), name: 'Тест Т-Банк' }))
    const sparse = empty()
    const full = { ...empty(), name: 'Тест', company: 'A', role: 'PM', bio: 'Обо мне', channel: '@demo' }
    const partial = { ...empty(), name: 'Тест', company: '  ', role: 'PM' }
    const source = [sparse, ...contacts, full, partial]
    expect(orderByBattery(source, 'full')).toEqual([full, partial, ...contacts, sparse])
    expect(orderByBattery(source, 'empty')).toEqual([sparse, ...contacts, partial, full])
    expect(orderByBattery(source, 'original')).toEqual([sparse, ...contacts, full, partial])
    expect(source).toEqual([sparse, ...contacts, full, partial])
  })
})
