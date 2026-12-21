// HOSTTOOLS.1 — bookings over time: which day a booking lands on (the
// studio's own calendar day), which entries count, and a read that is never
// shown in part.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { buildSalesSeries, loadEventSalesSeries, shortDayLabel, MAX_DAYS } from './event-sales-series'

const DUBLIN = 'Europe/Dublin'
const NEW_YORK = 'America/New_York'
const team = (n) => ({ size: n, team_members: Array.from({ length: n }, (_, i) => ({ id: `m${i}` })) })
const reg = (registered_at, people = 1, status = 'confirmed') => ({ status, registered_at, teams: team(people) })
const dayMap = (series) => Object.fromEntries(series.days.map((d) => [d.day, [d.bookings, d.people, d.total_bookings, d.total_people]]))

describe('buildSalesSeries: which day a booking is on', () => {
  it('a booking late in the evening UTC is the next day in Dublin summer time', () => {
    const s = buildSalesSeries([reg('2026-06-04T22:59:59Z'), reg('2026-06-04T23:00:00Z', 2)], { zone: DUBLIN, eventDate: '2026-06-06', today: '2026-06-10' })
    expect(dayMap(s)).toEqual({ '2026-06-04': [1, 1, 1, 1], '2026-06-05': [1, 2, 2, 3], '2026-06-06': [0, 0, 2, 3] })
  })

  it('the same instants fall on other days at a studio west of UTC', () => {
    const rows = [reg('2026-06-05T03:59:00Z'), reg('2026-06-05T04:00:00Z')]
    const ny = buildSalesSeries(rows, { zone: NEW_YORK, eventDate: '2026-06-05', today: '2026-06-10' })
    expect(dayMap(ny)).toEqual({ '2026-06-04': [1, 1, 1, 1], '2026-06-05': [1, 1, 2, 2] })
    const dublin = buildSalesSeries(rows, { zone: DUBLIN, eventDate: '2026-06-05', today: '2026-06-10' })
    expect(dayMap(dublin)).toEqual({ '2026-06-05': [2, 2, 2, 2] })
  })

  it('the day the clocks go back is one day, 25 hours long', () => {
    // Dublin, Sunday 25 October 2026: 00:30 IST is 23:30 UTC the evening before; 23:30 GMT is 23:30 UTC.
    const s = buildSalesSeries([
      reg('2026-10-24T22:59:00Z'), // Sat 24th, 23:59 IST
      reg('2026-10-24T23:30:00Z'), // Sun 25th, 00:30 IST
      reg('2026-10-25T00:30:00Z'), // Sun 25th, 01:30 IST (the first 01:30)
      reg('2026-10-25T01:30:00Z'), // Sun 25th, 01:30 GMT (the second 01:30)
      reg('2026-10-25T23:30:00Z'), // Sun 25th, 23:30 GMT
      reg('2026-10-26T00:00:00Z'), // Mon 26th, 00:00 GMT
    ], { zone: DUBLIN, eventDate: '2026-10-27', today: '2026-11-01' })
    expect(s.days.map((d) => d.day)).toEqual(['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'])
    expect(s.days.map((d) => d.bookings)).toEqual([1, 4, 1, 0])
    expect(s.total_bookings).toBe(6)
  })

  it('the day the clocks go forward is one day, 23 hours long', () => {
    // Dublin, Sunday 29 March 2026: 23:30 UTC that evening is already Monday 00:30 IST.
    const s = buildSalesSeries([
      reg('2026-03-28T23:59:00Z'), // Sat 28th, 23:59 GMT
      reg('2026-03-29T00:30:00Z'), // Sun 29th, 00:30 GMT
      reg('2026-03-29T22:59:00Z'), // Sun 29th, 23:59 IST
      reg('2026-03-29T23:00:00Z'), // Mon 30th, 00:00 IST
    ], { zone: DUBLIN, eventDate: '2026-03-30', today: '2026-04-05' })
    expect(dayMap(s)).toEqual({ '2026-03-28': [1, 1, 1, 1], '2026-03-29': [2, 2, 3, 3], '2026-03-30': [1, 1, 4, 4] })
  })
})

