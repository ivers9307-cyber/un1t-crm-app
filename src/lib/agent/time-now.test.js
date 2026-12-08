// MIATIME.1: Mia is told the time of day, and every class or booking row says
// in code whether it is today or tomorrow on the studio's calendar.
//
// She was given the date and the weekday only. "Are you open now?", "is there
// anything on tonight?" and "tomorrow" late in the evening were worked out by
// the model from labels like "Sun 14 Jun, 08:00"; the nightly reviewer's
// largest theme was a muddled date. The day is now counted here, once, from
// the turn's clock.
process.env.TZ = 'America/Los_Angeles' // not a zone under test

import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/glofox', () => ({
  glofoxCredentialsForLocation: vi.fn(async () => ({ branchId: 'b', apiKey: 'k', apiToken: 't' })),
  missingGlofoxCredentialsForLocation: vi.fn(() => []),
  fetchUpcomingEvents: vi.fn(),
}))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

const { classDayWord, classDayMark, formatClassTime, turnNowMs } = await import('./dublin-format')
const glofox = await import('@/lib/glofox')
const { buildCustomerSystemPromptParts, buildCachedSystem } = await import('./prompt')
const { shapeClassListForAgent, shapeMemberBookingsForAgent, shapeUn1tClassesForAgent, executeBookingTool } = await import('./booking-tools')
const { shapeUn1tBookingsForAgent, shapeUn1tTimetableForAgent } = await import('./un1t-tools')
const { formatNextClass } = await import('./account-tools')

const DUBLIN = 'Europe/Dublin'
const NEW_YORK = 'America/New_York'
const at = (iso) => Date.parse(iso)
const sec = (iso) => Math.floor(at(iso) / 1000)

describe('classDayWord: the day a class is on, counted on the studio calendar', () => {
  const NOW = at('2026-06-13T10:00:00+01:00') // Saturday morning in Dublin

  it.each([
    ['later the same day', '2026-06-13T18:00:00+01:00', 'today'],
    ['one minute from now', '2026-06-13T10:01:00+01:00', 'today'],
    ['the last minute of today', '2026-06-13T23:59:00+01:00', 'today'],
    ['the first minute of tomorrow', '2026-06-14T00:00:00+01:00', 'tomorrow'],
    ['tomorrow evening', '2026-06-14T19:30:00+01:00', 'tomorrow'],
    ['the day after tomorrow', '2026-06-15T06:30:00+01:00', null],
    ['next week', '2026-06-20T08:00:00+01:00', null],
    ['yesterday', '2026-06-12T18:00:00+01:00', null],
  ])('%s', (_label, start, want) => {
    expect(classDayWord(at(start), NOW, DUBLIN)).toBe(want)
  })

  it('counts the calendar day, not 24 hours: 23:50 to 00:10 is tomorrow, 00:10 to 23:50 is today', () => {
    expect(classDayWord(at('2026-06-14T00:10:00+01:00'), at('2026-06-13T23:50:00+01:00'), DUBLIN)).toBe('tomorrow')
    expect(classDayWord(at('2026-06-14T23:50:00+01:00'), at('2026-06-14T00:10:00+01:00'), DUBLIN)).toBe('today')
  })

  it('reads the day in the studio zone, not in UTC: 23:30 UTC in June is already the next day in Dublin', () => {
    const now = at('2026-06-13T23:30:00Z') // 00:30 on the 14th in Dublin
    expect(classDayWord(at('2026-06-14T09:00:00+01:00'), now, DUBLIN)).toBe('today')
    expect(classDayWord(at('2026-06-15T09:00:00+01:00'), now, DUBLIN)).toBe('tomorrow')
  })

  it('follows another studio zone', () => {
    const now = at('2026-07-01T23:30:00Z') // 19:30 on the 1st in New York
    expect(classDayWord(at('2026-07-02T01:00:00Z'), now, NEW_YORK)).toBe('today') // 21:00 on the 1st
    expect(classDayWord(at('2026-07-02T13:00:00Z'), now, NEW_YORK)).toBe('tomorrow')
    // The same two instants in Dublin, where it is already the 2nd.
    expect(classDayWord(at('2026-07-02T01:00:00Z'), now, DUBLIN)).toBe('today')
    expect(classDayWord(at('2026-07-02T13:00:00Z'), now, DUBLIN)).toBe('today')
  })

  it('crosses a month, a year and both clock changes', () => {
    expect(classDayWord(at('2026-07-01T07:00:00+01:00'), at('2026-06-30T20:00:00+01:00'), DUBLIN)).toBe('tomorrow')
    expect(classDayWord(at('2027-01-01T10:00:00Z'), at('2026-12-31T20:00:00Z'), DUBLIN)).toBe('tomorrow')
    // 29 March 2026: clocks go forward at 01:00. 25 October 2026: back at 02:00.
    expect(classDayWord(at('2026-03-29T09:00:00+01:00'), at('2026-03-28T22:00:00Z'), DUBLIN)).toBe('tomorrow')
    expect(classDayWord(at('2026-10-25T09:00:00Z'), at('2026-10-24T22:00:00+01:00'), DUBLIN)).toBe('tomorrow')
    expect(classDayWord(at('2026-10-26T09:00:00Z'), at('2026-10-24T22:00:00+01:00'), DUBLIN)).toBe(null)
  })

  it('a start or a clock that is not a number has no day', () => {
    expect(classDayWord(NaN, NOW, DUBLIN)).toBe(null)
    expect(classDayWord(at('2026-06-13T18:00:00+01:00'), undefined, DUBLIN)).toBe(null)
    expect(classDayWord(null, NOW, DUBLIN)).toBe(null)
  })

  it('classDayMark is the field to spread into a row: present for today and tomorrow, absent after', () => {
    expect(classDayMark(at('2026-06-13T18:00:00+01:00'), NOW, DUBLIN)).toEqual({ day: 'today' })
    expect(classDayMark(at('2026-06-14T18:00:00+01:00'), NOW, DUBLIN)).toEqual({ day: 'tomorrow' })
    expect(classDayMark(at('2026-06-15T18:00:00+01:00'), NOW, DUBLIN)).toEqual({})
    expect(classDayMark(at('2026-06-15T18:00:00+01:00'), undefined, DUBLIN)).toEqual({})
  })
})

