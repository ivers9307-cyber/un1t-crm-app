import { describe, it, expect } from 'vitest'
import { DEFAULT_TZ } from '@/lib/location-time'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import {
  attendanceFacts,
  crossCheck,
  loadBookings,
  loadBookingsBetween,
  ATTENDANCE_COUNTS,
  BOOKING_HISTORY_START,
  GLOFOX_NOSHOW_CLEAN_FROM,
} from './attendance-facts.js'

const opts = { day: '2026-12-11', zone: DEFAULT_TZ, platform: 'glofox' }
const at = (iso, o = {}) => ({ starts_at: iso, status: 'BOOKED', attended: true, ...o })

describe('constants', () => {
  it('are frozen with the agreed values', () => {
    expect(BOOKING_HISTORY_START).toEqual({ glofox: '2026-06-16', un1t_online: '2026-09-28' })
    expect(Object.isFrozen(BOOKING_HISTORY_START)).toBe(true)
    expect(GLOFOX_NOSHOW_CLEAN_FROM).toBe('2026-09-01')
    expect(ATTENDANCE_COUNTS).toEqual(['attended_7d', 'attended_30d', 'attended_prev_30d', 'attended_90d'])
    expect(Object.isFrozen(ATTENDANCE_COUNTS)).toBe(true)
  })
})

