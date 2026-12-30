import { describe, expect, it } from 'vitest'
import { profileInput } from './telegramSetup'
import { handle } from './model'

describe('Telegram Web profile entry', () => {
  it('accepts single public profile links and preserves user input while typing', () => {
    expect(profileInput('  https://t.me/Example_user/ ')).toBe('@Example_user')
    expect(profileInput('telegram.me/username')).toBe('@username')
    expect(profileInput('@Example_user')).toBe('@Example_user')
    expect(profileInput('https://t.')).toBe('https://t.')
    expect(profileInput('https://t.me/' + 'a'.repeat(32))).toBe('@' + 'a'.repeat(32))
  })
  it('does not turn invite, sign-in or message URLs into handles', () => {
    for (const value of [
      'https://t.me/+example',
      'https://t.me/login',
      'https://t.me/login?code=example',
      'https://t.me/c/123/4',
      'https://t.me/example/1',
      'https://t.me/username#secret',
      'http://t.me/username',
      'https://t.me.example.org/username',
      'tg://login?token=test',
      'https://t.me/' + 'a'.repeat(33),
    ])
      expect(handle(profileInput(value))).toBe('')
  })
})
