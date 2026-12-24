import { describe, it, expect } from 'vitest'
import {
  salesView, seriesView, placesLine, shortDayLabel, solosWaiting,
  SALES_UNAVAILABLE, SERIES_UNAVAILABLE, SERIES_EMPTY, CAPPED_NOTE, RECENT_DAYS,
} from './event-sales'

const day = (d, bookings, people, tb, tp) => ({ day: d, bookings, people, total_bookings: tb, total_people: tp })
const SERIES = {
  total_bookings: 4, total_people: 9, first_day: '2026-11-02', last_day: '2026-11-04', event_day: '2026-11-04',
  busiest: { day: '2026-11-02', people: 6, bookings: 2 }, clipped: false,
  days: [day('2026-11-02', 2, 6, 2, 6), day('2026-11-03', 0, 0, 2, 6), day('2026-11-04', 2, 3, 4, 9)],
}
const ok = (data) => ({ success: true, data: { people: 9, bookings: 4, capped: false, places: { state: 'none' }, series: SERIES, ...data } })

describe('salesView — the live sales card', () => {
  it('says the web Signups card\'s own words', () => {
    const v = salesView(ok())
    expect(v.state).toBe('ok')
    expect(v.peopleLabel).toBe('People booked')
    expect(v.people).toBe('9')
    expect(v.bookings).toBe('in 4 bookings')
    expect(salesView(ok({ people: 1, bookings: 1 })).bookings).toBe('in 1 booking')
  })

  it('a real zero is an answer', () => {
    const v = salesView(ok({ people: 0, bookings: 0, series: { ...SERIES, days: [], total_people: 0, total_bookings: 0 } }))
    expect(v.state).toBe('ok')
    expect(v.people).toBe('0')
    expect(v.bookings).toBe('in 0 bookings')
    expect(v.series).toMatchObject({ state: 'empty', note: SERIES_EMPTY })
  })

  it('a failed read is unavailable, never zeros', () => {
    const cases = [
      null, undefined, 'nope',
      { success: false, status: 503, error: 'Unavailable' },
      { success: false, transport: true, error: 'Network error: x' },
      { success: true },
      { success: true, data: null },
      { success: true, data: {} },
      { success: true, data: { people: '9', bookings: 4 } },
      { success: true, data: { people: 9 } },
      { success: true, data: { people: -1, bookings: 2 } },
      { success: true, data: { people: NaN, bookings: 2 } },
      // An answer that does not say it worked is not read, whatever it carries.
      { data: { people: 9, bookings: 4 } },
    ]
    for (const res of cases) {
      const v = salesView(res)
      expect(v, JSON.stringify(res)).toEqual({ state: 'unavailable', note: SALES_UNAVAILABLE })
      expect(JSON.stringify(v)).not.toMatch(/\b0\b/)
    }
  })

  it('a manager elsewhere (403) gets no card at all, which is not "unavailable"', () => {
    expect(salesView({ success: false, status: 403, error: 'Forbidden' })).toEqual({ state: 'hidden' })
    // A 403 that never came from the server is still a failed read.
    expect(salesView({ success: false, transport: true, status: 403, error: 'Non-JSON response (403)' }).state).toBe('unavailable')
    expect(salesView({ success: false, status: 404, error: 'Not found' }).state).toBe('unavailable')
  })

  it('the solo count comes from the same answer; unknown is null, never zero', () => {
    expect(solosWaiting(ok({ solos_waiting: 3 }))).toBe(3)
    expect(solosWaiting(ok({ solos_waiting: 0 }))).toBe(0)
    for (const res of [null, undefined, ok(), ok({ solos_waiting: null }), ok({ solos_waiting: '3' }), ok({ solos_waiting: -1 }), ok({ solos_waiting: 1.5 }), { success: false, status: 503, data: { solos_waiting: 2 } }, { data: { solos_waiting: 2 } }]) {
      expect(solosWaiting(res), JSON.stringify(res)).toBeNull()
    }
  })

  it('says when the counts were capped', () => {
    expect(salesView(ok({ capped: true })).capped).toBe(CAPPED_NOTE)
    expect(salesView(ok()).capped).toBeNull()
  })

  it('the counts stand when bookings over time could not be read', () => {
    const v = salesView(ok({ series: null }))
    expect(v.state).toBe('ok')
    expect(v.people).toBe('9')
    expect(v.series).toMatchObject({ state: 'unavailable', note: SERIES_UNAVAILABLE, rows: [] })
  })
})

