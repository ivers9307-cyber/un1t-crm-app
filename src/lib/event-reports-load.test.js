// EVENTREPORTS.1 — who may see the reports, which events they cover, and what
// a failed read does. The rules themselves are in event-reports.test.js.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { person, MASTER, ORG, LOC_A, LOC_B } from '../../tests/helpers/role-sweep-callers.js'
import { staffReportAccess, loadStaffReportScope, loadHostReportScope, buildEventReports, applyEventFilter } from './event-reports-load'

const OTHER_ORG = 'f1111111-0000-4000-8000-0000000000f1'
const LOC_X = 'c0000000-0000-4000-8000-00000000000c' // another organisation's studio
const ANCHOR = 'e0000000-0000-4000-8000-00000000000e' // a host's hidden anchor location
const HOST = '5e000000-0000-4000-8000-0000000000a1'
const HOST_2 = '5e000000-0000-4000-8000-0000000000a2'
const HOST_X = '5e000000-0000-4000-8000-0000000000a9'
const NOW = Date.parse('2026-10-10T12:00:00Z')

const event = (id, over = {}) => ({
  id, name: `Event ${id}`, race_date: '2026-10-01', kind: 'workshop', status: 'published', series_id: null, host_id: null,
  location_id: LOC_A, payment_currency: 'EUR', capacity: 10, capacity_mode: 'people', ...over,
})

function seed(extra = {}) {
  return {
    locations: [
      { id: LOC_A, organization_id: ORG, timezone: 'Europe/Dublin', membership_source: 'glofox' },
      { id: LOC_B, organization_id: ORG, timezone: 'Europe/Dublin', membership_source: 'un1t_online' },
      { id: ANCHOR, organization_id: ORG, timezone: 'Europe/Dublin', membership_source: null },
      { id: LOC_X, organization_id: OTHER_ORG, timezone: 'Europe/Dublin', membership_source: null },
    ],
    event_hosts: [
      { id: HOST, organization_id: ORG, name: 'Run Club' },
      { id: HOST_2, organization_id: ORG, name: 'Quiet Host' },
      { id: HOST_X, organization_id: OTHER_ORG, name: 'Elsewhere' },
    ],
    race_events: [
      event('own'),
      event('sister', { location_id: LOC_B }),
      event('hosted', { location_id: ANCHOR, host_id: HOST }),
      event('foreign', { location_id: LOC_X }),
      event('foreign-hosted', { location_id: LOC_X, host_id: HOST_X }),
    ],
    race_waves: [], teams: [], team_members: [], race_registrations: [], race_checkins: [], race_payments: [],
    contacts: [], contact_studios: [],
    ...extra,
  }
}

describe('staffReportAccess', () => {
  const at = (role, permissions = {}) => person({ [LOC_A]: { role, permissions } }, LOC_A)
  it('needs Manager+ and events at the active studio', () => {
    expect(staffReportAccess(null)).toEqual({ allowed: false })
    expect(staffReportAccess(at('staff', { races: true }))).toEqual({ allowed: false })
    expect(staffReportAccess(at('manager', { races: false }))).toEqual({ allowed: false })
    expect(staffReportAccess({ ...at('manager', { races: true }), activeLocation: null })).toEqual({ allowed: false })
    expect(staffReportAccess(at('manager', { races: true })).allowed).toBe(true)
  })
  it('judges the active studio, not a role held somewhere else', () => {
    const user = person({ [LOC_A]: { role: 'staff', permissions: { races: true } }, [LOC_B]: { role: 'owner', permissions: { races: true } } }, LOC_A)
    expect(staffReportAccess(user)).toEqual({ allowed: false })
  })
  it('adds hosts\' events for an admin role only, and the member report with Contacts only', () => {
    expect(staffReportAccess(at('head_coach', { races: true, contacts: false }))).toEqual({ allowed: true, studioId: LOC_A, hosted: false, money: false, members: false })
    expect(staffReportAccess(at('manager', { races: true, contacts: true }))).toEqual({ allowed: true, studioId: LOC_A, hosted: true, money: true, members: true })
    expect(staffReportAccess(at('owner', { races: true, contacts: false }))).toMatchObject({ hosted: true, money: true, members: false })
    expect(staffReportAccess(MASTER)).toMatchObject({ allowed: true, studioId: LOC_A, hosted: true, money: true })
  })
  it('keeps money from a head coach here who is an owner somewhere else', () => {
    const user = person({ [LOC_A]: { role: 'head_coach', permissions: { races: true } }, [LOC_B]: { role: 'owner', permissions: { races: true } } }, LOC_A)
    expect(staffReportAccess(user)).toMatchObject({ allowed: true, money: false, hosted: false })
  })
})

