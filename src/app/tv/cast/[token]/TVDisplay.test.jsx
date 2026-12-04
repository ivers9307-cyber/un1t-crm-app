// @vitest-environment jsdom
//
// TVDATE.1 — a broken image must show the idle screen, not a black panel, and
// must not latch: a later push (new pushed_at) can show an image again.

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react'

vi.mock('@/components/tv-font', () => ({ tvFont: { style: { fontFamily: 'sans-serif' } }, tvFontFamily: 'sans-serif' }))
vi.mock('@/components/TemplateCanvas', () => ({ default: () => null }))
vi.mock('@/components/HyroxBoard', () => ({ default: () => null }))

import TVDisplay from './TVDisplay.jsx'

const initial = (pushedAt) => ({
  timezone: 'Europe/Dublin',
  display: { id: 'd1', rotation: 0, logo_url: null, company_name: 'Gym North' },
  content: {
    source_type: 'storage', resolved_url: 'https://sb.test/loc/a.png', label: 'Dated photo',
    pushed_at: pushedAt, triggered_by: 'scheduled',
  },
})

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('TVDisplay', () => {
  it('a broken image shows the idle screen', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    await act(async () => { vi.advanceTimersByTime(1000) })
    const img = screen.getByAltText('Dated photo')
    await act(async () => { fireEvent.error(img) })
    expect(screen.queryByAltText('Dated photo')).toBeNull()
    expect(screen.getByText('Gym North')).toBeTruthy()
  })

  it('the failure does not latch: a fresh mount (the page reloads on a new push) shows the image', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    const { rerender } = render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    expect(screen.getByAltText('Dated photo')).toBeTruthy()
    await act(async () => { fireEvent.error(screen.getByAltText('Dated photo')) })
    expect(screen.queryByAltText('Dated photo')).toBeNull()
    // The cast page hard-reloads on a new pushed_at, which mounts afresh.
    rerender(<TVDisplay token="t" initial={initial('p1')} kiosk={false} key="after-reload" />)
    expect(screen.getByAltText('Dated photo')).toBeTruthy()
  })

  it('retries a broken image after 30 s with a fresh address, then backs off to 60 s', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    const firstSrc = screen.getByAltText('Dated photo').getAttribute('src')
    await act(async () => { fireEvent.error(screen.getByAltText('Dated photo')) })
    expect(screen.queryByAltText('Dated photo')).toBeNull()

    await act(async () => { vi.advanceTimersByTime(29_000) })
    expect(screen.queryByAltText('Dated photo')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(1_000) })
    const retried = screen.getByAltText('Dated photo')
    expect(retried.getAttribute('src')).not.toBe(firstSrc)

    // A second failure waits 60 s, not 30.
    await act(async () => { fireEvent.error(retried) })
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(screen.queryByAltText('Dated photo')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(30_000) })
    const third = screen.getByAltText('Dated photo')
    expect(third.getAttribute('src')).not.toBe(retried.getAttribute('src'))
  })

  it('a successful load resets the backoff to 30 s', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    await act(async () => { fireEvent.error(screen.getByAltText('Dated photo')) })
    await act(async () => { vi.advanceTimersByTime(30_000) })
    await act(async () => { fireEvent.load(screen.getByAltText('Dated photo')) })
    await act(async () => { fireEvent.error(screen.getByAltText('Dated photo')) })
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(screen.getByAltText('Dated photo')).toBeTruthy()
  })

  it('a content change cancels the pending retry', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const next = { ...initial('p2') }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => next })))
    render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    await act(async () => { fireEvent.error(screen.getByAltText('Dated photo')) })
    // The poll at 6 s sees the new push and reloads; the retry must not fire.
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(reload).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.queryByAltText('Dated photo')).toBeNull()
  })

  it('a 404 backs the poll off to 5 minutes; a later 200 resumes the 6-second cadence', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const same = initial('p1')
    const fetchMock = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: 'invalid_token' }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<TVDisplay token="t" initial={same} kiosk={false} />)

    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // Not at 6 s: the next poll waits 5 minutes.
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // The TV is switched back on: the 5-minute poll answers 200.
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => same }))
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000 - 6000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Back to every 6 s, with the usual change check (same content: no reload).
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(reload).not.toHaveBeenCalled()
  })

  it('a poll that never answers is aborted at 20 s and the next poll comes one normal interval later', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const signals = []
    const fetchMock = vi.fn((_url, init) => { signals.push(init.signal); return new Promise(() => {}) })
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(19_999) })
    expect(signals[0].aborted).toBe(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(signals[0].aborted).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(5999) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Unmount mid-attempt: the attempt is dropped and no further poll runs.
    unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a body read that never settles is abandoned at 20 s too', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(6000 + 20_000 + 6000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a fast answer clears the abort timer', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const same = initial('p1')
    const signals = []
    const fetchMock = vi.fn(async (_url, init) => { signals.push(init.signal); return { ok: true, status: 200, json: async () => same } })
    vi.stubGlobal('fetch', fetchMock)
    render(<TVDisplay token="t" initial={same} kiosk={false} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(signals[0]).toBeTruthy()
    expect(signals[0].aborted).toBe(false)
  })

  it('a 500 keeps the normal interval', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const fetchMock = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<TVDisplay token="t" initial={initial('p1')} kiosk={false} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reloads when the day changes but pushed_at stays the same', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const mon = { ...initial('same'), content: { ...initial('same').content, show_on: '2026-12-01' } }
    const tue = { ...mon, content: { ...mon.content, show_on: '2026-12-02', resolved_url: 'https://sb.test/loc/b.png' } }
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => mon }))
    vi.stubGlobal('fetch', fetchMock)
    render(<TVDisplay token="t" initial={mon} kiosk={false} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(reload).not.toHaveBeenCalled()
    fetchMock.mockImplementation(async () => ({ ok: true, json: async () => tue }))
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
