// LIVECHAT.1 — the shared parts of a live Messages screen.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createLiveReloader, createNewestOnly, isNearEnd, keepSame, chatSignature } from '../shared/live-rows.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('createLiveReloader', () => {
  it('turns a burst of changes into one load', async () => {
    const reload = vi.fn(async () => {})
    const live = createLiveReloader(reload)
    live.soon(); live.soon(); live.soon()
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(300)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('loads once more when a change lands during a load', async () => {
    const waiting = []
    const reload = vi.fn(() => new Promise((resolve) => waiting.push(resolve)))
    const live = createLiveReloader(reload)
    live.now(); live.now(); live.now()
    expect(reload).toHaveBeenCalledTimes(1)
    waiting[0]()
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledTimes(2)
    waiting[1]()
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('a failed load does not stop the next one', async () => {
    const reload = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue()
    const live = createLiveReloader(reload)
    await live.now()
    await live.now()
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('does nothing once stopped', async () => {
    const reload = vi.fn(async () => {})
    const live = createLiveReloader(reload)
    live.soon()
    live.stop()
    live.soon(); live.now()
    await vi.advanceTimersByTimeAsync(1000)
    expect(reload).not.toHaveBeenCalled()
  })
})

it('createNewestOnly: an older answer that arrives late is refused', () => {
  const start = createNewestOnly()
  const first = start()
  const second = start()
  expect(second()).toBe(true)
  expect(first()).toBe(false)
  expect(start()()).toBe(true)
})

it('chatSignature moves on a new message and on a delivery state', () => {
  const a = [{ id: '1', status: 'sent' }]
  expect(chatSignature([{ id: '1', status: 'sent' }])).toBe(chatSignature(a))
  expect(chatSignature([{ id: '1', status: 'failed' }])).not.toBe(chatSignature(a))
  expect(chatSignature([...a, { id: '2' }])).not.toBe(chatSignature(a))
  expect(chatSignature([])).not.toBe('')
})

it('keepSame keeps the old value only when nothing changed', () => {
  const prev = [{ id: '1' }]
  expect(keepSame(prev, [{ id: '1' }])).toBe(prev)
  const next = [{ id: '1' }, { id: '2' }]
  expect(keepSame(prev, next)).toBe(next)
})

it('isNearEnd', () => {
  const at = (y) => ({ contentOffset: { y }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } })
  expect(isNearEnd(at(1400))).toBe(true)
  expect(isNearEnd(at(900))).toBe(false)
})
