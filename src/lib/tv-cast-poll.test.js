// SCREENMODE.9 — how often the cast page polls for a push.
import { describe, it, expect } from 'vitest'
import { CAST_POLL_MS, CAST_KIOSK_POLL_MS, CAST_GONE_POLL_MS, isKioskParam, castPollMs, nextCastPollMs, castContentKey } from './tv-cast-poll.js'

describe('tv-cast-poll', () => {
  it('exports the two intervals', () => {
    expect(CAST_POLL_MS).toBe(6000)
    expect(CAST_KIOSK_POLL_MS).toBe(60_000)
  })

  it('kiosk slows the poll to 60 s and anything else keeps 6 s', () => {
    expect(castPollMs(true)).toBe(60_000)
    expect(castPollMs(false)).toBe(6000)
  })

  it('only the exact string "1" is the kiosk flag', () => {
    expect(isKioskParam('1')).toBe(true)
    expect(isKioskParam('true')).toBe(false)
    expect(isKioskParam(undefined)).toBe(false)
    expect(isKioskParam(1)).toBe(false)
    expect(isKioskParam(['1'])).toBe(false)
  })
})

describe('castContentKey', () => {
  const mon = { pushed_at: 'T', resolved_url: 'https://x/mon.png', show_on: '2026-12-01' }
  it('is null for no content', () => {
    expect(castContentKey(null)).toBeNull()
    expect(castContentKey(undefined)).toBeNull()
  })
  it('is the same for identical content', () => {
    expect(castContentKey({ ...mon })).toBe(castContentKey({ ...mon }))
  })
  it('differs for two days that share an updated_at', () => {
    const tue = { pushed_at: 'T', resolved_url: 'https://x/tue.png', show_on: '2026-12-02' }
    expect(castContentKey(mon)).not.toBe(castContentKey(tue))
    expect(castContentKey(mon)).not.toBe(castContentKey({ ...mon, show_on: '2026-12-02' }))
    expect(castContentKey(mon)).not.toBe(castContentKey({ ...mon, resolved_url: 'https://x/tue.png' }))
  })
})

// TVDATE.1 — a 404 means the TV was deleted or switched off; the screen backs
// off to every 5 minutes so a dead screen does not hammer the feed, and comes
// back to its normal cadence on its own once it is re-activated.
describe('nextCastPollMs', () => {
  it('backs off to 5 minutes after a 404, kiosk or not', () => {
    expect(CAST_GONE_POLL_MS).toBe(300_000)
    expect(nextCastPollMs({ kiosk: false, lastStatus: 404 })).toBe(300_000)
    expect(nextCastPollMs({ kiosk: true, lastStatus: 404 })).toBe(300_000)
  })

  it('keeps the normal interval after a 200', () => {
    expect(nextCastPollMs({ kiosk: false, lastStatus: 200 })).toBe(6000)
    expect(nextCastPollMs({ kiosk: true, lastStatus: 200 })).toBe(60_000)
  })

  it.each([429, 500, 503, null, undefined])('keeps the normal interval after %s (a blip, a limit or a network error)', (lastStatus) => {
    expect(nextCastPollMs({ kiosk: false, lastStatus })).toBe(6000)
    expect(nextCastPollMs({ kiosk: true, lastStatus })).toBe(60_000)
  })
})
