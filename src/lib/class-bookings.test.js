import { describe, it, expect, vi } from 'vitest'
import { mapBookingToRosterRow, upsertClassBookings, resolveClassLinkSource, lookupBookedMember, resolveBookedOccurrenceForMember, mergeRosterWithSessions, pickNearestBookedOccurrence } from './class-bookings'

describe('class-bookings: mapBookingToRosterRow', () => {
  // Real /2.0/bookings item is polymorphic: model:'events' + model_id (the
  // class id), NOT a top-level event_id. The old fixtures mocked event_id,
  // which is exactly why the empty-class_bookings bug shipped green.
  const base = {
    _id: 'bk1', model: 'events', model_id: 'ev1', event_name: 'DR1VE',
    time_start: 1_750_000_000, status: 'booked', attended: false,
  }
  it('shapes a Glofox booking into a roster row', () => {
    const row = mapBookingToRosterRow(base, { locationId: 'loc1', contactId: 'c1', glofoxMemberId: 'm1', memberName: 'Jo B' })
    expect(row).toMatchObject({
      location_id: 'loc1', glofox_event_id: 'ev1', glofox_booking_id: 'bk1',
      glofox_member_id: 'm1', contact_id: 'c1', member_name: 'Jo B',
      class_name: 'DR1VE', status: 'BOOKED', attended: false,
    })
    expect(row.starts_at).toBe(new Date(1_750_000_000 * 1000).toISOString())
  })
  it('uppercases status and coerces attended', () => {
    const row = mapBookingToRosterRow({ ...base, status: 'attended', attended: true }, { locationId: 'loc1' })
    expect(row.status).toBe('ATTENDED')
    expect(row.attended).toBe(true)
  })
  it('maps a raw webhook-shape booking (id + model_id, not _id/event_id)', () => {
    const row = mapBookingToRosterRow(
      { id: 'bk9', model: 'events', model_id: 'mev9', model_name: 'ZONE', time_start: 1_750_000_000, status: 'BOOKED' },
      { locationId: 'loc1' },
    )
    expect(row).toMatchObject({ glofox_booking_id: 'bk9', glofox_event_id: 'mev9', class_name: 'ZONE' })
  })
  it('falls back to legacy _id / event_id when the model fields are absent', () => {
    const row = mapBookingToRosterRow({ _id: 'bkf', event_id: 'evf' }, { locationId: 'loc1' })
    expect(row).toMatchObject({ glofox_booking_id: 'bkf', glofox_event_id: 'evf' })
  })
  it('returns null without a booking id, event id, or location', () => {
    expect(mapBookingToRosterRow({ event_id: 'ev1' }, { locationId: 'loc1' })).toBeNull()
    expect(mapBookingToRosterRow({ _id: 'bk1' }, { locationId: 'loc1' })).toBeNull()
    expect(mapBookingToRosterRow({ _id: 'bk1', event_id: 'ev1' }, {})).toBeNull()
  })
  it('tolerates a missing time_start (null starts_at)', () => {
    const row = mapBookingToRosterRow({ _id: 'bk1', event_id: 'ev1' }, { locationId: 'loc1' })
    expect(row.starts_at).toBeNull()
  })
})

describe('class-bookings: upsertClassBookings', () => {
  it('upserts shaped rows on the booking-id conflict key', async () => {
    let captured = null
    const db = { from: vi.fn(() => ({ upsert: vi.fn((rows, opts) => { captured = { rows, opts }; return Promise.resolve({ error: null }) }) })) }
    const bookings = [
      { _id: 'bk1', event_id: 'ev1', event_name: 'DR1VE', time_start: 1_750_000_000, status: 'booked' },
      { _id: 'bk2', event_id: 'ev2', event_name: 'TEMPO', time_start: 1_750_003_600, status: 'booked' },
    ]
    const out = await upsertClassBookings(db, { locationId: 'loc1', contactId: 'c1', glofoxMemberId: 'm1', memberName: 'Jo B', bookings })
    expect(out.upserted).toBe(2)
    expect(captured.opts).toEqual({ onConflict: 'location_id,glofox_booking_id' })
    expect(captured.rows[0]).toMatchObject({ glofox_booking_id: 'bk1', contact_id: 'c1' })
  })
  it('skips unshapeable bookings but upserts the rest', async () => {
    let captured = null
    const db = { from: vi.fn(() => ({ upsert: vi.fn((rows) => { captured = rows; return Promise.resolve({ error: null }) }) })) }
    const out = await upsertClassBookings(db, { locationId: 'loc1', bookings: [{ _id: 'bk1', event_id: 'ev1' }, { event_id: 'no-id' }] })
    expect(out.upserted).toBe(1)
    expect(captured).toHaveLength(1)
  })
  it('no-ops on an empty / non-array list', async () => {
    const db = { from: vi.fn() }
    expect((await upsertClassBookings(db, { locationId: 'loc1', bookings: [] })).upserted).toBe(0)
    expect((await upsertClassBookings(db, { locationId: 'loc1' })).upserted).toBe(0)
    expect(db.from).not.toHaveBeenCalled()
  })
})