describe('loadStaffReportScope', () => {
  it('shows the studio\'s own events, with the organisation\'s as history only', async () => {
    const scope = await loadStaffReportScope(createFakeDb({ tables: seed() }), { studioId: LOC_A, hosted: false, nowMs: NOW })
    expect(scope.ok).toBe(true)
    expect(scope.visible.map((e) => e.id)).toEqual(['own'])
    expect(scope.history.map((e) => e.id).sort()).toEqual(['hosted', 'own', 'sister'])
    expect(scope.hosts).toEqual([])
    expect(scope.organizationId).toBe(ORG)
  })
  it('adds the organisation\'s hosts\' events for an admin, never another organisation\'s', async () => {
    const scope = await loadStaffReportScope(createFakeDb({ tables: seed() }), { studioId: LOC_A, hosted: true, nowMs: NOW })
    expect(scope.visible.map((e) => e.id).sort()).toEqual(['hosted', 'own'])
    expect(scope.hosts).toEqual([{ id: HOST, name: 'Run Club' }])
    expect(scope.history.some((e) => e.id.startsWith('foreign'))).toBe(false)
  })
  it('carries each event\'s capacity, currency and own studio day', async () => {
    const tables = seed({ race_waves: [{ id: 'w1', race_event_id: 'own', capacity: 12 }, { id: 'w2', race_event_id: 'own', capacity: 8 }] })
    const scope = await loadStaffReportScope(createFakeDb({ tables }), { studioId: LOC_A, nowMs: NOW })
    expect(scope.visible[0]).toMatchObject({ id: 'own', capacity: 20, capacity_mode: 'people', currency: 'EUR', today: '2026-10-10', zone: 'Europe/Dublin' })
  })
  it('is not ok when a read fails', async () => {
    const db = createFakeDb({ tables: seed(), errors: { race_events: { select: { message: 'boom' } } } })
    expect(await loadStaffReportScope(db, { studioId: LOC_A, nowMs: NOW })).toEqual({ ok: false })
  })
})

describe('loadHostReportScope', () => {
  it('reads the host\'s own events and nothing else', async () => {
    const scope = await loadHostReportScope(createFakeDb({ tables: seed() }), HOST, { nowMs: NOW })
    expect(scope.visible.map((e) => e.id)).toEqual(['hosted'])
    expect(scope.history).toEqual(scope.visible)
    expect(scope.organizationId).toBe(null)
    expect(await loadHostReportScope(createFakeDb({ tables: seed() }), null)).toEqual({ ok: false })
  })
})

describe('applyEventFilter', () => {
  const events = [{ id: 'a', host_id: null }, { id: 'b', host_id: HOST }]
  it('keeps the studio\'s own, one host\'s, or all', () => {
    expect(applyEventFilter(events, 'studio').map((e) => e.id)).toEqual(['a'])
    expect(applyEventFilter(events, HOST).map((e) => e.id)).toEqual(['b'])
    expect(applyEventFilter(events, 'all')).toHaveLength(2)
    expect(applyEventFilter(events, undefined)).toHaveLength(2)
  })
})

