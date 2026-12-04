import { describe, it, expect } from 'vitest'
import { eventStartMs, bookingClosesAtMs, bookingWindow, bookingIsClosed } from './event-booking-window'

const ZONE = 'Europe/Dublin'
const at = (iso) => Date.parse(iso)

describe('eventStartMs', () => {
  it('is the session time on the event day, on the studio clock', () => {
    // 24 Jan is winter time in Dublin: 12:30 wall clock is 12:30 UTC.
    const e = { race_date: '2027-01-24', waves: [{ start_time: '12:30:00' }] }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-01-24T12:30:00Z'))
  })

  it('follows summer time', () => {
    const e = { race_date: '2027-07-11', waves: [{ start_time: '12:30:00' }] }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-07-11T11:30:00Z'))
  })

  it('takes the LAST session when there are several', () => {
    const e = { race_date: '2027-01-24', waves: [{ start_time: '12:30:00' }, { start_time: '09:00' }, { start_time: '11:00:00' }] }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-01-24T12:30:00Z'))
  })

  it('reads the race_waves embed name too', () => {
    const e = { race_date: '2027-01-24', race_waves: [{ start_time: '10:00:00' }] }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-01-24T10:00:00Z'))
  })

  it("falls back to the event's own start time", () => {
    const e = { race_date: '2027-01-24', start_time: '18:35:00', waves: [] }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-01-24T18:35:00Z'))
  })

  it('is the end of the event day when no time is known', () => {
    const e = { race_date: '2027-01-24' }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-01-25T00:00:00Z'))
  })

  it('ignores a session with no readable time', () => {
    const e = { race_date: '2027-01-24', waves: [{ start_time: null }, { start_time: 'soon' }, { start_time: '09:00:00' }] }
    expect(eventStartMs(e, ZONE)).toBe(at('2027-01-24T09:00:00Z'))
  })

  it('is null for an event with no date', () => {
    expect(eventStartMs({ race_date: null, waves: [{ start_time: '09:00' }] }, ZONE)).toBeNull()
    expect(eventStartMs(null, ZONE)).toBeNull()
  })

  it("uses the event's own studio clock when the row carries it", () => {
    const e = { race_date: '2027-01-24', waves: [{ start_time: '12:30:00' }], locations: { timezone: 'America/New_York' } }
    expect(eventStartMs(e)).toBe(at('2027-01-24T17:30:00Z'))
  })
})

describe('bookingClosesAtMs', () => {
  const e = { race_date: '2027-01-24', waves: [{ start_time: '12:30:00' }] }

  it('defaults to the event start', () => {
    expect(bookingClosesAtMs(e, ZONE)).toBe(at('2027-01-24T12:30:00Z'))
  })

  it('a set closing time wins, earlier or later', () => {
    expect(bookingClosesAtMs({ ...e, registration_closes_at: '2027-01-23T20:44:00+00:00' }, ZONE)).toBe(at('2027-01-23T20:44:00Z'))
    expect(bookingClosesAtMs({ ...e, registration_closes_at: '2027-01-24T20:44:00+00:00' }, ZONE)).toBe(at('2027-01-24T20:44:00Z'))
  })

  it('an unreadable closing time falls back to the default', () => {
    expect(bookingClosesAtMs({ ...e, registration_closes_at: 'nope' }, ZONE)).toBe(at('2027-01-24T12:30:00Z'))
  })

  it('never closes an event with no date and no closing time', () => {
    expect(bookingClosesAtMs({ race_date: null }, ZONE)).toBeNull()
  })
})

describe('bookingWindow', () => {
  const e = { race_date: '2027-01-24', waves: [{ start_time: '12:30:00' }] }

  it('is open from creation when no opening time is set', () => {
    const w = bookingWindow(e, { now: at('2026-12-02T10:00:00Z'), zone: ZONE })
    expect(w.state).toBe('open')
    expect(w.opensAtMs).toBeNull()
    expect(w.closesIsDefault).toBe(true)
  })

  it('is not yet open before a set opening time', () => {
    const w = bookingWindow({ ...e, registration_opens_at: '2026-12-08T19:44:00+00:00' }, { now: at('2026-12-02T10:00:00Z'), zone: ZONE })
    expect(w.state).toBe('not_yet_open')
  })

  it('stays open up to the start and closes after it', () => {
    expect(bookingWindow(e, { now: at('2027-01-24T12:30:00Z'), zone: ZONE }).state).toBe('open')
    expect(bookingWindow(e, { now: at('2027-01-24T12:30:01Z'), zone: ZONE }).state).toBe('closed')
  })

  it('a set closing time is not the default', () => {
    const w = bookingWindow({ ...e, registration_closes_at: '2027-01-24T20:44:00+00:00' }, { now: at('2027-01-24T13:00:00Z'), zone: ZONE })
    expect(w.state).toBe('open')
    expect(w.closesIsDefault).toBe(false)
  })

  it('bookingIsClosed answers the closed half only', () => {
    expect(bookingIsClosed(e, { now: at('2027-01-25T00:00:00Z'), zone: ZONE })).toBe(true)
    expect(bookingIsClosed({ ...e, registration_opens_at: '2027-01-01T00:00:00Z' }, { now: at('2026-12-02T00:00:00Z'), zone: ZONE })).toBe(false)
  })
})
