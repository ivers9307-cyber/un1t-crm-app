import { describe, it, expect } from 'vitest'
import { validatePasswordComplexity } from './schemas'
import { generateStrongPassword } from './strong-password'

describe('generateStrongPassword', () => {
  it('meets the whole Supabase policy every time, at the length asked for', () => {
    for (const length of [8, 16, 64]) {
      for (let i = 0; i < 300; i++) {
        const password = generateStrongPassword(length)
        expect(password).toHaveLength(length)
        expect(validatePasswordComplexity(password)).toBeNull()
      }
    }
  })

  it('does not keep the guaranteed characters in fixed places', () => {
    const firstIsLower = Array.from({ length: 300 }, () => /[a-z]/.test(generateStrongPassword(16)[0]))
    expect(new Set(firstIsLower).size).toBe(2)
  })

  it('refuses a length Supabase or bcrypt would not take', () => {
    for (const length of [7, 73, 16.5, undefined]) expect(() => generateStrongPassword(length)).toThrow(RangeError)
  })
})