describe('the prompt: Time now and Tomorrow in Context', () => {
  const base = { businessName: 'Test Gym', locationName: 'Test Studio' }
  const volatileOf = (opts) => buildCustomerSystemPromptParts(opts).volatile
  const stableOf = (opts) => buildCustomerSystemPromptParts(opts).stable

  it('with the turn clock and the zone, Context names the time and tomorrow', () => {
    const v = volatileOf({ ...base, today: '2026-06-13', nowMs: at('2026-06-13T21:40:00+01:00'), zone: DUBLIN })
    expect(v).toContain("- Today's date: 2026-06-13 (Saturday 13 June 2026)")
    expect(v).toContain('- Time now: 21:40')
    expect(v).toContain("- Tomorrow's date: 2026-06-14 (Sunday 14 June 2026)")
  })

  it('the three lines sit together, in order, inside Context', () => {
    const v = volatileOf({ ...base, today: '2026-06-13', nowMs: at('2026-06-13T21:40:00+01:00'), zone: DUBLIN })
    const ctx = v.slice(v.indexOf('## Context'))
    const today = ctx.indexOf("- Today's date:")
    const time = ctx.indexOf('- Time now:')
    const tomorrow = ctx.indexOf("- Tomorrow's date:")
    expect(today).toBeGreaterThan(-1)
    expect(time).toBeGreaterThan(today)
    expect(tomorrow).toBeGreaterThan(time)
  })

  it('the day is read from the clock when no today is passed', () => {
    const v = volatileOf({ ...base, nowMs: at('2026-06-13T23:30:00Z'), zone: DUBLIN }) // 00:30 on the 14th
    expect(v).toContain("- Today's date: 2026-06-14 (Sunday 14 June 2026)")
    expect(v).toContain('- Time now: 00:30')
    expect(v).toContain("- Tomorrow's date: 2026-06-15 (Monday 15 June 2026)")
  })

  it('midnight is 00:00, never 24:00', () => {
    const v = volatileOf({ ...base, nowMs: at('2026-06-14T00:00:00+01:00'), zone: DUBLIN })
    expect(v).toContain('- Time now: 00:00')
    expect(v).not.toContain('24:0')
  })

  it('another zone reads its own clock and its own tomorrow', () => {
    const v = volatileOf({ ...base, nowMs: at('2026-07-01T23:30:00Z'), zone: NEW_YORK })
    expect(v).toContain("- Today's date: 2026-07-01 (Wednesday 1 July 2026)")
    expect(v).toContain('- Time now: 19:30')
    expect(v).toContain("- Tomorrow's date: 2026-07-02 (Thursday 2 July 2026)")
  })

  it('tomorrow crosses a month and a year', () => {
    expect(volatileOf({ ...base, nowMs: at('2026-06-30T12:00:00+01:00'), zone: DUBLIN })).toContain("- Tomorrow's date: 2026-07-01 (Wednesday 1 July 2026)")
    expect(volatileOf({ ...base, nowMs: at('2026-12-31T12:00:00Z'), zone: DUBLIN })).toContain("- Tomorrow's date: 2027-01-01 (Friday 1 January 2027)")
  })

  it('one line says how to use them, and what a day mark on a row means', () => {
    const v = volatileOf({ ...base, nowMs: at('2026-06-13T21:40:00+01:00'), zone: DUBLIN })
    const rule = v.split('\n').find((l) => l.includes('day mark'))
    expect(rule).toBeTruthy()
    expect(rule).toMatch(/"today"/)
    expect(rule).toMatch(/"tomorrow"/)
    expect(rule).toMatch(/Time now/)
  })

  it('without the clock the prompt is what it was: no time, no tomorrow, no rule', () => {
    const v = volatileOf({ ...base, today: '2026-06-13' })
    expect(v).toContain("- Today's date: 2026-06-13 (Saturday 13 June 2026)")
    expect(v).not.toContain('Time now')
    expect(v).not.toContain("Tomorrow's date")
    expect(v).not.toContain('day mark')
    // A clock with no zone, or a zone with no clock, is not a clock.
    expect(volatileOf({ ...base, today: '2026-06-13', nowMs: at('2026-06-13T21:40:00+01:00') })).toBe(v)
    expect(volatileOf({ ...base, today: '2026-06-13', zone: DUBLIN })).toBe(v)
    expect(volatileOf({ ...base, today: '2026-06-13', nowMs: NaN, zone: DUBLIN })).toBe(v)
  })

  it('the cached part of the prompt does not move with the clock', () => {
    const a = stableOf({ ...base, today: '2026-06-13' })
    const b = stableOf({ ...base, nowMs: at('2026-06-13T21:40:00+01:00'), zone: DUBLIN })
    const c = stableOf({ ...base, nowMs: at('2026-06-14T06:05:00+01:00'), zone: DUBLIN })
    expect(b).toBe(a)
    expect(c).toBe(a)
    const blocks = buildCachedSystem({ ...base, nowMs: at('2026-06-13T21:40:00+01:00'), zone: DUBLIN })
    const cached = blocks.filter((x) => x.cache_control)
    expect(cached.length).toBeGreaterThan(0)
    for (const block of cached) expect(block.text).not.toContain('Time now')
    expect(blocks.map((x) => x.text).join('\n')).toContain('- Time now: 21:40')
  })

  it('the new lines hold no long dash', () => {
    const v = volatileOf({ ...base, nowMs: at('2026-06-13T21:40:00+01:00'), zone: DUBLIN })
    const ctx = v.slice(v.indexOf('## Context')).split('\n\n')[0]
    expect(ctx).not.toMatch(/[–—]/)
  })
})