describe('attendanceFacts', () => {
  it('counts each window up to, not including, the day', () => {
    const f = attendanceFacts([at('2026-12-10T19:00:00Z'), at('2026-12-11T07:00:00Z'), at('2026-11-20T19:00:00Z'), at('2026-10-20T19:00:00Z')], opts)
    expect(f).toMatchObject({ attended_7d: 1, attended_30d: 2, attended_prev_30d: 1, attended_90d: 3, last_attended_on: '2026-12-10', unknown: [] })
  })

  it("a class just after the studio's midnight belongs to the new studio day", () => {
    const late = [at('2026-06-30T23:30:00Z')] // 00:30 on 1 July in the studio's zone; still 30 June in UTC
    expect(attendanceFacts(late, { ...opts, day: '2026-07-01' }).attended_7d).toBe(0)
    expect(attendanceFacts(late, { ...opts, day: '2026-07-02' })).toMatchObject({ attended_7d: 1, last_attended_on: '2026-07-01' })
  })

  it('window edges fall on studio midnights across the clocks-change day', () => {
    // Clocks went back on 25 Oct 2026 (25 hours long). day = 1 Nov: 7d starts 25 Oct 00:00 local = 24 Oct 23:00Z.
    const o = { ...opts, day: '2026-11-01' }
    const f = attendanceFacts([at('2026-10-24T23:00:00Z'), at('2026-10-24T22:59:00Z')], o)
    expect(f.attended_7d).toBe(1)
    expect(f.attended_30d).toBe(2)
  })

  it('counts an attended class whatever its status', () => {
    const f = attendanceFacts([at('2026-12-05T19:00:00Z', { status: 'ATTENDED' }), at('2026-12-06T19:00:00Z', { status: 'CANCELLED' })], { ...opts, platform: 'un1t_online' })
    expect(f.attended_7d).toBe(2)
  })

  it('does not count a booked class that was not attended', () => {
    expect(attendanceFacts([at('2026-12-05T19:00:00Z', { attended: false })], opts).attended_7d).toBe(0)
  })

  it('last attended is the latest attended class before the day, ignoring unattended and future rows', () => {
    const f = attendanceFacts([
      at('2026-12-01T19:00:00Z'),
      at('2026-12-08T19:00:00Z'),
      at('2026-12-09T19:00:00Z', { attended: false }),
      at('2026-12-12T19:00:00Z'),
    ], opts)
    expect(f.last_attended_on).toBe('2026-12-08')
  })

  it('a Glofox no-show is a past booked class not attended; a cancelled one is not', () => {
    const f = attendanceFacts([at('2026-12-01T19:00:00Z', { attended: false }), at('2026-12-02T19:00:00Z', { attended: false, status: 'CANCELLED' })], opts)
    expect(f.noshow_30d).toBe(1)
  })

  it('a WAITING or CANCELED (one L) row is never a no-show', () => {
    const rows = [
      at('2026-12-01T19:00:00Z', { attended: false, status: 'WAITING' }),
      at('2026-12-02T19:00:00Z', { attended: false, status: 'CANCELED' }),
    ]
    expect(attendanceFacts(rows, opts).noshow_30d).toBe(0)
    expect(attendanceFacts(rows, { ...opts, platform: 'un1t_online' }).noshow_30d).toBe(0)
  })

  it('a no-show outside the 30 day window, or on the day, is not counted', () => {
    const rows = [
      at('2026-11-10T19:00:00Z', { attended: false }),
      at('2026-12-11T19:00:00Z', { attended: false }),
    ]
    expect(attendanceFacts(rows, opts).noshow_30d).toBe(0)
  })

  it('at un1t.online only NO_SHOW counts, and a past BOOKED row is undecided', () => {
    const rows = [at('2026-12-01T19:00:00Z', { attended: false, status: 'NO_SHOW' }), at('2026-12-02T19:00:00Z', { attended: false })]
    expect(attendanceFacts(rows, { ...opts, platform: 'un1t_online' }).noshow_30d).toBe(1)
  })

  it('a Glofox no-show window that starts before 1 Sep 2026 is unknown, not zero', () => {
    const f = attendanceFacts([], { ...opts, day: '2026-09-20' })
    expect(f.noshow_30d).toBeNull()
    expect(f.unknown).toContain('noshow_30d')
  })

  it('a Glofox no-show window starting exactly on 1 Sep is known', () => {
    const f = attendanceFacts([], { ...opts, day: '2026-10-01' })
    expect(f.noshow_30d).toBe(0)
    expect(f.unknown).not.toContain('noshow_30d')
  })

  it('a window that reaches before the booking history is unknown', () => {
    const f = attendanceFacts([], { ...opts, day: '2026-08-01' })
    expect(f.attended_30d).toBe(0)
    expect(f.attended_prev_30d).toBeNull()
    expect(f.unknown).toEqual(expect.arrayContaining(['attended_prev_30d', 'attended_90d']))
  })

  it('a un1t.online window that starts before 2026-09-28 is unknown, and its no-show count follows the history rule only', () => {
    const o = { ...opts, platform: 'un1t_online' }
    const early = attendanceFacts([], { ...o, day: '2026-10-10' }) // 30d starts 10 Sep, 7d starts 3 Oct
    expect(early).toMatchObject({ attended_7d: 0, attended_30d: null, attended_prev_30d: null, attended_90d: null, noshow_30d: null })
    expect(early.unknown).toEqual(['attended_30d', 'attended_prev_30d', 'attended_90d', 'noshow_30d'])
    const ok = attendanceFacts([], { ...o, day: '2026-10-28' }) // 30d starts exactly 28 Sep
    expect(ok.attended_30d).toBe(0)
    expect(ok.noshow_30d).toBe(0)
  })

  it('names each unknown once, in a stable order', () => {
    const f = attendanceFacts([], { ...opts, day: '2026-07-01', upcomingKnown: false })
    expect(f.unknown).toEqual(['attended_7d', 'attended_30d', 'attended_prev_30d', 'attended_90d', 'noshow_30d', 'next_booking_on'].filter((n) => f[n] === null))
    expect(new Set(f.unknown).size).toBe(f.unknown.length)
    expect(f.unknown).toContain('next_booking_on')
  })

  it('the next booking is the earliest booked class on or after the day; none is null and not unknown', () => {
    expect(attendanceFacts([at('2026-12-13T09:00:00Z', { attended: false })], opts).next_booking_on).toBe('2026-12-13')
    expect(attendanceFacts([], opts)).toMatchObject({ next_booking_on: null, last_attended_on: null, unknown: [] })
  })

  it('the next booking picks the earliest, includes the day itself, and skips cancelled and waiting rows', () => {
    const f = attendanceFacts([
      at('2026-12-20T09:00:00Z', { attended: false }),
      at('2026-12-11T09:00:00Z', { attended: false, status: 'CANCELLED' }),
      at('2026-12-12T09:00:00Z', { attended: false, status: 'WAITING' }),
      at('2026-12-15T09:00:00Z', { attended: false }),
      at('2026-12-11T10:00:00Z', { attended: false }),
    ], opts)
    expect(f.next_booking_on).toBe('2026-12-11')
  })

  it('upcomingKnown false names next_booking_on as unknown (a rebuilt past day)', () => {
    const f = attendanceFacts([at('2026-12-13T09:00:00Z', { attended: false })], { ...opts, upcomingKnown: false })
    expect(f.next_booking_on).toBeNull()
    expect(f.unknown).toEqual(['next_booking_on'])
  })

  it('an empty booking list gives zeros and no unknowns inside the history', () => {
    expect(attendanceFacts([], opts)).toEqual({
      last_attended_on: null, attended_7d: 0, attended_30d: 0, attended_prev_30d: 0, attended_90d: 0,
      noshow_30d: 0, next_booking_on: null, unknown: [],
    })
  })
})