describe('class-bookings: resolveClassLinkSource', () => {
  it('null when no live class', () => {
    expect(resolveClassLinkSource({ liveClass: null, booked: false })).toBeNull()
    expect(resolveClassLinkSource({ liveClass: null, booked: true })).toBeNull()
  })
  it('booked vs presence under a live class', () => {
    expect(resolveClassLinkSource({ liveClass: { glofox_event_id: 'e' }, booked: true })).toBe('booked')
    expect(resolveClassLinkSource({ liveClass: { glofox_event_id: 'e' }, booked: false })).toBe('presence')
  })
})

describe('class-bookings: lookupBookedMember', () => {
  // A chain that accepts any filter in any order and records every .eq(col, v)
  // → { data } when awaited. The scope may land anywhere in the chain.
  const db = (rows, eqs = []) => {
    const chain = {}
    for (const m of ['select', 'not', 'limit', 'gte', 'lte', 'in', 'is']) chain[m] = vi.fn(() => chain)
    chain.eq = vi.fn((col, val) => { eqs.push([col, val]); return chain })
    chain.then = (resolve, reject) => Promise.resolve({ data: rows }).then(resolve, reject)
    return { from: vi.fn(() => chain), eqs }
  }
  it('true when a non-cancelled booking row exists', async () => {
    expect(await lookupBookedMember(db([{ id: 'x' }]), { locationId: 'l', glofoxEventId: 'e', glofoxMemberId: 'm' })).toBe(true)
  })
  it('false when none match', async () => {
    expect(await lookupBookedMember(db([]), { locationId: 'l', glofoxEventId: 'e', glofoxMemberId: 'm' })).toBe(false)
  })
  it('filters source_platform glofox (UN1TBOOK.9: a un1t row never links a strap)', async () => {
    const spy = db([{ id: 'x' }])
    await lookupBookedMember(spy, { locationId: 'l', glofoxEventId: 'e', glofoxMemberId: 'm' })
    expect(spy.eqs).toContainEqual(['source_platform', 'glofox'])
    // the location guard is the caller's location, unchanged
    expect(spy.eqs).toContainEqual(['location_id', 'l'])
  })
  it('false (no query) when member / event / location id missing', async () => {
    const spy = db([{ id: 'x' }])
    expect(await lookupBookedMember(spy, { locationId: 'l', glofoxEventId: 'e', glofoxMemberId: null })).toBe(false)
    expect(await lookupBookedMember(spy, { locationId: 'l', glofoxMemberId: 'm' })).toBe(false)
    expect(spy.from).not.toHaveBeenCalled()
  })
})