describe('buildSalesSeries: what counts and how far it runs', () => {
  it('counts entries that stand (confirmed, no-show) and people as heads; never a cancelled, unpaid or placed one', () => {
    const s = buildSalesSeries([
      reg('2026-06-01T10:00:00Z', 4),
      reg('2026-06-01T11:00:00Z', 1, 'no_show'),
      reg('2026-06-01T12:00:00Z', 2, 'cancelled'),
      reg('2026-06-02T12:00:00Z', 3, 'pending_payment'),
      reg('2026-06-02T13:00:00Z', 1, 'placed'),
    ], { zone: DUBLIN, eventDate: '2026-06-01', today: '2026-06-10' })
    expect(s).toMatchObject({ total_bookings: 2, total_people: 5, first_day: '2026-06-01', last_day: '2026-06-01' })
    expect(s.busiest).toEqual({ day: '2026-06-01', people: 5, bookings: 2 })
  })

  it('fills the quiet days between the first booking and the event with zeros', () => {
    const s = buildSalesSeries([reg('2026-06-01T10:00:00Z'), reg('2026-06-04T10:00:00Z', 2)], { zone: DUBLIN, eventDate: '2026-06-05', today: '2026-06-20' })
    expect(s.days.map((d) => [d.day, d.people, d.total_people])).toEqual([
      ['2026-06-01', 1, 1], ['2026-06-02', 0, 1], ['2026-06-03', 0, 1], ['2026-06-04', 2, 3], ['2026-06-05', 0, 3],
    ])
  })

  it('stops at today while the event is still ahead', () => {
    const s = buildSalesSeries([reg('2026-06-01T10:00:00Z')], { zone: DUBLIN, eventDate: '2026-07-01', today: '2026-06-03' })
    expect(s.days.map((d) => d.day)).toEqual(['2026-06-01', '2026-06-02', '2026-06-03'])
    expect(s.event_day).toBe('2026-07-01')
  })

  it('runs past the event day only as far as the last booking', () => {
    const s = buildSalesSeries([reg('2026-06-01T10:00:00Z'), reg('2026-06-07T09:00:00Z')], { zone: DUBLIN, eventDate: '2026-06-05', today: '2026-06-30' })
    expect(s.last_day).toBe('2026-06-07')
    expect(s.days).toHaveLength(7)
  })

  it('an event with no date runs to today', () => {
    const s = buildSalesSeries([reg('2026-06-01T10:00:00Z')], { zone: DUBLIN, eventDate: null, today: '2026-06-02' })
    expect(s.days.map((d) => d.day)).toEqual(['2026-06-01', '2026-06-02'])
  })

  it('no booking that stands is an empty series, not a row of zeros', () => {
    expect(buildSalesSeries([reg('2026-06-01T10:00:00Z', 1, 'cancelled')], { zone: DUBLIN, eventDate: '2026-06-05', today: '2026-06-02' }))
      .toEqual({ total_bookings: 0, total_people: 0, first_day: null, last_day: null, event_day: '2026-06-05', busiest: null, clipped: false, days: [] })
    expect(buildSalesSeries(null, { zone: DUBLIN, today: '2026-06-02' }).days).toEqual([])
  })

  it('a row with an unreadable date is left out rather than guessed', () => {
    const s = buildSalesSeries([reg('not a date'), reg('2026-06-01T10:00:00Z')], { zone: DUBLIN, eventDate: '2026-06-01', today: '2026-06-02' })
    expect(s.total_bookings).toBe(1)
  })

  it('a very long run draws its last days and keeps the whole total', () => {
    const s = buildSalesSeries([reg('2024-01-01T10:00:00Z', 2), reg('2026-06-01T10:00:00Z')], { zone: DUBLIN, eventDate: '2026-06-01', today: '2026-06-02' })
    expect(s.clipped).toBe(true)
    expect(s.days).toHaveLength(MAX_DAYS)
    expect(s.days.at(-1)).toMatchObject({ day: '2026-06-01', total_bookings: 2, total_people: 3 })
    expect(s.total_people).toBe(3)
  })
})

describe('shortDayLabel', () => {
  it('reads the digits of a calendar day', () => {
    expect(shortDayLabel('2026-06-05')).toBe('5 Jun')
    expect(shortDayLabel('2026-12-31T00:00:00Z')).toBe('31 Dec')
    expect(shortDayLabel('')).toBe('')
    expect(shortDayLabel(null)).toBe('')
  })
})