describe('crossCheck', () => {
  const dayStartMs = Date.parse('2026-12-11T00:00:00Z')
  const base = { attended_7d: 1, attended_30d: 5, attended_prev_30d: 4, attended_90d: 12, noshow_30d: 2, last_attended_on: '2026-12-10', next_booking_on: null, unknown: [] }

  it('nulls the counts when a fresh counter is off by two', () => {
    const off = crossCheck(base, { ownAttended30d: 5, platformAttended30d: 8, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs })
    expect(off.attended_30d).toBeNull()
    expect(off.unknown).toEqual(expect.arrayContaining(ATTENDANCE_COUNTS))
    expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: 6, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs }).attended_30d).toBe(5)
    expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: 9, platformCounterAt: '2026-12-01T04:00:00Z', dayStartMs }).attended_30d).toBe(5)
    expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: null, platformCounterAt: null, dayStartMs }).attended_30d).toBe(5)
  })

  it('leaves every other field as it was', () => {
    const off = crossCheck(base, { ownAttended30d: 5, platformAttended30d: 8, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs })
    expect(off).toMatchObject({ noshow_30d: 2, last_attended_on: '2026-12-10', next_booking_on: null })
    for (const n of ATTENDANCE_COUNTS) expect(off[n]).toBeNull()
  })

  it('does not duplicate names already unknown', () => {
    const off = crossCheck({ ...base, attended_90d: null, unknown: ['attended_90d', 'noshow_30d'] }, { ownAttended30d: 5, platformAttended30d: 9, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs })
    expect(off.unknown.filter((n) => n === 'attended_90d')).toHaveLength(1)
    expect(off.unknown).toContain('noshow_30d')
    expect(new Set(off.unknown).size).toBe(off.unknown.length)
    expect(off.unknown).toHaveLength(5)
  })

  it('trips at exactly two apart, either way, and not at one', () => {
    const args = { platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs }
    expect(crossCheck(base, { ...args, ownAttended30d: 5, platformAttended30d: 7 }).attended_30d).toBeNull()
    expect(crossCheck(base, { ...args, ownAttended30d: 5, platformAttended30d: 3 }).attended_30d).toBeNull()
    expect(crossCheck(base, { ...args, ownAttended30d: 5, platformAttended30d: 4 }).attended_30d).toBe(5)
  })

  it('compares a counter exactly 48 hours old, not one older', () => {
    const own = { ownAttended30d: 5, platformAttended30d: 9, dayStartMs }
    expect(crossCheck(base, { ...own, platformCounterAt: new Date(dayStartMs - 48 * 3600e3).toISOString() }).attended_30d).toBeNull()
    expect(crossCheck(base, { ...own, platformCounterAt: new Date(dayStartMs - 48 * 3600e3 - 1000).toISOString() }).attended_30d).toBe(5)
  })

  it('compares a counter stamped after the day began (the run is at 04:37, counters refresh after midnight)', () => {
    const hrs = (h) => new Date(dayStartMs + h * 3600e3).toISOString()
    const off = crossCheck(base, { ownAttended30d: 5, platformAttended30d: 8, platformCounterAt: hrs(4), dayStartMs })
    for (const n of ATTENDANCE_COUNTS) expect(off[n]).toBeNull()
    expect(off.unknown).toEqual(expect.arrayContaining(ATTENDANCE_COUNTS))
    expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: 6, platformCounterAt: hrs(8), dayStartMs })).toEqual(base)
    expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: 9, platformCounterAt: hrs(49), dayStartMs }).attended_30d).toBe(5)
  })

  it('treats 48 hours before as fresh and 48 hours and a millisecond before as stale', () => {
    const own = { ownAttended30d: 5, platformAttended30d: 9, dayStartMs }
    expect(crossCheck(base, { ...own, platformCounterAt: new Date(dayStartMs - 48 * 3600e3).toISOString() }).attended_30d).toBeNull()
    expect(crossCheck(base, { ...own, platformCounterAt: new Date(dayStartMs - 48 * 3600e3 - 1).toISOString() }).attended_30d).toBe(5)
  })

  it('does not compare when our own count is not a number', () => {
    expect(crossCheck(base, { ownAttended30d: null, platformAttended30d: 9, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs }).attended_30d).toBe(5)
  })

  it('does not mutate its argument', () => {
    const input = { ...base, unknown: [] }
    const snapshot = JSON.parse(JSON.stringify(input))
    crossCheck(input, { ownAttended30d: 5, platformAttended30d: 9, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs })
    expect(input).toEqual(snapshot)
  })
})

