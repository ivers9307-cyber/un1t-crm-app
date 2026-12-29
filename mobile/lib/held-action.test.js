import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHeldAction, HOLD_MS } from './held-action'

describe('createHeldAction', () => {
  let commit, onChange, held
  beforeEach(() => {
    vi.useFakeTimers()
    commit = vi.fn(); onChange = vi.fn()
    held = createHeldAction({ commit, onChange })
  })
  afterEach(() => vi.useRealTimers())

  it('sends once, after the hold', () => {
    held.hold({ id: 'a' })
    vi.advanceTimersByTime(HOLD_MS - 1)
    expect(commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    held.flush()
    expect(commit.mock.calls).toEqual([[{ id: 'a' }]])
    expect(onChange.mock.calls).toEqual([[{ id: 'a' }], [null]])
  })
  it('undo sends nothing', () => {
    held.hold({ id: 'a' })
    held.undo()
    vi.advanceTimersByTime(HOLD_MS * 2)
    held.flush()
    expect(commit).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
  it('a second action sends the first at once; leaving sends the held one', () => {
    held.hold({ id: 'a' })
    held.hold({ id: 'b' })
    expect(commit.mock.calls).toEqual([[{ id: 'a' }]])
    expect(onChange).toHaveBeenLastCalledWith({ id: 'b' })
    held.flush()
    expect(commit).toHaveBeenLastCalledWith({ id: 'b' })
    vi.advanceTimersByTime(HOLD_MS)
    expect(commit).toHaveBeenCalledTimes(2)
  })
})
