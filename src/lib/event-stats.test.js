// HOSTSTATS.1 — one event's signup numbers: views, visitors, bookings,
// conversion, where they came from, and the waitlist's progress.
import { describe, it, expect } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'
import { loadEventStats } from './event-stats'

// A view carries the time it was recorded; a booking the time it was made, the
// tab session it was made in (attribution.session_id) and its team's roster.
const VIEWS = [
  { session_id: 's1', source: 'instagram', created_at: '2026-11-01T10:00:00Z' },
  { session_id: 's1', source: 'instagram', created_at: '2026-11-02T10:00:00Z' },
  { session_id: 's2', source: 'host_email', created_at: '2026-11-03T10:00:00Z' },
]
const team = (n) => ({ size: n, team_members: Array.from({ length: n }, (_, i) => ({ id: `m${i}` })) })
const REGS = [
  { status: 'confirmed', registered_at: '2026-11-01T10:05:00Z', attribution: { source: 'instagram', session_id: 's1' }, teams: team(4) },
  { status: 'pending_payment', registered_at: '2026-11-03T10:05:00Z', attribution: null, teams: team(2) },
  { status: 'cancelled', registered_at: '2026-11-02T10:05:00Z', attribution: { source: 'instagram', session_id: 's1' }, teams: team(3) },
]
const WAIT = [{ status: 'waiting' }, { status: 'waiting' }, { status: 'offered' }, { status: 'claimed' }, { status: 'expired' }]

const dbWith = ({ views = VIEWS, regs = REGS, wait = WAIT, fail = null } = {}) => fakeDb((q) => {
  if (fail === q.table) return { data: null, error: { message: 'boom' } }
  if (q.table === 'event_page_views') return { data: views, error: null }
  if (q.table === 'race_registrations') return { data: regs, error: null }
  if (q.table === 'event_waitlist') return { data: wait, error: null }
  return { data: null, error: null }
})

