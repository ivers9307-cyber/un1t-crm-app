// EVENTREPORTS.1 — the six report rules (pure).
import { describe, it, expect } from 'vitest'
import {
  abandonedValue, revenueBySource, sellThrough, previousComparableEvent, noShowRate,
  repeatAttendees, eventToMember, eventContactIds, normalizeRegistration, inPeriod,
  daysBetween, periodOf, DEFAULT_REPORT_PERIOD, MAX_REPORT_SOURCES,
} from './event-reports'

const TODAY = '2026-10-10'
const ev = (id, over = {}) => ({
  id, name: `Event ${id}`, race_date: '2026-10-01', kind: 'workshop', status: 'published', series_id: null,
  host_id: null, location_id: 'loc-a', currency: 'EUR', capacity: 10, capacity_mode: 'people', zone: 'Europe/Dublin', today: TODAY, ...over,
})
let n = 0
const reg = (eventId, over = {}) => {
  n += 1
  const seats = over.seats || [{ id: `m${n}`, contact_id: `c${n}`, key: `c:c${n}` }]
  return {
    id: `r${n}`, event_id: eventId, status: 'confirmed', registered_at: '2026-09-01T10:00:00Z', source: 'unknown',
    looking_for_team: false, heads: seats.length, checked_member_ids: [], ...over, seats,
  }
}
const pay = (eventId, over = {}) => {
  n += 1
  return {
    id: `p${n}`, race_event_id: eventId, race_registration_id: null, contact_id: null, contact_email: null, kind: 'entry',
    status: 'completed', amount_cents: 5000, application_fee_cents: null, net_to_host_cents: null, refunded_amount_cents: null,
    currency: 'EUR', created_at: '2026-09-01T10:00:00Z', ...over,
  }
}
const seat = (contactId, id = null) => ({ id: id || `m-${contactId}`, contact_id: contactId, key: `c:${contactId}` })

describe('the period', () => {
  it('is by event date, from N days ago onwards, upcoming included', () => {
    expect(inPeriod({ race_date: '2026-09-10', today: TODAY }, '30')).toBe(true)
    expect(inPeriod({ race_date: '2026-09-09', today: TODAY }, '30')).toBe(false)
    expect(inPeriod({ race_date: '2027-03-01', today: TODAY }, '30')).toBe(true)
  })
  it('keeps an undated event only in all time, and an unknown key is the default', () => {
    expect(inPeriod({ race_date: null, today: TODAY }, '365')).toBe(false)
    expect(inPeriod({ race_date: null, today: TODAY }, 'all')).toBe(true)
    expect(periodOf('nonsense').key).toBe(DEFAULT_REPORT_PERIOD)
  })
  it('counts whole days between two calendar days', () => {
    expect(daysBetween('2026-10-10', '2026-10-24')).toBe(14)
    expect(daysBetween(null, '2026-10-24')).toBe(null)
  })
})

describe('normalizeRegistration', () => {
  it('keys a seat by contact id, else by normalised email, else not at all', () => {
    const r = normalizeRegistration({
      id: 'r1', race_event_id: 'e1', status: 'confirmed', attribution: { source: 'instagram', session_id: 's' },
      teams: { size: 3, team_members: [{ id: 'm1', contact_id: 'c1', email: 'a@example.test' }, { id: 'm2', contact_id: null, email: ' B@Example.test ' }, { id: 'm3', contact_id: null, email: null }] },
      race_checkins: [{ team_member_id: 'm1' }],
    })
    expect(r.seats.map((s) => s.key)).toEqual(['c:c1', 'e:b@example.test', null])
    expect(r).toMatchObject({ heads: 3, source: 'instagram', checked_member_ids: ['m1'] })
  })
  it('falls back to the lead contact and "unknown" when there is no roster or attribution', () => {
    const r = normalizeRegistration({ id: 'r1', race_event_id: 'e1', contact_id: 'c9', status: 'confirmed', attribution: null, teams: null })
    expect(r.seats).toEqual([{ id: null, contact_id: 'c9', key: 'c:c9' }])
    expect(r).toMatchObject({ heads: 1, source: 'unknown', checked_member_ids: [] })
  })
})