describe('class-bookings: resolveBookedOccurrenceForMember', () => {
  const NOW = Date.parse('2026-06-18T05:00:00Z')
  // class_bookings and class_occurrences both answer from the same recording chain.
  const db = () => {
    const eqs = []
    const tables = {
      class_bookings: [{ glofox_event_id: 'ev1', status: 'CONFIRMED', starts_at: '2026-06-18T05:00:00Z' }],
      class_occurrences: [{ glofox_event_id: 'ev1', name: 'DR1VE', starts_at: '2026-06-18T05:00:00Z', ends_at: '2026-06-18T06:00:00Z' }],
    }
    const make = (table) => {
      const chain = {}
      for (const m of ['select', 'gte', 'lte', 'in', 'is']) chain[m] = vi.fn(() => chain)
      chain.eq = vi.fn((col, val) => { eqs.push([table, col, val]); return chain })
      chain.then = (resolve, reject) => Promise.resolve({ data: tables[table] }).then(resolve, reject)
      return chain
    }
    return { from: vi.fn(make), eqs }
  }
  it('filters source_platform glofox on the class_bookings read only (UN1TBOOK.9)', async () => {
    const spy = db()
    const hit = await resolveBookedOccurrenceForMember(spy, { locationId: 'l', glofoxMemberId: 'm', nowMs: NOW, preMs: 60 * 60_000, postMs: 60 * 60_000 })
    expect(hit).toMatchObject({ glofox_event_id: 'ev1', class_name: 'DR1VE' })
    expect(spy.eqs).toContainEqual(['class_bookings', 'source_platform', 'glofox'])
    expect(spy.eqs).toContainEqual(['class_bookings', 'location_id', 'l'])
    expect(spy.eqs.filter(([t, c]) => t === 'class_occurrences' && c === 'source_platform')).toEqual([])
  })
})

describe('class-bookings: mergeRosterWithSessions', () => {
  const roster = [
    { glofox_member_id: 'm1', member_name: 'Jo B', status: 'BOOKED' },
    { glofox_member_id: 'm2', member_name: 'Al C', status: 'BOOKED' },
    { glofox_member_id: 'm3', member_name: 'Cancelled Cara', status: 'CANCELLED' },
  ]
  const sessions = [
    { id: 's1', contactId: 'c1', glofoxMemberId: 'm1', contactName: 'Jo B', currentBpm: 140, deviceIdentifier: 'ant:1' },
    { id: 's2', contactId: 'c9', glofoxMemberId: 'm9', contactName: 'Zed K', currentBpm: 130, deviceIdentifier: 'ant:2' },
    { id: 's3', contactId: null, glofoxMemberId: null, contactName: 'ant:99', currentBpm: 120, deviceIdentifier: 'ant:99' },
  ]
  it('tags booked+hr, booked+no-hr, present-not-booked, and anon walk-in', () => {
    const out = mergeRosterWithSessions(roster, sessions)
    expect(out.find((r) => r.label === 'Jo B')).toMatchObject({ booked: true, hasHr: true, currentBpm: 140 })
    expect(out.find((r) => r.label === 'Al C')).toMatchObject({ booked: true, hasHr: false, currentBpm: null })
    // present but not booked (known member m9, no roster row)
    expect(out.find((r) => r.label === 'Zed K')).toMatchObject({ booked: false, hasHr: true, anon: false })
    // anon walk-in (session with no contact + no roster match)
    expect(out.find((r) => r.label === 'ant:99')).toMatchObject({ booked: false, hasHr: true, anon: true })
  })
  it('excludes CANCELLED roster rows', () => {
    const out = mergeRosterWithSessions(roster, [])
    expect(out.find((r) => r.label === 'Cancelled Cara')).toBeUndefined()
    expect(out).toHaveLength(2) // Jo B + Al C only
  })
  it('handles empty inputs', () => {
    expect(mergeRosterWithSessions([], [])).toEqual([])
  })
})