describe('loadEventSalesSeries', () => {
  const E1 = 'e0000000-0000-4000-8000-0000000000e1'
  const E2 = 'e0000000-0000-4000-8000-0000000000e2'
  const LOC = 'a0000000-0000-4000-8000-0000000000a1'
  const T1 = 'aa000000-0000-4000-8000-0000000000a1'
  const NOW = Date.parse('2026-06-10T12:00:00Z')
  const row = (n, over = {}) => ({ id: `bb000000-0000-4000-8000-${String(n).padStart(12, '0')}`, race_event_id: E1, team_id: T1, status: 'confirmed', registered_at: '2026-06-05T03:30:00Z', ...over })
  const seed = (registrations, zone = NEW_YORK) => createFakeDb({
    tables: {
      locations: [{ id: LOC, name: 'Studio', timezone: zone }],
      race_events: [{ id: E1, location_id: LOC, name: 'One', slug: 'one', race_date: '2026-06-06' }, { id: E2, location_id: LOC, name: 'Two', slug: 'two', race_date: '2026-06-06' }],
      teams: [{ id: T1, location_id: LOC, name: 'Team', size: 2 }],
      team_members: [],
      race_registrations: registrations,
    },
  })

  it("buckets by the event's own studio zone and counts only this event's entries", async () => {
    const db = seed([row(1), row(2, { registered_at: '2026-06-05T04:30:00Z' }), row(3, { race_event_id: E2 })])
    const res = await loadEventSalesSeries(db, E1, { nowMs: NOW })
    expect(res.ok).toBe(true)
    expect(dayMap(res.series)).toEqual({ '2026-06-04': [1, 2, 1, 2], '2026-06-05': [1, 2, 2, 4], '2026-06-06': [0, 0, 2, 4] })
    const reads = db.calls.filter((c) => c.table === 'race_registrations')
    expect(reads.every((c) => c.filters.some((f) => f.column === 'race_event_id' && f.value === E1))).toBe(true)
  })

  it('reads past the 1,000-row cap', async () => {
    const db = seed(Array.from({ length: 1001 }, (_, i) => row(i + 1)), DUBLIN)
    const res = await loadEventSalesSeries(db, E1, { nowMs: NOW })
    expect(res.series.total_bookings).toBe(1001)
    expect(db.calls.filter((c) => c.table === 'race_registrations')).toHaveLength(2)
  })

  it('a failed read is not ok: nothing partial', async () => {
    const db = seed([row(1)])
    db.errors.race_registrations = { select: { message: 'boom' } }
    expect(await loadEventSalesSeries(db, E1, { nowMs: NOW })).toMatchObject({ ok: false, reason: 'read_failed' })
    const db2 = seed([row(1)])
    db2.errors.race_events = { select: { message: 'boom' } }
    expect(await loadEventSalesSeries(db2, E1, { nowMs: NOW })).toMatchObject({ ok: false, reason: 'read_failed' })
  })

  it('more rows than it will read is not ok, never the first pages as the whole', async () => {
    // Every page comes back full: the reader gives up at its page limit.
    const full = Array.from({ length: 1000 }, (_, i) => ({ id: `r${i}`, status: 'confirmed', registered_at: '2026-06-05T10:00:00Z', teams: null }))
    const chain = (answer) => { const b = { select: () => b, eq: () => b, order: () => b, range: async () => answer, maybeSingle: async () => answer }; return b }
    const db = { from: (t) => (t === 'race_events' ? chain({ data: { id: E1, race_date: '2026-06-06', locations: { id: LOC, timezone: DUBLIN } }, error: null }) : chain({ data: full, error: null })) }
    expect(await loadEventSalesSeries(db, E1, { nowMs: NOW })).toEqual({ ok: false, reason: 'capped' })
  })

  it('an event that is not there is not ok', async () => {
    expect(await loadEventSalesSeries(seed([]), 'e0000000-0000-4000-8000-0000000000e9', { nowMs: NOW })).toEqual({ ok: false, reason: 'not_found' })
  })
})