describe('loadEventStats', () => {
  it('aggregates views, visitors, bookings, conversion, sources and the waitlist', async () => {
    const db = dbWith()
    const r = await loadEventStats(db, 'e1')
    expect(r.ok).toBe(true)
    expect(r.stats).toEqual({
      // One confirmed booking of four people: 1 booking, 4 people.
      views: 3, unique_visitors: 2, registrations: 2, bookings: 1, people: 4,
      visitors_booked: 1, conversion_pct: 50, conversion_since: '2026-11-01T10:00:00Z',
      // per source counts CONFIRMED entries only (the pending one under
      // 'unknown' adds nothing, and a bucket with no views and no bookings is dropped).
      by_source: [
        { source: 'instagram', label: 'Instagram', views: 2, bookings: 1, people: 4 },
        { source: 'host_email', label: 'Host email', views: 1, bookings: 0, people: 0 },
      ],
      waitlist: { waiting: 2, offered: 1, claimed: 1 },
      capped: false,
    })
    for (const t of ['event_page_views', 'race_registrations', 'event_waitlist']) {
      const q = db.queries.find((x) => x.table === t)
      expect(q.ops).toEqual(expect.arrayContaining([['eq', 'race_event_id', 'e1']]))
      // A page boundary is stable only under a unique last sort key.
      const orders = q.ops.filter((o) => o[0] === 'order')
      expect(orders.length).toBe(2)
      expect(orders[1]).toEqual(['order', 'id', { ascending: true }])
      expect(q.ops.some((o) => o[0] === 'range')).toBe(true)
    }
  })
  it('no visitors → conversion null; visitors but no bookings → 0; 1 dp otherwise', async () => {
    expect((await loadEventStats(dbWith({ views: [], regs: REGS }), 'e1')).stats.conversion_pct).toBeNull()
    expect((await loadEventStats(dbWith({ views: VIEWS, regs: [] }), 'e1')).stats.conversion_pct).toBe(0)
    const three = ['s1', 'b', 'c'].map((session_id) => ({ session_id, source: 'direct', created_at: '2026-11-01T09:00:00Z' }))
    expect((await loadEventStats(dbWith({ views: three, regs: [REGS[0]] }), 'e1')).stats.conversion_pct).toBe(33.3)
  })
  it('booked counts people: the roster, else the team size, else one', async () => {
    const regs = [
      { status: 'confirmed', registered_at: '2026-11-01T10:05:00Z', attribution: { source: 'instagram' }, teams: team(4) },
      { status: 'confirmed', registered_at: '2026-11-01T10:06:00Z', attribution: { source: 'instagram' }, teams: { size: 3, team_members: [] } },
      { status: 'confirmed', registered_at: '2026-11-01T10:07:00Z', attribution: null, teams: null },
    ]
    const r = await loadEventStats(dbWith({ regs, wait: [] }), 'e1')
    expect(r.stats).toMatchObject({ bookings: 3, people: 8 })
    expect(r.stats.by_source.find((x) => x.source === 'instagram')).toMatchObject({ bookings: 2, people: 7 })
    expect(r.stats.by_source.find((x) => x.source === 'unknown')).toMatchObject({ bookings: 1, people: 1 })
  })
  it('conversion counts only bookings made in a visit that is still on record', async () => {
    // Views are kept 180 days and began part-way through the events' history:
    // one retained visitor, and four confirmed bookings of which three are from
    // before the oldest retained view, staff-added, or from a visit not on record.
    const views = [{ session_id: 's9', source: 'direct', created_at: '2026-11-10T10:00:00Z' }]
    const regs = [
      { status: 'confirmed', registered_at: '2026-05-01T10:00:00Z', attribution: null, teams: team(1) },
      { status: 'confirmed', registered_at: '2026-06-01T10:00:00Z', attribution: { source: 'direct', session_id: 'purged' }, teams: team(1) },
      { status: 'confirmed', registered_at: '2026-11-11T10:00:00Z', attribution: null, teams: team(1) },
      { status: 'confirmed', registered_at: '2026-11-12T10:00:00Z', attribution: { source: 'direct', session_id: 'unseen' }, teams: team(1) },
    ]
    const none = (await loadEventStats(dbWith({ views, regs }), 'e1')).stats
    expect(none).toMatchObject({ bookings: 4, unique_visitors: 1, visitors_booked: 0, conversion_pct: 0, conversion_since: '2026-11-10T10:00:00Z' })
    // The visitor books twice in one visit: one visitor who booked, never 200%.
    const twice = [
      { status: 'confirmed', registered_at: '2026-11-10T10:05:00Z', attribution: { source: 'direct', session_id: 's9' }, teams: team(2) },
      { status: 'confirmed', registered_at: '2026-11-10T10:09:00Z', attribution: { source: 'direct', session_id: 's9' }, teams: team(2) },
    ]
    const both = (await loadEventStats(dbWith({ views, regs: [...regs, ...twice] }), 'e1')).stats
    expect(both).toMatchObject({ bookings: 6, visitors_booked: 1, conversion_pct: 100 })
    // A booking stamped before the oldest retained view is outside the window even when its session matches.
    const early = [{ status: 'confirmed', registered_at: '2026-11-09T10:00:00Z', attribution: { source: 'direct', session_id: 's9' }, teams: team(1) }]
    expect((await loadEventStats(dbWith({ views, regs: early }), 'e1')).stats).toMatchObject({ visitors_booked: 0, conversion_pct: 0 })
  })
  it('a paired solo and a no-show still converted; a paired solo\'s head is counted once, on the team', async () => {
    const views = [
      { session_id: 'a', source: 'direct', created_at: '2026-11-10T10:00:00Z' },
      { session_id: 'b', source: 'direct', created_at: '2026-11-10T11:00:00Z' },
      { session_id: 'c', source: 'direct', created_at: '2026-11-10T12:00:00Z' },
    ]
    const regs = [
      // A solo who booked from the page and was later paired: the entry is 'placed'.
      { status: 'placed', registered_at: '2026-11-10T10:05:00Z', attribution: { source: 'direct', session_id: 'a' }, teams: team(1) },
      // The pairing's own entry: staff-made, no attribution, holds both heads.
      { status: 'confirmed', registered_at: '2026-11-12T10:00:00Z', attribution: null, teams: team(2) },
      // Booked, then marked a no-show after the day.
      { status: 'no_show', registered_at: '2026-11-10T11:05:00Z', attribution: { source: 'direct', session_id: 'b' }, teams: team(1) },
    ]
    const { stats } = await loadEventStats(dbWith({ views, regs }), 'e1')
    expect(stats).toMatchObject({ bookings: 2, people: 3, unique_visitors: 3, visitors_booked: 2, conversion_pct: 66.7 })
  })
  it('conversion is unknown when the window cannot be established', async () => {
    // No view carries a readable time.
    const undated = [{ session_id: 's1', source: 'direct', created_at: null }]
    expect((await loadEventStats(dbWith({ views: undated, regs: REGS }), 'e1')).stats).toMatchObject({ visitors_booked: null, conversion_pct: null, conversion_since: null })
    // No views at all.
    expect((await loadEventStats(dbWith({ views: [], regs: REGS }), 'e1')).stats).toMatchObject({ visitors_booked: null, conversion_pct: null, conversion_since: null })
  })
  it('an empty event answers zeros, an empty source list and a zero waitlist', async () => {
    const r = await loadEventStats(dbWith({ views: [], regs: [], wait: [] }), 'e1')
    expect(r.stats).toMatchObject({ views: 0, unique_visitors: 0, registrations: 0, bookings: 0, people: 0, conversion_pct: null, by_source: [], waitlist: { waiting: 0, offered: 0, claimed: 0 } })
  })
  it('a confirmed booking with no attribution counts under Unknown', async () => {
    const r = await loadEventStats(dbWith({ views: [], regs: [{ status: 'confirmed', attribution: null }], wait: [] }), 'e1')
    expect(r.stats.by_source).toEqual([{ source: 'unknown', label: 'Unknown', views: 0, bookings: 1, people: 1 }])
  })
  it('folds everything past the top 8 sources into one Other line', async () => {
    const views = Array.from({ length: 12 }, (_, i) => Array.from({ length: 12 - i }, (__, j) => ({ session_id: `s${i}-${j}`, source: `src${i}` }))).flat()
    const r = await loadEventStats(dbWith({ views, regs: [{ status: 'confirmed', attribution: { source: 'src11' } }], wait: [] }), 'e1')
    expect(r.stats.by_source.length).toBe(9)
    expect(r.stats.by_source[0]).toMatchObject({ source: 'src0', views: 12 })
    expect(r.stats.by_source[8]).toEqual({ source: 'other', label: 'Other', views: 4 + 3 + 2 + 1, bookings: 1, people: 1 })
  })
  it('a read error on any table is { ok: false }', async () => {
    for (const t of ['event_page_views', 'race_registrations', 'event_waitlist']) {
      const r = await loadEventStats(dbWith({ fail: t }), 'e1')
      expect(r.ok).toBe(false)
      expect(r.error).toBeTruthy()
    }
  })
  it('pages past the 1,000-row cap and flags a capped read', async () => {
    const page = Array.from({ length: 1000 }, (_, i) => ({ session_id: `s${i}`, source: 'direct', created_at: '2026-11-01T10:00:00Z' }))
    let calls = 0
    const db = fakeDb((q) => {
      if (q.table === 'event_page_views') { calls += 1; return { data: calls <= 10 ? page : [], error: null } }
      return { data: [], error: null }
    })
    const r = await loadEventStats(db, 'e1')
    expect(calls).toBe(10)
    expect(r.stats.views).toBe(10_000)
    expect(r.stats.capped).toBe(true)
    // Part of the views is not the visitors: no conversion from a capped read.
    expect(r.stats).toMatchObject({ visitors_booked: null, conversion_pct: null })
    const ranges = db.queries.filter((q) => q.table === 'event_page_views').map((q) => q.ops.find((o) => o[0] === 'range').slice(1))
    expect(ranges[0]).toEqual([0, 999])
    expect(ranges[1]).toEqual([1000, 1999])
  })
})
