import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { tabLabelSize, tabBadge, TAB_LABEL_MARGIN } from './tab-bar-style.js'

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
// Only where the phone packages are installed: the unit tests in CI run without them.
const LIB = 'mobile/node_modules/expo-router/build/react-navigation/bottom-tabs/views/BottomTabItem.js'
describe('TAB_LABEL_MARGIN', () => {
  it('is on the label', () => {
    expect(fs.readFileSync('mobile/app/(staff)/(tabs)/_layout.jsx', 'utf8')).toMatch(/tabBarLabelStyle: \{[^}]*marginHorizontal: TAB_LABEL_MARGIN/)
  })
  it.skipIf(!fs.existsSync(LIB))('cancels the padding React Navigation puts inside each tab', () => {
    const lib = fs.readFileSync(LIB, 'utf8')
    const padding = lib.match(/tabVerticalUiKit: \{[^}]*padding: (\d+)/)?.[1]
    expect(Number(padding)).toBe(-TAB_LABEL_MARGIN)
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