describe('loadBookings', () => {
  const day = '2026-12-11'
  const row = (n, o = {}) => ({ id: `b${String(n).padStart(5, '0')}`, location_id: 'loc-a', contact_id: 'c1', starts_at: '2026-12-01T19:00:00Z', status: 'BOOKED', attended: true, ...o })
  const run = (db, ids = ['c1', 'c2']) => loadBookings(db, 'loc-a', ids, { day, zone: DEFAULT_TZ })

  it('groups one person\'s rows by contact and returns only the four columns', async () => {
    const db = createFakeDb({ tables: { class_bookings: [row(1), row(2, { contact_id: 'c2' }), row(3)] } })
    const map = await run(db)
    expect(map).toBeInstanceOf(Map)
    expect(map.get('c1')).toHaveLength(2)
    expect(map.get('c2')).toHaveLength(1)
    expect(Object.keys(map.get('c1')[0]).sort()).toEqual(['attended', 'starts_at', 'status'])
    expect(map.get('c1')[0]).toMatchObject({ starts_at: '2026-12-01T19:00:00Z', status: 'BOOKED', attended: true })
  })

  it('does not return rows of another studio', async () => {
    const db = createFakeDb({ tables: { class_bookings: [row(1), row(2, { location_id: 'loc-b' })] } })
    expect((await run(db)).get('c1')).toHaveLength(1)
  })

  it('does not return rows outside the time range', async () => {
    const db = createFakeDb({ tables: { class_bookings: [
      row(1),
      row(2, { starts_at: '2025-12-10T23:59:00Z' }), // before the start of the studio day 365 days back (11 Dec 2025)
      row(3, { starts_at: '2025-12-11T00:00:00Z' }), // exactly on it: kept
      row(4, { starts_at: '2027-02-08T23:59:00Z' }), // last minute before 60 days on (9 Feb 2027): kept
      row(5, { starts_at: '2027-02-09T00:00:00Z' }), // on the end: not kept
    ] } })
    const rows = (await run(db)).get('c1')
    expect(rows.map((r) => r.starts_at).sort()).toEqual(['2025-12-11T00:00:00Z', '2026-12-01T19:00:00Z', '2027-02-08T23:59:00Z'])
  })

  it('returns every row when more than 1,000 match', async () => {
    const rows = Array.from({ length: 2300 }, (_, i) => row(i, { contact_id: i % 2 ? 'c1' : 'c2' }))
    const db = createFakeDb({ tables: { class_bookings: rows } })
    const map = await run(db)
    expect(map.get('c1').length + map.get('c2').length).toBe(2300)
  })

  it('throws when the read fails, never returning a partial map', async () => {
    const db = createFakeDb({ tables: { class_bookings: [row(1)] }, errors: { class_bookings: { select: { message: 'boom' } } } })
    await expect(run(db)).rejects.toThrow('boom')
  })

  it('answers an empty Map for no contacts, whatever the day, before working out a window', async () => {
    const db = createFakeDb({ tables: { class_bookings: [] } })
    const map = await loadBookings(db, 'loc-a', [], { day: 'not-a-day', zone: DEFAULT_TZ })
    expect(map).toEqual(new Map())
    expect(db.calls).toEqual([])
  })

  it('answers an empty Map without a query for no contacts', async () => {
    const db = createFakeDb({ tables: { class_bookings: [row(1)] }, errors: { class_bookings: { select: { message: 'boom' } } } })
    const map = await run(db, [])
    expect(map.size).toBe(0)
  })

  it('has no entry for a contact with no rows', async () => {
    const db = createFakeDb({ tables: { class_bookings: [row(1)] } })
    expect((await run(db)).has('c2')).toBe(false)
  })

  it('throws when a chunk\'s read reaches its row cap, and resolves with every row one under it', async () => {
    const limits = { contactChunk: 50, rowCap: 5 }
    const over = createFakeDb({ tables: { class_bookings: Array.from({ length: 7 }, (_, i) => row(i)) } })
    await expect(loadBookings(over, 'loc-a', ['c1', 'c2'], { day, zone: DEFAULT_TZ }, limits)).rejects.toThrow('class_bookings read hit its row cap')
    const under = createFakeDb({ tables: { class_bookings: Array.from({ length: 4 }, (_, i) => row(i)) } })
    const map = await loadBookings(under, 'loc-a', ['c1', 'c2'], { day, zone: DEFAULT_TZ }, limits)
    expect(map.get('c1')).toHaveLength(4)
  })

  it('reads the contacts in chunks', async () => {
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5']
    const db = createFakeDb({ tables: { class_bookings: ids.map((id, i) => row(i, { contact_id: id })) } })
    const map = await loadBookings(db, 'loc-a', ids, { day, zone: DEFAULT_TZ }, { contactChunk: 2, rowCap: 50000 })
    expect(ids.map((id) => map.get(id)?.length)).toEqual([1, 1, 1, 1, 1])
    expect(db.calls.filter((c) => c.table === 'class_bookings')).toHaveLength(3)
  })
})