describe('1. abandoned value', () => {
  it('counts a buyer whose checkout was abandoned or failed and never paid', () => {
    const events = [ev('e1'), ev('e2')]
    const payments = [
      pay('e1', { status: 'abandoned', contact_id: 'c1', amount_cents: 4000 }),
      pay('e1', { status: 'failed', contact_email: 'x@example.test', amount_cents: 2500 }),
      pay('e2', { status: 'abandoned', contact_id: 'c1', amount_cents: 1000 }),
    ]
    const out = abandonedValue({ events, registrations: [], payments })
    expect(out.rows.map((r) => [r.event_id, r.count, r.value_cents])).toEqual([['e1', 2, 6500], ['e2', 1, 1000]])
    expect(out.total).toEqual({ count: 3, value_cents: 7500, currency: 'EUR' })
  })
  it('does not count a buyer who retried and paid, was refunded, or is still at checkout', () => {
    const payments = [
      pay('e1', { status: 'abandoned', contact_id: 'c1' }), pay('e1', { status: 'completed', contact_id: 'c1' }),
      pay('e1', { status: 'failed', contact_email: 'A@example.test' }), pay('e1', { status: 'refunded', contact_email: 'a@example.test' }),
      pay('e1', { status: 'abandoned', contact_id: 'c3' }), pay('e1', { status: 'pending', contact_id: 'c3' }),
    ]
    expect(abandonedValue({ events: [ev('e1')], registrations: [], payments }).total).toEqual({ count: 0, value_cents: 0, currency: 'EUR' })
  })
  it('counts two lost tries at one booking once, at the latest try, ticket money only', () => {
    const payments = [
      pay('e1', { status: 'failed', contact_id: 'c1', amount_cents: 3000, created_at: '2026-09-01T10:00:00Z' }),
      pay('e1', { status: 'abandoned', contact_id: 'c1', amount_cents: 5250, application_fee_cents: 250, net_to_host_cents: 5000, created_at: '2026-09-02T10:00:00Z' }),
    ]
    expect(abandonedValue({ events: [ev('e1')], registrations: [], payments }).rows).toMatchObject([{ count: 1, value_cents: 5000 }])
  })
  it('leaves out an entry staff confirmed by hand, a date-change payment and a free one', () => {
    const kept = reg('e1')
    const payments = [
      pay('e1', { status: 'abandoned', race_registration_id: kept.id }),
      pay('e1', { status: 'abandoned', contact_id: 'c2', kind: 'move_gap' }),
      pay('e1', { status: 'abandoned', contact_id: 'c3', amount_cents: 0 }),
    ]
    expect(abandonedValue({ events: [ev('e1')], registrations: [kept], payments }).rows).toEqual([])
  })
  it('gives no total across two currencies', () => {
    const payments = [pay('e1', { status: 'abandoned', contact_id: 'c1' }), pay('e2', { status: 'abandoned', contact_id: 'c2' })]
    const out = abandonedValue({ events: [ev('e1'), ev('e2', { currency: 'GBP' })], registrations: [], payments })
    expect(out.total).toEqual({ count: 2, value_cents: null, currency: null })
  })
})

describe('2. revenue by source', () => {
  it('groups standing bookings, people and ticket money net of refunds by source', () => {
    const a = reg('e1', { source: 'instagram', seats: [seat('c1'), seat('c2')] })
    const b = reg('e1', { source: 'instagram' })
    const c = reg('e1') // no attribution
    const gone = reg('e1', { source: 'google', status: 'cancelled' })
    const payments = [
      pay('e1', { race_registration_id: a.id, amount_cents: 10500, application_fee_cents: 500, net_to_host_cents: 10000 }),
      pay('e1', { race_registration_id: b.id, amount_cents: 5000, refunded_amount_cents: 2000 }),
      pay('e1', { race_registration_id: c.id, amount_cents: 3000 }),
      pay('e1', { race_registration_id: gone.id, amount_cents: 4000, status: 'refunded' }),
      pay('e1', { race_registration_id: null, amount_cents: 700 }),
      pay('e1', { race_registration_id: a.id, status: 'abandoned', amount_cents: 9999 }),
      pay('other', { amount_cents: 9999 }),
    ]
    const out = revenueBySource({ events: [ev('e1')], registrations: [a, b, c, gone], payments })
    expect(out.rows).toEqual([
      { source: 'instagram', label: 'Instagram', bookings: 2, people: 3, revenue_cents: 13000 },
      { source: 'unknown', label: 'Unknown', bookings: 1, people: 1, revenue_cents: 3700 },
    ])
    expect(out.total).toEqual({ bookings: 3, people: 4, revenue_cents: 16700 })
    expect(out.currency).toBe('EUR')
  })
  it('leaves the money out when the events do not share a currency', () => {
    const a = reg('e1')
    const b = reg('e2')
    const out = revenueBySource({
      events: [ev('e1'), ev('e2')], registrations: [a, b],
      payments: [pay('e1', { race_registration_id: a.id }), pay('e2', { race_registration_id: b.id, currency: 'GBP' })],
    })
    expect(out.currency).toBe(null)
    expect(out.rows[0].revenue_cents).toBe(null)
    expect(out.total).toEqual({ bookings: 2, people: 2, revenue_cents: null })
  })
  it('folds the long tail into one other line', () => {
    const regs = Array.from({ length: MAX_REPORT_SOURCES + 3 }, (_, i) => reg('e1', { source: `s${i}` }))
    const out = revenueBySource({ events: [ev('e1')], registrations: regs, payments: [] })
    expect(out.rows).toHaveLength(MAX_REPORT_SOURCES + 1)
    expect(out.rows.at(-1)).toMatchObject({ source: 'other', bookings: 3 })
  })
})