describe('every class and booking row carries its day', () => {
  const NOW = at('2026-06-13T10:00:00+01:00')
  const TODAY_18 = '2026-06-13T18:00:00+01:00'
  const TOMORROW_7 = '2026-06-14T07:00:00+01:00'
  const MONDAY_7 = '2026-06-15T07:00:00+01:00'

  it('the Glofox timetable (shapeClassListForAgent)', () => {
    const rows = shapeClassListForAgent([
      { _id: 'a', name: 'LIFT45', time_start: sec(TODAY_18), size: 10, booked: 1 },
      { _id: 'b', name: 'SWEAT45', time_start: sec(TOMORROW_7), size: 10, booked: 1 },
      { _id: 'c', name: 'ARENA', time_start: sec(MONDAY_7), size: 10, booked: 1 },
    ], NOW, 10, DUBLIN)
    expect(rows.map((r) => [r.name, r.day])).toEqual([['LIFT45', 'today'], ['SWEAT45', 'tomorrow'], ['ARENA', undefined]])
    expect('day' in rows[2]).toBe(false)
    expect(rows[0].time).toBe('Sat 13 Jun, 18:00')
  })

  it('a Glofox member bookings list (shapeMemberBookingsForAgent)', () => {
    const rows = shapeMemberBookingsForAgent([
      { _id: 'b1', event_name: 'LIFT45', status: 'BOOKED', time_start: sec(TODAY_18) },
      { _id: 'b2', event_name: 'SWEAT45', status: 'BOOKED', time_start: sec(TOMORROW_7) },
      { _id: 'b3', event_name: 'ARENA', status: 'BOOKED', time_start: sec(MONDAY_7) },
    ], NOW, 10, DUBLIN)
    expect(rows).toEqual([
      { booking_id: 'b1', class_name: 'LIFT45', time: 'Sat 13 Jun, 18:00', day: 'today' },
      { booking_id: 'b2', class_name: 'SWEAT45', time: 'Sun 14 Jun, 07:00', day: 'tomorrow' },
      { booking_id: 'b3', class_name: 'ARENA', time: 'Mon 15 Jun, 07:00' },
    ])
  })

  it('the next class (formatNextClass)', () => {
    const next = (iso) => formatNextClass([{ event_name: 'LIFT45', status: 'BOOKED', time_start: sec(iso) }], new Date(NOW), DUBLIN)
    expect(next(TODAY_18)).toEqual({ found: true, class_name: 'LIFT45', class_time: 'Sat 13 Jun, 18:00', day: 'today' })
    expect(next(TOMORROW_7)).toEqual({ found: true, class_name: 'LIFT45', class_time: 'Sun 14 Jun, 07:00', day: 'tomorrow' })
    expect(next(MONDAY_7)).toEqual({ found: true, class_name: 'LIFT45', class_time: 'Mon 15 Jun, 07:00' })
  })

  it('the un1t.online timetable with no ids (shapeUn1tClassesForAgent)', () => {
    const rows = shapeUn1tClassesForAgent([
      { title: 'STRENGTH', starts_at: TODAY_18 },
      { title: 'ENGINE', starts_at: TOMORROW_7 },
      { title: 'STRENGTH', starts_at: MONDAY_7 },
    ], DUBLIN, NOW)
    expect(rows).toEqual([
      { name: 'STRENGTH', starts_at: 'Sat 13 Jun, 18:00', day: 'today' },
      { name: 'ENGINE', starts_at: 'Sun 14 Jun, 07:00', day: 'tomorrow' },
      { name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00' },
    ])
  })

  it('the un1t.online timetable with ids (shapeUn1tTimetableForAgent)', () => {
    const rows = shapeUn1tTimetableForAgent([
      { un1t_id: 'e1', title: 'STRENGTH', starts_at: TODAY_18, capacity: 12, bookings_count: 1 },
      { un1t_id: 'e2', title: 'ENGINE', starts_at: TOMORROW_7, capacity: 12, bookings_count: 12 },
      { un1t_id: 'e3', title: 'STRENGTH', starts_at: MONDAY_7, capacity: 12, bookings_count: 1 },
    ], DUBLIN, NOW)
    expect(rows).toEqual([
      { event_id: 'un1t:e1', name: 'STRENGTH', starts_at: 'Sat 13 Jun, 18:00', full: false, day: 'today' },
      { event_id: 'un1t:e2', name: 'ENGINE', starts_at: 'Sun 14 Jun, 07:00', full: true, day: 'tomorrow' },
      { event_id: 'un1t:e3', name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00', full: false },
    ])
  })

  it('a un1t.online member bookings list (shapeUn1tBookingsForAgent)', () => {
    const events = {
      e1: { title: 'STRENGTH', starts_at: TODAY_18 },
      e2: { title: 'ENGINE', starts_at: TOMORROW_7 },
      e3: { title: 'STRENGTH', starts_at: MONDAY_7 },
    }
    const rows = shapeUn1tBookingsForAgent([
      { un1t_id: 'b1', event_id: 'e1', status: 'booked' },
      { un1t_id: 'b2', event_id: 'e2', status: 'booked' },
      { un1t_id: 'b3', event_id: 'e3', status: 'booked' },
    ], events, NOW, DUBLIN)
    expect(rows).toEqual([
      { booking_id: 'un1t:b1', class_name: 'STRENGTH', starts_at: 'Sat 13 Jun, 18:00', day: 'today' },
      { booking_id: 'un1t:b2', class_name: 'ENGINE', starts_at: 'Sun 14 Jun, 07:00', day: 'tomorrow' },
      { booking_id: 'un1t:b3', class_name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00' },
    ])
  })

  it('the mark is counted in the studio zone, as the label beside it is', () => {
    // 23:30 UTC on 1 July is 19:30 in New York: a 21:00 class there is tonight.
    const now = at('2026-07-01T23:30:00Z')
    const start = '2026-07-02T01:00:00Z'
    const [row] = shapeClassListForAgent([{ _id: 'a', name: 'LIFT45', time_start: sec(start), size: 10, booked: 1 }], now, 10, NEW_YORK)
    expect(row.time).toBe(formatClassTime(sec(start), NEW_YORK))
    expect(row.time).toBe('Wed 1 Jul, 21:00')
    expect(row.day).toBe('today')
  })

  it('a timetable shaped with no clock carries no mark, never a guess from the machine clock', () => {
    const soon = new Date(Date.now() + 3600_000).toISOString()
    expect(shapeUn1tClassesForAgent([{ title: 'STRENGTH', starts_at: soon }], DUBLIN)[0]).not.toHaveProperty('day')
    expect(shapeUn1tTimetableForAgent([{ un1t_id: 'e1', title: 'STRENGTH', starts_at: soon, capacity: 1, bookings_count: 0 }], DUBLIN)[0]).not.toHaveProperty('day')
  })

  it('no list holds a class that has started, so no row needs a "started" mark', () => {
    const past = '2026-06-13T09:00:00+01:00'
    expect(shapeClassListForAgent([{ _id: 'a', name: 'LIFT45', time_start: sec(past), size: 10, booked: 1 }], NOW, 10, DUBLIN)).toEqual([])
    expect(shapeMemberBookingsForAgent([{ _id: 'b1', event_name: 'LIFT45', status: 'BOOKED', time_start: sec(past) }], NOW, 10, DUBLIN)).toEqual([])
    expect(shapeUn1tBookingsForAgent([{ un1t_id: 'b1', event_id: 'e1', status: 'booked' }], { e1: { title: 'X', starts_at: past } }, NOW, DUBLIN)).toEqual([])
    expect(formatNextClass([{ event_name: 'LIFT45', status: 'BOOKED', time_start: sec(past) }], new Date(NOW), DUBLIN)).toEqual({ found: false })
  })
})

describe('the tools read one clock: the turn\'s', () => {
  it('turnNowMs is the turn clock on the context, else the machine clock', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('2026-06-13T10:00:00+01:00'))
    try {
      expect(turnNowMs({ nowMs: 1234 })).toBe(1234)
      expect(turnNowMs({})).toBe(at('2026-06-13T10:00:00+01:00'))
      expect(turnNowMs(undefined)).toBe(at('2026-06-13T10:00:00+01:00'))
      expect(turnNowMs({ nowMs: NaN })).toBe(at('2026-06-13T10:00:00+01:00'))
      expect(turnNowMs({ nowMs: '1234' })).toBe(at('2026-06-13T10:00:00+01:00'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('the Glofox timetable: the window, the "not started" cut and each day come from ctx.nowMs', async () => {
    // The turn began at 23:59:30 on Saturday; the tool runs a minute later, on
    // Sunday by the machine clock. The prompt said Saturday, so the rows do too.
    const TURN = at('2026-06-13T23:59:30+01:00')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('2026-06-14T00:00:30+01:00'))
    try {
      glofox.fetchUpcomingEvents.mockResolvedValue({ ok: true, events: [
        { _id: 'a', name: 'LIFT45', time_start: sec('2026-06-14T08:00:00+01:00'), size: 10, booked: 1 },
        { _id: 'b', name: 'ARENA', time_start: sec('2026-06-15T06:30:00+01:00'), size: 10, booked: 1 },
      ] })
      const out = await executeBookingTool('list_upcoming_classes', { days: 3 }, { db: {}, verifiedContactId: 'c-1', locationId: 'loc-1', zone: DUBLIN, nowMs: TURN })
      expect(out.classes.map((c) => [c.name, c.day])).toEqual([['LIFT45', 'tomorrow'], ['ARENA', undefined]])
      const window = glofox.fetchUpcomingEvents.mock.calls[0][1]
      expect(window.start).toBe(Math.floor(TURN / 1000))
      expect(window.end).toBe(Math.floor(TURN / 1000) + 3 * 86400)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a caller with no turn (no ctx.nowMs) counts from the machine clock', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(at('2026-06-14T00:00:30+01:00'))
    try {
      glofox.fetchUpcomingEvents.mockResolvedValue({ ok: true, events: [
        { _id: 'a', name: 'LIFT45', time_start: sec('2026-06-14T08:00:00+01:00'), size: 10, booked: 1 },
      ] })
      const out = await executeBookingTool('list_upcoming_classes', {}, { db: {}, verifiedContactId: 'c-1', locationId: 'loc-1', zone: DUBLIN })
      expect(out.classes[0].day).toBe('today')
    } finally {
      vi.useRealTimers()
    }
  })
})
