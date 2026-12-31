// MAILSWIPE.1 — each swipe on a Mail row does what its panel says.
// ReanimatedSwipeable names the way the finger went, not the side that opened:
// 'right' when the LEFT panel is showing, 'left' when the RIGHT one is
// (dispatchEndEvents, react-native-gesture-handler 2.32). There is no RN
// component runner and CI does not install mobile/node_modules, so this takes
// the screen's own handler out of its source and runs it.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const code = stripComments(readFileSync(path.resolve(import.meta.dirname, '../mobile/app/(staff)/(tabs)/email.jsx'), 'utf8'))
const between = (from, to) => {
  const start = code.indexOf(from)
  const end = code.indexOf(to, start)
  expect(start, from).toBeGreaterThan(-1)
  expect(end, to).toBeGreaterThan(start)
  return code.slice(start + from.length, end)
}

function swipe(direction) {
  const onArchive = vi.fn()
  const onToggleRead = vi.fn()
  const source = between('onSwipeableOpen={', '}\n')
  new Function('onArchive', 'onToggleRead', `return (${source})`)(onArchive, onToggleRead)(direction)
  return { archived: onArchive.mock.calls.length, readToggled: onToggleRead.mock.calls.length }
}

describe('a swipe on a Mail row', () => {
  it('has Archive on the left panel and Mark as read on the right one', () => {
    const left = between('renderLeftActions={', 'renderRightActions={')
    const right = between('renderRightActions={', 'onSwipeableOpen={')
    expect(left).toContain("'Archive'")
    expect(left).not.toContain('Mark as read')
    expect(right).toContain("'Mark as read'")
    expect(right).not.toContain("'Archive'")
  })

  it('to the right, which shows Archive, archives', () => {
    expect(swipe('right')).toEqual({ archived: 1, readToggled: 0 })
  })

  it('to the left, which shows Mark as read, changes the read state', () => {
    expect(swipe('left')).toEqual({ archived: 0, readToggled: 1 })
  })
})