describe('3. sell-through', () => {
  it('compares with the latest earlier event of the same series', () => {
    const now = ev('e3', { series_id: 's1', race_date: '2026-10-01' })
    const pool = [now, ev('e1', { series_id: 's1', race_date: '2026-06-01' }), ev('e2', { series_id: 's1', race_date: '2026-08-01' }), ev('e0', { race_date: '2026-09-01' })]
    expect(previousComparableEvent(now, pool)).toMatchObject({ basis: 'series', event: { id: 'e2' } })
  })
  it('else the same kind from the same host, or at the same studio with no host', () => {
    const hosted = ev('h2', { host_id: 'h', race_date: '2026-10-01' })
    const own = ev('o2', { race_date: '2026-10-01' })
    const pool = [
      hosted, own,
      ev('h1', { host_id: 'h', race_date: '2026-07-01' }), ev('hx', { host_id: 'other', race_date: '2026-09-01' }),
      ev('o1', { race_date: '2026-05-01' }), ev('ok', { race_date: '2026-09-01', kind: 'race' }), ev('ol', { race_date: '2026-09-01', location_id: 'loc-b' }),
      ev('od', { race_date: '2026-09-15', status: 'draft' }), ev('later', { race_date: '2026-11-01' }),
    ]
    expect(previousComparableEvent(hosted, pool)).toMatchObject({ basis: 'host', event: { id: 'h1' } })
    expect(previousComparableEvent(own, pool)).toMatchObject({ basis: 'studio', event: { id: 'o1' } })
    expect(previousComparableEvent(ev('solo', { kind: 'seminar' }), pool)).toBe(null)
    expect(previousComparableEvent(ev('undated', { race_date: null }), pool)).toBe(null)
  })
  it('gives places sold over capacity in the unit the event caps on', () => {
    const people = ev('e1')
    const teams = ev('e2', { capacity_mode: 'teams', capacity: 4, kind: 'race' })
    const regs = [
      reg('e1', { seats: [seat('c1'), seat('c2')] }), reg('e1', { status: 'no_show' }), reg('e1', { status: 'cancelled' }), reg('e1', { status: 'pending_payment' }),
      reg('e2', { seats: [seat('c5'), seat('c6')] }), reg('e2', { looking_for_team: true }),
    ]
    const out = sellThrough({ events: [people, teams], pool: [people, teams], registrations: regs })
    expect(out.rows.find((r) => r.event_id === 'e1')).toMatchObject({ unit: 'people', sold: 3, capacity: 10, pct: 30, previous: null })
    expect(out.rows.find((r) => r.event_id === 'e2')).toMatchObject({ unit: 'entries', sold: 1, capacity: 4, pct: 25 })
  })
  it('has no percentage with no capacity, and no comparison with no earlier event', () => {
    const e = ev('e1', { capacity: null })
    expect(sellThrough({ events: [e], pool: [e], registrations: [reg('e1')] }).rows[0]).toMatchObject({ sold: 1, capacity: null, pct: null, previous: null })
  })
  it('shows the previous event at the same number of days before, for an upcoming event', () => {
    const next = ev('e2', { race_date: '2026-10-24' }) // 14 days out
    const prev = ev('e1', { race_date: '2026-06-20' })
    const regs = [
      reg('e2'),
      reg('e1', { registered_at: '2026-06-01T09:00:00Z' }),
      reg('e1', { registered_at: '2026-06-06T22:30:00Z' }), // 23:30 on 6 June in Dublin: the last day counted
      reg('e1', { registered_at: '2026-06-06T23:30:00Z' }), // 00:30 on 7 June in Dublin: after the cut
      reg('e1', { registered_at: '2026-06-19T09:00:00Z' }),
    ]
    const row = sellThrough({ events: [next], pool: [next, prev], registrations: regs }).rows[0]
    expect(row.previous).toMatchObject({ event_id: 'e1', basis: 'studio', sold: 4, pct: 40, days_out: 14, sold_same_point: 2, pct_same_point: 20 })
  })
  it('gives no same-point figure for an event that has happened', () => {
    const past = ev('e2', { race_date: '2026-10-01' })
    const prev = ev('e1', { race_date: '2026-06-20' })
    expect(sellThrough({ events: [past], pool: [past, prev], registrations: [] }).rows[0].previous).toMatchObject({ days_out: null, sold_same_point: null, pct_same_point: null })
  })
})