describe('placesLine — capacity and places left', () => {
  it('names the unit the event is limited by', () => {
    expect(placesLine({ state: 'known', capacity: 20, left: 11, unit: 'people' })).toEqual({ text: '11 of 20 places left', full: false, known: true })
    expect(placesLine({ state: 'known', capacity: 6, left: 4, unit: 'teams' }, { isRace: true }).text).toBe('4 of 6 team places left')
    expect(placesLine({ state: 'known', capacity: 6, left: 4, unit: 'teams' }, { isRace: false }).text).toBe('4 of 6 bookings left')
  })

  it('full is said, not only shown', () => {
    expect(placesLine({ state: 'known', capacity: 20, left: 0, unit: 'people' })).toEqual({ text: '0 of 20 places left', full: true, known: true })
  })

  it('no limit says nothing', () => {
    expect(placesLine({ state: 'none' })).toBeNull()
    expect(placesLine(null)).toBeNull()
    expect(placesLine(undefined)).toBeNull()
  })

  it('places that could not be counted are unavailable, never a number', () => {
    for (const places of [{ state: 'unknown', capacity: 20, unit: 'people' }, { state: 'unknown' }, { state: 'known', capacity: 20 }, { state: 'known', left: 3 }]) {
      const line = placesLine(places)
      expect(line).toEqual({ text: 'Places left unavailable right now.', full: false, known: false })
    }
  })
})

describe('seriesView — bookings over time as rows', () => {
  it('writes the web chart\'s sentence and a row per day', () => {
    const v = seriesView(SERIES)
    expect(v.state).toBe('ok')
    expect(v.summary).toBe('9 people in 4 bookings since 2 Nov. Busiest day: 2 Nov (6 people).')
    expect(v.rows.map((r) => [r.label, r.text, r.pct, r.isEventDay])).toEqual([
      ['2 Nov', '6 people in 2 bookings', 100, false],
      ['3 Nov', 'No bookings', 0, false],
      ['4 Nov', '3 people in 2 bookings', 50, true],
    ])
    expect(v.earlier).toBeNull()
  })

  it('one booking of one person is singular', () => {
    const v = seriesView({ ...SERIES, total_people: 1, total_bookings: 1, busiest: null, days: [day('2026-11-02', 1, 1, 1, 1)] })
    expect(v.summary).toBe('1 person in 1 booking since 2 Nov.')
    expect(v.rows[0].text).toBe('1 person in 1 booking')
  })

  it('lists only the most recent days and says how many are left out', () => {
    const days = []
    for (let i = 1; i <= 20; i += 1) days.push(day(`2026-11-${String(i).padStart(2, '0')}`, 1, 1, i, i))
    const v = seriesView({ ...SERIES, total_people: 20, total_bookings: 20, days })
    expect(v.rows).toHaveLength(RECENT_DAYS)
    expect(v.rows[0].label).toBe('7 Nov')
    expect(v.rows.at(-1).label).toBe('20 Nov')
    expect(v.earlier).toBe('Showing the last 14 days. 6 earlier days on the web.')
    // The sentence still counts everything.
    expect(v.summary).toContain('20 people in 20 bookings')
  })

  it('a series it cannot read is unavailable, never a part of the picture', () => {
    for (const s of [null, undefined, {}, { days: 'x' }, { ...SERIES, total_people: undefined }, { ...SERIES, days: [day('2026-11-02', 2, 6, 2, 6), { day: 'soon', bookings: 1, people: 1 }] }, { ...SERIES, days: [null] }]) {
      expect(seriesView(s), JSON.stringify(s)).toMatchObject({ state: 'unavailable', note: SERIES_UNAVAILABLE, rows: [] })
    }
  })
})

describe('shortDayLabel — a calendar day is printed from its digits', () => {
  it('never moves a day, whatever the clock', () => {
    expect(shortDayLabel('2026-01-01')).toBe('1 Jan')
    expect(shortDayLabel('2026-12-31')).toBe('31 Dec')
    expect(shortDayLabel('2026-03-29T23:30:00Z')).toBe('29 Mar')
  })
  it('is empty for anything that is not a day', () => {
    for (const v of [null, undefined, '', 'tomorrow', '2026-13-01', 20261101]) expect(shortDayLabel(v)).toBe('')
  })
})