describe('pickNearestBookedOccurrence', () => {
  const NOW = Date.parse('2026-06-27T07:45:00Z')
  const occ8 = { glofox_event_id: 'e8', name: 'TEMPO', starts_at: '2026-06-27T08:00:00Z', ends_at: '2026-06-27T09:00:00Z' }
  const occ7 = { glofox_event_id: 'e7', name: 'RIDE',  starts_at: '2026-06-27T07:00:00Z', ends_at: '2026-06-27T08:00:00Z' }
  const occByEvent = (occs) => new Map(occs.map((o) => [o.glofox_event_id, o]))
  const W = { preMs: 45 * 60000, postMs: 30 * 60000 }

  it('maps an early arrival to the upcoming booked class even when a previous class still overlaps', () => {
    const bookings = [
      { glofox_event_id: 'e8', status: 'BOOKED', starts_at: occ8.starts_at },
      { glofox_event_id: 'e7', status: 'BOOKED', starts_at: occ7.starts_at },
    ]
    const out = pickNearestBookedOccurrence(bookings, occByEvent([occ7, occ8]), NOW, W)
    expect(out).toEqual({ glofox_event_id: 'e8', class_name: 'TEMPO', ends_at: '2026-06-27T09:00:00Z' })
  })

  it('ignores cancelled bookings', () => {
    const bookings = [{ glofox_event_id: 'e8', status: 'CANCELLED', starts_at: occ8.starts_at }]
    expect(pickNearestBookedOccurrence(bookings, occByEvent([occ8]), NOW, W)).toBeNull()
  })

  it('returns null when the booked occurrence is outside the window', () => {
    const far = { glofox_event_id: 'eX', name: 'LATE', starts_at: '2026-06-27T12:00:00Z', ends_at: '2026-06-27T13:00:00Z' }
    const bookings = [{ glofox_event_id: 'eX', status: 'BOOKED', starts_at: far.starts_at }]
    expect(pickNearestBookedOccurrence(bookings, occByEvent([far]), NOW, W)).toBeNull()
  })

  it('returns null with no bookings', () => {
    expect(pickNearestBookedOccurrence([], new Map(), NOW, W)).toBeNull()
  })
})

