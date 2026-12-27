import { describe, it, expect } from 'vitest'
import { tabLabelSize, tabBadge } from './tab-bar-style.js'

describe('tabLabelSize', () => {
  it('is 12 up to six tabs, from a 360-wide phone up', () => {
    expect(tabLabelSize(4, 360)).toBe(12)
    expect(tabLabelSize(6, 360)).toBe(12)
    expect(tabLabelSize(6, 402)).toBe(12)
    expect(tabLabelSize(6, 1024)).toBe(12)
  })
  it('shrinks for race day\'s seventh tab so "Dashboard" is never cut', () => {
    expect(tabLabelSize(7, 402)).toBe(11.5)
    expect(tabLabelSize(7, 360)).toBe(10)
    for (const width of [360, 375, 390, 402, 430]) {
      for (const count of [4, 5, 6, 7]) expect(tabLabelSize(count, width) * 4.86).toBeLessThanOrEqual(width / count)
    }
  })
})
describe('tabBadge', () => {
  it('nothing at zero or unknown, 99+ above 99', () => {
    expect(tabBadge(0)).toBeUndefined()
    expect(tabBadge(undefined)).toBeUndefined()
    expect(tabBadge(7)).toBe(7)
    expect(tabBadge(99)).toBe(99)
    expect(tabBadge(100)).toBe('99+')
  })
})
