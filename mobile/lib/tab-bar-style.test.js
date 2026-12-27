import { describe, it, expect } from 'vitest'
import { tabLabelSize, tabBadge } from './tab-bar-style.js'

describe('tabLabelSize', () => {
  it('12 up to six tabs, 11 for seven', () => {
    expect(tabLabelSize(4)).toBe(12)
    expect(tabLabelSize(6)).toBe(12)
    expect(tabLabelSize(7)).toBe(11)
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