// One paid booking of two people on the studio's own event (one checked in),
// an abandoned checkout, a booking on the host's event by the same person,
// and a sister studio's booking by them too.
function booked() {
  return seed({
    teams: [{ id: 't1', size: 2 }, { id: 't2', size: 1 }, { id: 't3', size: 1 }],
    team_members: [
      { id: 'm1', team_id: 't1', contact_id: 'c1', email: 'one@example.test' },
      { id: 'm2', team_id: 't1', contact_id: 'c2', email: 'two@example.test' },
      { id: 'm3', team_id: 't2', contact_id: 'c1', email: 'one@example.test' },
      { id: 'm4', team_id: 't3', contact_id: 'c1', email: 'one@example.test' },
    ],
    race_registrations: [
      { id: 'r1', race_event_id: 'own', team_id: 't1', contact_id: 'c1', status: 'confirmed', registered_at: '2026-09-01T10:00:00Z', attribution: { source: 'instagram' }, looking_for_team: false },
      { id: 'r2', race_event_id: 'hosted', team_id: 't2', contact_id: 'c1', status: 'confirmed', registered_at: '2026-09-05T10:00:00Z', attribution: null, looking_for_team: false },
      { id: 'r3', race_event_id: 'sister', team_id: 't3', contact_id: 'c1', status: 'confirmed', registered_at: '2026-09-06T10:00:00Z', attribution: null, looking_for_team: false },
    ],
    race_checkins: [{ id: 'k1', race_registration_id: 'r1', team_member_id: 'm1' }],
    race_payments: [
      { id: 'p1', race_event_id: 'own', race_registration_id: 'r1', contact_id: 'c1', kind: 'entry', status: 'completed', amount_cents: 6000, currency: 'EUR', created_at: '2026-09-01T10:00:00Z' },
      { id: 'p2', race_event_id: 'own', race_registration_id: null, contact_id: 'c9', kind: 'entry', status: 'abandoned', amount_cents: 3000, currency: 'EUR', created_at: '2026-09-02T10:00:00Z' },
      { id: 'p3', race_event_id: 'hosted', race_registration_id: 'r2', contact_id: 'c1', kind: 'entry', status: 'completed', amount_cents: 2100, application_fee_cents: 100, net_to_host_cents: 2000, currency: 'EUR', created_at: '2026-09-05T10:00:00Z' },
      { id: 'p4', race_event_id: 'sister', race_registration_id: 'r3', contact_id: 'c1', kind: 'entry', status: 'completed', amount_cents: 9900, currency: 'EUR', created_at: '2026-09-06T10:00:00Z' },
    ],
    contacts: [
      { id: 'c1', organization_id: ORG, location_id: LOC_A, created_at: '2026-09-01T09:59:59Z', glofox_membership_type: 'time', glofox_membership_status: 'member' },
      { id: 'c2', organization_id: ORG, location_id: LOC_A, created_at: '2024-01-01T00:00:00Z' },
    ],
    contact_studios: [{ contact_id: 'c1', location_id: LOC_A, organization_id: ORG, membership_status: null }],
  })
}