// GLOFOXCANCEL.1 — a cancelled Glofox booking used to stay BOOKED for ever.
describe('class-bookings: cancellations', () => {
  const LOC = 'loc-1'
  /** Records each chain; `answers` are returned in call order. */
  function makeDb(answers) {
    const chains = []
    let i = 0
    return {
      chains,
      from(table) {
        const chain = { table, calls: [] }
        chains.push(chain)
        const b = {}
        for (const m of ['select', 'update', 'eq', 'neq', 'gt', 'in', 'limit']) b[m] = (...a) => { chain.calls.push([m, ...a]); return b }
        b.then = (res, rej) => Promise.resolve(answers[i++] ?? { data: [], error: null }).then(res, rej)
        return b
      },
    }
  }
  const has = (chain, ...call) => chain.calls.some((c) => JSON.stringify(c) === JSON.stringify(call))
  const patch = (chain) => chain.calls.find((c) => c[0] === 'update')?.[1]

  it('stores Glofox\'s one-L CANCELED in the spelling every reader filters on', async () => {
    const { normaliseBookingStatus } = await import('./class-bookings')
    expect(normaliseBookingStatus('CANCELED')).toBe('CANCELLED')
    expect(normaliseBookingStatus(' canceled ')).toBe('CANCELLED')
    expect(normaliseBookingStatus('booked')).toBe('BOOKED')
    expect(normaliseBookingStatus('WAITING')).toBe('WAITING')
    expect(normaliseBookingStatus(undefined)).toBeNull()
    expect(mapBookingToRosterRow({ _id: 'b1', model_id: 'e1', status: 'CANCELED' }, { locationId: LOC }).status).toBe('CANCELLED')
  })

  it('the webhook path marks the one named Glofox booking cancelled, at this studio only', async () => {
    const { markClassBookingCancelled } = await import('./class-bookings')
    const db = makeDb([{ data: [{ id: 'r1' }], error: null }])
    expect(await markClassBookingCancelled(db, { locationId: LOC, bookingId: 'bk7' })).toEqual({ cancelled: 1 })
    const c = db.chains[0]
    expect(patch(c).status).toBe('CANCELLED')
    expect(has(c, 'eq', 'location_id', LOC)).toBe(true)
    expect(has(c, 'eq', 'source_platform', 'glofox')).toBe(true)
    expect(has(c, 'eq', 'glofox_booking_id', 'bk7')).toBe(true)
  })

  it('the webhook path does nothing without a booking id, matches nothing quietly, and never throws on an error', async () => {
    const { markClassBookingCancelled } = await import('./class-bookings')
    const none = makeDb([])
    expect(await markClassBookingCancelled(none, { locationId: LOC, bookingId: null })).toEqual({ cancelled: 0 })
    expect(none.chains).toHaveLength(0)
    expect(await markClassBookingCancelled(makeDb([{ data: [], error: null }]), { locationId: LOC, bookingId: 'x' })).toEqual({ cancelled: 0 })
    expect(await markClassBookingCancelled(makeDb([{ data: null, error: { message: 'down' } }]), { locationId: LOC, bookingId: 'x' })).toEqual({ cancelled: 0, error: 'down' })
  })

  it('the sync marks the member\'s UPCOMING Glofox bookings that the read no longer lists', async () => {
    const { cancelClassBookingsMissingFromRead } = await import('./class-bookings')
    const NOW = Date.UTC(2031, 6, 15, 12)
    const db = makeDb([
      { data: [{ id: 'r-kept', glofox_booking_id: 'b1' }, { id: 'r-gone', glofox_booking_id: 'b2' }], error: null },
      { data: [{ id: 'r-gone' }], error: null },
    ])
    const r = await cancelClassBookingsMissingFromRead(db, { locationId: LOC, glofoxMemberId: 'm1', bookings: [{ _id: 'b1' }, { id: 'b9' }], nowMs: NOW })
    expect(r).toEqual({ cancelled: 1 })
    const [read, write] = db.chains
    expect(has(read, 'eq', 'glofox_member_id', 'm1')).toBe(true)
    expect(has(read, 'eq', 'source_platform', 'glofox')).toBe(true)
    expect(has(read, 'eq', 'location_id', LOC)).toBe(true)
    // Future classes only: a past booking missing from the read is history.
    expect(has(read, 'gt', 'starts_at', new Date(NOW).toISOString())).toBe(true)
    expect(has(write, 'in', 'id', ['r-gone'])).toBe(true)
    expect(has(write, 'eq', 'source_platform', 'glofox')).toBe(true)
    expect(patch(write).status).toBe('CANCELLED')
  })

  it('never concludes anything from a read it cannot trust to be whole', async () => {
    const { cancelClassBookingsMissingFromRead, GLOFOX_BOOKINGS_PAGE } = await import('./class-bookings')
    // A failed read comes back empty: it must cancel nothing.
    const empty = makeDb([])
    expect(await cancelClassBookingsMissingFromRead(empty, { locationId: LOC, glofoxMemberId: 'm1', bookings: [] })).toMatchObject({ cancelled: 0, skipped: 'empty_read' })
    // A full page may be cut short.
    const full = makeDb([])
    const page = Array.from({ length: GLOFOX_BOOKINGS_PAGE }, (_, n) => ({ _id: `b${n}` }))
    expect(await cancelClassBookingsMissingFromRead(full, { locationId: LOC, glofoxMemberId: 'm1', bookings: page })).toMatchObject({ cancelled: 0, skipped: 'full_page' })
    const noMember = makeDb([])
    expect(await cancelClassBookingsMissingFromRead(noMember, { locationId: LOC, glofoxMemberId: null, bookings: [{ _id: 'b1' }] })).toMatchObject({ skipped: 'no_member' })
    for (const db of [empty, full, noMember]) expect(db.chains).toHaveLength(0)
  })

  it('writes nothing when every held booking is still listed, and never throws on a failed read or write', async () => {
    const { cancelClassBookingsMissingFromRead } = await import('./class-bookings')
    const same = makeDb([{ data: [{ id: 'r1', glofox_booking_id: 'b1' }], error: null }])
    expect(await cancelClassBookingsMissingFromRead(same, { locationId: LOC, glofoxMemberId: 'm1', bookings: [{ _id: 'b1' }] })).toEqual({ cancelled: 0 })
    expect(same.chains).toHaveLength(1)
    const badRead = makeDb([{ data: null, error: { message: 'down' } }])
    expect(await cancelClassBookingsMissingFromRead(badRead, { locationId: LOC, glofoxMemberId: 'm1', bookings: [{ _id: 'b1' }] })).toEqual({ cancelled: 0, error: 'down' })
    expect(badRead.chains).toHaveLength(1)
    const badWrite = makeDb([{ data: [{ id: 'r1', glofox_booking_id: 'b2' }], error: null }, { data: null, error: { message: 'nope' } }])
    expect(await cancelClassBookingsMissingFromRead(badWrite, { locationId: LOC, glofoxMemberId: 'm1', bookings: [{ _id: 'b1' }] })).toEqual({ cancelled: 0, error: 'nope' })
  })
})