describe('loadBookingsBetween', () => {
  const row = (n, o = {}) => ({ id: `b${String(n).padStart(5, '0')}`, location_id: 'loc-a', contact_id: 'c1', starts_at: '2026-12-01T19:00:00Z', status: 'BOOKED', attended: true, ...o })
  const window = { fromIso: '2026-11-01T00:00:00.000Z', toIso: '2026-12-01T00:00:00.000Z' }

  it('reads from the start, inclusive, to the end, exclusive, at the studio only', async () => {
    const db = createFakeDb({ tables: { class_bookings: [
      row(1, { starts_at: '2026-10-31T23:59:00Z' }),
      row(2, { starts_at: '2026-11-01T00:00:00Z' }),
      row(3, { starts_at: '2026-11-30T23:59:00Z' }),
      row(4, { starts_at: '2026-12-01T00:00:00Z' }),
      row(5, { starts_at: '2026-11-10T10:00:00Z', location_id: 'loc-b' }),
    ] } })
    const map = await loadBookingsBetween(db, 'loc-a', ['c1'], window)
    expect(map.get('c1').map((b) => b.starts_at).sort()).toEqual(['2026-11-01T00:00:00Z', '2026-11-30T23:59:00Z'])
  })

  it('throws on a failed read and when a chunk reaches its row cap', async () => {
    const failing = createFakeDb({ tables: { class_bookings: [] }, errors: { class_bookings: { select: { message: 'boom' } } } })
    await expect(loadBookingsBetween(failing, 'loc-a', ['c1'], window)).rejects.toThrow('boom')
    const over = createFakeDb({ tables: { class_bookings: Array.from({ length: 5 }, (_, i) => row(i, { starts_at: '2026-11-15T10:00:00Z' })) } })
    await expect(loadBookingsBetween(over, 'loc-a', ['c1'], window, { contactChunk: 50, rowCap: 5 })).rejects.toThrow('class_bookings read hit its row cap')
  })
})
