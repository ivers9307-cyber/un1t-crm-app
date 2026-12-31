// EXPO58.1: on an iPhone the navigation library decides the colour of the
// clock and battery, and does not see a bare <StatusBar>. AppStatusBar tells
// both, so every screen must use it, and the root Stack must pass it on.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createStatusBarStack } from '../mobile/lib/status-bar-style'

const MOBILE = join(process.cwd(), 'mobile')

function sources(dir) {
  return readdirSync(join(MOBILE, dir), { recursive: true })
    .map(String)
    .filter((f) => /\.jsx?$/.test(f))
    .map((f) => join(dir, f))
}

describe('the status bar colour', () => {
  it('is dark until a screen asks for something else', () => {
    expect(createStatusBarStack().current()).toBe('dark')
  })

  it('follows the newest screen, and goes back when that screen leaves', () => {
    const stack = createStatusBarStack()
    const leaveRoot = stack.push('dark')
    const leaveHome = stack.push('light')
    expect(stack.current()).toBe('light')
    const leaveBanner = stack.push('dark')
    expect(stack.current()).toBe('dark')
    // An older screen leaving first changes nothing on top.
    leaveHome()
    expect(stack.current()).toBe('dark')
    leaveBanner()
    leaveRoot()
    expect(stack.current()).toBe('dark')
  })

  it('tells its listeners, and forgets a screen only once', () => {
    const stack = createStatusBarStack()
    const seen = []
    const stop = stack.subscribe(() => seen.push(stack.current()))
    stack.push('light')
    const leave = stack.push('light')
    leave()
    leave()
    expect(stack.current()).toBe('light')
    stop()
    stack.push('dark')
    expect(seen).not.toContain('dark')
  })

  it('is set only through AppStatusBar', () => {
    const direct = [...sources('app'), ...sources('components')]
      .filter((f) => f !== join('components', 'AppStatusBar.jsx'))
      .filter((f) => /expo-status-bar|\bStatusBar\b[^'"\n]*from 'react-native'/.test(readFileSync(join(MOBILE, f), 'utf8')))
    expect(direct).toEqual([])
  })

  it('is passed to the root Stack, and to the member screens that cover everything', () => {
    expect(readFileSync(join(MOBILE, 'app/_layout.jsx'), 'utf8')).toMatch(/screenOptions=\{\{[^}]*statusBarStyle/)
    expect(readFileSync(join(MOBILE, 'app/(member)/_layout.jsx'), 'utf8')).toMatch(/statusBarStyle: 'light'/)
  })
})