describe('buildEventReports — staff', () => {
  it('makes the five reports from the studio\'s own events, with the organisation as repeat history', async () => {
    const db = createFakeDb({ tables: booked() })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: false, nowMs: NOW })
    const out = await buildEventReports(db, { scope, period: '90' })
    expect(out.event_count).toBe(1)
    expect(out.abandoned.total).toEqual({ count: 1, value_cents: 3000, currency: 'EUR' })
    expect(out.by_source.rows).toEqual([{ source: 'instagram', label: 'Instagram', bookings: 1, people: 2, revenue_cents: 6000 }])
    expect(out.sell_through.rows[0]).toMatchObject({ event_id: 'own', sold: 2, capacity: 10, pct: 20 })
    expect(out.no_show.total).toEqual({ events: 1, booked: 2, checked_in: 1, no_show_pct: 50 })
    // c1 is also on the host's event and the sister studio's: three events.
    expect(out.repeat).toEqual({ people: 2, two_plus: 1, three_plus: 1, five_plus: 0, unidentified: 0 })
    expect('members' in out).toBe(false)
    // The sister studio's money was never read.
    const payReads = db.calls.filter((c) => c.table === 'race_payments')
    expect(payReads.flatMap((c) => c.filters.filter((f) => f.column === 'race_event_id').flatMap((f) => f.value))).toEqual(['own'])
  })
  it('makes no money report and reads no payment for someone who may not see money', async () => {
    const db = createFakeDb({ tables: booked() })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: false, nowMs: NOW })
    const out = await buildEventReports(db, { scope, period: '90', money: false })
    expect('abandoned' in out).toBe(false)
    expect('by_source' in out).toBe(false)
    expect(db.calls.some((c) => c.table === 'race_payments')).toBe(false)
    expect(JSON.stringify(out)).not.toMatch(/cents|currency/)
    // The reports that carry no money are still made.
    expect(out.sell_through.rows[0]).toMatchObject({ sold: 2, pct: 20 })
    expect(out.no_show.total.no_show_pct).toBe(50)
    expect(out.repeat.people).toBe(2)
  })
  it('filters to the studio or to one host', async () => {
    const db = createFakeDb({ tables: booked() })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: true, nowMs: NOW })
    const all = await buildEventReports(db, { scope, period: '90' })
    expect(all.by_source.total).toEqual({ bookings: 2, people: 3, revenue_cents: 8000 })
    const host = await buildEventReports(db, { scope, filter: HOST, period: '90' })
    expect(host.by_source.total).toEqual({ bookings: 1, people: 1, revenue_cents: 2000 })
    const studio = await buildEventReports(db, { scope, filter: 'studio', period: '90' })
    expect(studio.by_source.total).toEqual({ bookings: 1, people: 2, revenue_cents: 6000 })
  })
  it('adds event-to-member only when asked, by the audience\'s member rule', async () => {
    const db = createFakeDb({ tables: booked() })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: false, nowMs: NOW })
    const out = await buildEventReports(db, { scope, period: '90', members: { studioId: LOC_A } })
    // c1's record was made by the booking and c1 is a member now; c2 was already known.
    expect(out.members).toEqual({ known: true, people: 2, brought_in: 1, members_now: 1, pct: 100, no_contact: 0 })
  })
  it('says membership is unknown when its read fails, and still gives the rest', async () => {
    const db = createFakeDb({ tables: booked(), errors: { contact_studios: { select: { message: 'boom' } } } })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: false, nowMs: NOW })
    const out = await buildEventReports(db, { scope, period: '90', members: { studioId: LOC_A } })
    expect(out.members).toEqual({ known: false })
    expect(out.repeat.people).toBe(2)
  })
  it('gives null, not a smaller number, for the reports a failed read fed', async () => {
    const db = createFakeDb({ tables: booked() })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: false, nowMs: NOW })
    const noPay = createFakeDb({ tables: booked(), errors: { race_payments: { select: { message: 'boom' } } } })
    const a = await buildEventReports(noPay, { scope, period: '90' })
    expect(a.abandoned).toBe(null)
    expect(a.by_source).toBe(null)
    expect(a.no_show.total.booked).toBe(2)
    const noRegs = createFakeDb({ tables: booked(), errors: { race_registrations: { select: { message: 'boom' } } } })
    const b = await buildEventReports(noRegs, { scope, period: '90', members: { studioId: LOC_A } })
    expect([b.abandoned, b.by_source, b.sell_through, b.no_show, b.repeat, b.members]).toEqual([null, null, null, null, null, null])
  })
  it('leaves a host\'s untouched draft out, and an event outside the period', async () => {
    const tables = booked()
    tables.race_events.push(event('draft', { status: 'draft' }), event('old', { race_date: '2025-01-01' }))
    const db = createFakeDb({ tables })
    const scope = await loadStaffReportScope(db, { studioId: LOC_A, hosted: false, nowMs: NOW })
    expect((await buildEventReports(db, { scope, period: '90' })).event_count).toBe(1)
    expect((await buildEventReports(db, { scope, period: 'all' })).event_count).toBe(2)
  })
})

describe('buildEventReports — host', () => {
  it('reads only the host\'s own events, and never makes the member report', async () => {
    const db = createFakeDb({ tables: booked() })
    const scope = await loadHostReportScope(db, HOST, { nowMs: NOW })
    const out = await buildEventReports(db, { scope, period: '90' })
    expect(out.by_source.total).toEqual({ bookings: 1, people: 1, revenue_cents: 2000 })
    // Their one person has booked one of THIS host's events: the studio's and
    // the sister studio's bookings are not the host's to count.
    expect(out.repeat).toEqual({ people: 1, two_plus: 0, three_plus: 0, five_plus: 0, unidentified: 0 })
    expect('members' in out).toBe(false)
    const touched = new Set(db.calls.map((c) => c.table))
    expect(touched.has('contacts')).toBe(false)
    expect(touched.has('contact_studios')).toBe(false)
    for (const c of db.calls.filter((x) => x.table === 'race_registrations' || x.table === 'race_payments')) {
      expect(c.filters.filter((f) => f.column === 'race_event_id').flatMap((f) => f.value)).toEqual(['hosted'])
    }
  })
})