describe('4. no-show rate', () => {
  it('is people not checked in over people booked, at a past event that used check-in', () => {
    const regs = [
      reg('e1', { seats: [seat('c1', 'm1'), seat('c2', 'm2')], checked_member_ids: ['m1'] }),
      reg('e1', { seats: [seat('c3', 'm3')], status: 'no_show' }),
      reg('e1', { seats: [seat('c4', 'm4')], status: 'cancelled', checked_member_ids: ['m4'] }),
      // A paired solo: checked in on the team's seat, written against the solo's own row.
      reg('e1', { seats: [seat('c5', 'm5')], checked_member_ids: [] }),
      reg('e1', { status: 'placed', seats: [seat('c5', 'solo-seat')], checked_member_ids: ['m5'] }),
    ]
    const out = noShowRate({ events: [ev('e1')], registrations: regs })
    expect(out.rows).toEqual([{ event_id: 'e1', name: 'Event e1', race_date: '2026-10-01', booked: 4, used: true, checked_in: 2, no_show_pct: 50 }])
    expect(out.total).toEqual({ events: 1, booked: 4, checked_in: 2, no_show_pct: 50 })
  })
  it('says check-in was not used rather than calling everyone a no-show', () => {
    const out = noShowRate({ events: [ev('e1')], registrations: [reg('e1'), reg('e1')] })
    expect(out.rows[0]).toMatchObject({ booked: 2, used: false, checked_in: null, no_show_pct: null })
    expect(out.total).toBe(null)
  })
  it('leaves out an event that has not happened yet, today included', () => {
    const regs = [reg('e1', { checked_member_ids: ['x'] }), reg('e2', { checked_member_ids: ['y'] })]
    expect(noShowRate({ events: [ev('e1', { race_date: TODAY }), ev('e2', { race_date: '2026-11-01' })], registrations: regs }).rows).toEqual([])
  })
  it('counts an entry with no roster rows as one person, in on any check-in', () => {
    const r = reg('e1', { seats: [{ id: null, contact_id: 'c1', key: 'c:c1' }], checked_member_ids: [null] })
    expect(noShowRate({ events: [ev('e1')], registrations: [r] }).rows[0]).toMatchObject({ booked: 1, checked_in: 1, no_show_pct: 0 })
  })
})

describe('5. repeat attendees', () => {
  it('counts the period\'s people by how many events they have ever booked', () => {
    const history = [
      reg('e5', { seats: [seat('a'), seat('b'), seat('c')] }),
      reg('e4', { seats: [seat('a'), seat('b')] }),
      reg('e3', { seats: [seat('a'), seat('b')] }),
      reg('e2', { seats: [seat('a')] }),
      reg('e1', { seats: [seat('a')] }),
      reg('e1', { seats: [seat('a')] }), // the same event twice is one event
      reg('e1', { seats: [seat('c')], status: 'cancelled' }),
      reg('e1', { seats: [seat('z')] }), // not in the period
    ]
    expect(repeatAttendees({ events: [ev('e5')], history })).toEqual({ people: 3, two_plus: 2, three_plus: 2, five_plus: 1, unidentified: 0 })
  })
  it('counts several seats booked with one email as one person', () => {
    const shared = { contact_id: null, key: 'e:family@example.test' }
    const r = reg('e1', { seats: [{ id: 'm1', ...shared }, { id: 'm2', ...shared }, { id: 'm3', ...shared }] })
    expect(repeatAttendees({ events: [ev('e1')], history: [r] })).toEqual({ people: 1, two_plus: 0, three_plus: 0, five_plus: 0, unidentified: 0 })
  })
  it('reports seats it cannot tell apart instead of guessing', () => {
    const r = reg('e1', { heads: 3, seats: [seat('a'), { id: 'm', contact_id: null, key: null }] })
    expect(repeatAttendees({ events: [ev('e1')], history: [r] })).toMatchObject({ people: 1, unidentified: 2 })
  })
})

describe('6. event-to-member', () => {
  const history = [
    reg('e1', { registered_at: '2026-09-01T10:00:00Z', seats: [seat('new-member'), seat('new-lead'), seat('old-member')] }),
    reg('e0', { registered_at: '2026-03-01T10:00:00Z', seats: [seat('earlier')], status: 'cancelled' }),
    reg('e1', { registered_at: '2026-09-02T10:00:00Z', seats: [seat('earlier'), { id: 'm', contact_id: null, key: 'e:x@example.test' }] }),
  ]
  const createdAt = new Map([
    ['new-member', '2026-09-01T10:00:02Z'], // made just after the entry (a teammate)
    ['new-lead', '2026-09-01T09:59:58Z'], // made just before it (the lead)
    ['old-member', '2025-01-01T00:00:00Z'], // already known when they booked
    ['earlier', '2026-03-01T10:00:00Z'], // made by an EARLIER event booking
  ])
  it('counts contacts an event booking created, and how many are members today', () => {
    const out = eventToMember({ events: [ev('e1')], history, createdAt, memberIds: new Set(['new-member', 'old-member']) })
    expect(out).toEqual({ known: true, people: 4, brought_in: 3, members_now: 1, pct: 33.3, no_contact: 1 })
  })
  it('is unknown when the membership or the contacts read failed, never "not a member"', () => {
    expect(eventToMember({ events: [ev('e1')], history, createdAt, memberIds: null })).toEqual({ known: false })
    expect(eventToMember({ events: [ev('e1')], history, createdAt: null, memberIds: new Set() })).toEqual({ known: false })
  })
  it('does not count someone added to a team later, whose contact something else made in between', () => {
    // The team registered in March. This person's contact was made in May by
    // another path, and they are on that team's roster now.
    const team = reg('e1', { registered_at: '2026-03-01T10:00:00Z', seats: [seat('captain'), seat('added-later')] })
    const made = new Map([['captain', '2026-03-01T09:59:59Z'], ['added-later', '2026-05-12T14:00:00Z']])
    const out = eventToMember({ events: [ev('e1')], history: [team], createdAt: made, memberIds: new Set(['added-later', 'captain']) })
    expect(out).toMatchObject({ known: true, people: 2, brought_in: 1, members_now: 1, pct: 100 })
  })
  it('holds the window on both sides, to the minute', () => {
    const r = reg('e1', { registered_at: '2026-03-01T10:00:00Z', seats: [seat('early'), seat('before'), seat('after'), seat('late')] })
    const made = new Map([['early', '2026-03-01T09:49:59Z'], ['before', '2026-03-01T09:50:00Z'], ['after', '2026-03-01T10:10:00Z'], ['late', '2026-03-01T10:10:01Z']])
    expect(eventToMember({ events: [ev('e1')], history: [r], createdAt: made, memberIds: new Set() }).brought_in).toBe(2)
  })
  it('has no percentage when nobody was brought in', () => {
    const out = eventToMember({ events: [ev('e1')], history, createdAt: new Map(), memberIds: new Set() })
    expect(out).toMatchObject({ known: true, brought_in: 0, pct: null })
  })
  it('asks for the contacts on the period\'s standing entries only', () => {
    expect(eventContactIds({ events: [ev('e1')], history }).sort()).toEqual(['earlier', 'new-lead', 'new-member', 'old-member'])
  })
})
