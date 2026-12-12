// RETAIN.2 — writing one studio's daily member record, through the real Glofox adapter.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { logError } from '@/lib/log'
import { DEFAULT_TZ } from '@/lib/location-time'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { loadCancelRequests, shapeMemberDayRows, writeMemberDay } from './member-day-write.js'

const LOC = 'loc-stillorgan'
const STUDIO = { id: LOC, timezone: DEFAULT_TZ, source: 'glofox' }
const DAY = '2026-12-11'

const member = (id, over = {}) => ({
  id, location_id: LOC, glofox_membership_status: 'member', glofox_membership_type: 'time',
  glofox_membership_state: 'active', glofox_membership_plan: 'Monthly', glofox_membership_price_cents: 9900,
  glofox_billing_interval: '1 month', glofox_membership_expiry: '2027-01-03T10:00:00Z',
  glofox_user_membership_id: `um-${id}`, total_attended_30d: null, glofox_synced_at: '2026-12-11T06:00:00Z',
  person_group_id: null, ...over,
})
const studioRow = (contact_id) => ({ contact_id, location_id: LOC, membership_status: 'inactive' })
const purchase = (id) => ({ id: `pp-${id}`, location_id: LOC, user_membership_id: `um-${id}`, glofox_membership_id: 'm-plan', plan_code: null, contract_end_at: null, contract_end_seen_at: '2026-12-01T00:00:00Z' })
const booking = (n, contact_id, startsAt) => ({ id: `b-${contact_id}-${n}`, location_id: LOC, contact_id, starts_at: startsAt, status: 'BOOKED', attended: true })
const classes = (contact_id, dates) => dates.map((d, i) => booking(i, contact_id, d))
const dayRow = (contact_id, day, over = {}) => ({
  location_id: LOC, contact_id, day, platform: 'glofox', standing: 'active', leaving_on: null, cancel_requested_on: null,
  member_since: '2026-08-01', member_since_exact: false, unknown: [], backfilled: false, ...over,
})
const run = (day, over = {}) => ({ location_id: LOC, day, status: 'ok', members: 2, with_unknown: 0, unrecognised: 0, backfilled: false, error: null, ran_at: `${day}T04:30:00Z`, ...over })

const world = (tables = {}, errors = {}) => createFakeDb({
  tables: {
    locations: [{ id: LOC, organization_id: 'org-1', membership_source: 'glofox', settings: {} }],
    contacts: [member('c1'), member('c2')],
    contact_studios: [studioRow('c1'), studioRow('c2')],
    glofox_plan_purchases: [purchase('c1'), purchase('c2')],
    membership_transitions: [],
    class_bookings: [],
    agent_membership_requests: [],
    person_groups: [],
    member_days: [],
    member_day_runs: [],
    member_changes: [],
    ...tables,
  },
  errors,
})
const row = (db, id, day = DAY) => db.tables.member_days.find((r) => r.contact_id === id && r.day === day)
const strip = (rows) => rows
  .map(({ created_at, ran_at, id, ...rest }) => rest) // eslint-disable-line no-unused-vars
  .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
const snapshot = (db) => ({ days: strip(db.tables.member_days), runs: strip(db.tables.member_day_runs), changes: strip(db.tables.member_changes) })

beforeEach(() => vi.mocked(logError).mockClear())

describe('writeMemberDay', () => {
  it('writes one row per member with attendance, and an ok run', async () => {
    const db = world({ class_bookings: classes('c1', ['2026-12-01T19:00:00Z', '2026-12-05T19:00:00Z', '2026-12-08T19:00:00Z']) })
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toMatchObject({ status: 'ok', members: 2, unrecognised: 0 })
    expect(row(db, 'c1')).toMatchObject({ day: DAY, platform: 'glofox', standing: 'active', attended_30d: 3, backfilled: false })
    expect(db.tables.member_days).toHaveLength(2)
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: DAY, status: 'ok', members: 2, error: null })])
  })

  it('a person training under a linked account is not shown as absent', async () => {
    const db = world({
      contacts: [member('c1', { person_group_id: 'g1' }), member('c2'), { id: 'c7', location_id: LOC, person_group_id: 'g1' }],
      person_groups: [{ id: 'g1', primary_contact_id: 'c1' }],
      class_bookings: classes('c7', ['2026-11-20T19:00:00Z', '2026-11-25T19:00:00Z', '2026-12-02T19:00:00Z', '2026-12-08T19:00:00Z']),
    })
    await writeMemberDay(db, STUDIO, { day: DAY })
    expect(row(db, 'c1').attended_30d).toBe(4)
    expect(row(db, 'c2').attended_30d).toBe(0)
    expect(row(db, 'c7')).toBeUndefined()
  })

  it('an open cancellation request sets cancel_requested_on; a saved one does not', async () => {
    const req = (id, contact_id, status, created_at, kind = 'cancellation') => ({ id, location_id: LOC, contact_id, kind, status, created_at })
    const db = world({
      agent_membership_requests: [
        req('r1', 'c1', 'pending', '2026-12-05T10:00:00Z'),
        req('r2', 'c2', 'saved', '2026-12-04T10:00:00Z'),
      ],
    })
    await writeMemberDay(db, STUDIO, { day: DAY })
    expect(row(db, 'c1').cancel_requested_on).toBe('2026-12-05')
    expect(row(db, 'c2').cancel_requested_on).toBeNull()
  })

  it('a request under a linked account counts for the person, and the latest of two open requests wins', async () => {
    const req = (id, contact_id, status, created_at) => ({ id, location_id: LOC, contact_id, kind: 'cancellation', status, created_at })
    const db = world({
      contacts: [member('c1', { person_group_id: 'g1' }), member('c2'), { id: 'c7', location_id: LOC, person_group_id: 'g1' }],
      person_groups: [{ id: 'g1', primary_contact_id: 'c1' }],
      agent_membership_requests: [
        req('r1', 'c1', 'approved', '2026-12-02T10:00:00Z'),
        req('r2', 'c7', 'pending', '2026-12-06T10:00:00Z'),
        { ...req('r3', 'c2', 'pending', '2026-12-07T10:00:00Z'), kind: 'pause' },
        { ...req('r4', 'c2', 'pending', '2026-12-07T10:00:00Z'), contact_id: null },
      ],
    })
    await writeMemberDay(db, STUDIO, { day: DAY })
    expect(row(db, 'c1').cancel_requested_on).toBe('2026-12-06')
    expect(row(db, 'c2').cancel_requested_on).toBeNull()
  })

  it('a failed read writes a failed run and nothing else', async () => {
    const db = world(
      {
        member_days: [dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')],
        member_day_runs: [run('2026-12-10')],
      },
      { glofox_plan_purchases: { select: { message: 'boom' } } },
    )
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toEqual({ status: 'failed' })
    expect(db.tables.member_days.filter((r) => r.day === DAY)).toEqual([])
    expect(db.tables.member_days.filter((r) => r.day === '2026-12-10')).toHaveLength(2)
    expect(db.tables.member_changes).toEqual([])
    expect(db.tables.member_day_runs.find((r) => r.day === DAY)).toMatchObject({ status: 'failed', error: 'read failed', members: null, with_unknown: null, unrecognised: null })
    expect(logError).toHaveBeenCalledWith('member-days', 'read failed', expect.objectContaining({ location_id: LOC, day: DAY }))
  })

  it('a failed read on a day that already holds an ok run leaves that run and its rows alone', async () => {
    const db = world(
      { member_days: [dayRow('c1', DAY), dayRow('c2', DAY)], member_day_runs: [run(DAY)] },
      { glofox_plan_purchases: { select: { message: 'boom' } } },
    )
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toEqual({ status: 'failed' })
    expect(db.tables.member_day_runs).toEqual([run(DAY)])
    expect(db.tables.member_days).toHaveLength(2)
  })

  it('the day after a failed day compares with the last ok day, so nobody left', async () => {
    const db = world({
      member_days: [dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')],
      member_day_runs: [run('2026-12-10'), run('2026-12-11', { status: 'failed', members: null, with_unknown: null, unrecognised: null, error: 'read failed' })],
    })
    const out = await writeMemberDay(db, STUDIO, { day: '2026-12-12' })
    expect(out.status).toBe('ok')
    expect(db.tables.member_changes.filter((c) => c.kind === 'left')).toEqual([])
  })

  it('writing the same day twice leaves the same rows and changes', async () => {
    const db = world({
      contacts: [member('c1'), member('c2', { glofox_membership_state: 'paused' })],
      member_days: [dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')],
      member_day_runs: [run('2026-12-10')],
      class_bookings: classes('c1', ['2026-12-01T19:00:00Z']),
    })
    await writeMemberDay(db, STUDIO, { day: DAY })
    const first = snapshot(db)
    expect(first.changes.length).toBeGreaterThan(0)
    await writeMemberDay(db, STUDIO, { day: DAY })
    expect(snapshot(db)).toEqual(first)
  })

  it('a member who has left since the first write is removed from that day on a re-run', async () => {
    const db = world()
    await writeMemberDay(db, STUDIO, { day: DAY })
    expect(db.tables.member_days).toHaveLength(2)
    db.tables.contacts.splice(1, 1)
    db.tables.contact_studios.splice(1, 1)
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toMatchObject({ status: 'ok', members: 1 })
    expect(db.tables.member_days.map((r) => r.contact_id)).toEqual(['c1'])
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ members: 1 })])
  })

  it('member_since carries from yesterday, and starts today (not exact) for a member with no start date and no earlier row', async () => {
    const db = world({
      contacts: [member('c1'), member('c2'), member('c3')],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c3')],
      glofox_plan_purchases: [purchase('c1'), purchase('c2'), purchase('c3')],
      membership_transitions: [{ id: 't2', contact_id: 'c2', location_id: LOC, kind: 'recurring_start', occurred_at: '2026-09-02T09:00:00Z' }],
      member_days: [dayRow('c1', '2026-12-10', { member_since: '2026-08-01', member_since_exact: false }), dayRow('c2', '2026-12-10')],
      member_day_runs: [run('2026-12-10')],
    })
    await writeMemberDay(db, STUDIO, { day: DAY })
    expect(row(db, 'c1')).toMatchObject({ member_since: '2026-08-01', member_since_exact: false })
    expect(row(db, 'c3')).toMatchObject({ member_since: DAY, member_since_exact: false })
    expect(row(db, 'c2')).toMatchObject({ member_since: '2026-09-02', member_since_exact: true })
  })

  it('a studio with no membership platform is skipped, and nothing is written', async () => {
    const db = world()
    expect(await writeMemberDay(db, { ...STUDIO, source: 'none' }, { day: DAY })).toEqual({ status: 'skipped' })
    expect(await writeMemberDay(db, { ...STUDIO, source: 'toString' }, { day: DAY })).toEqual({ status: 'skipped' })
    expect(db.tables.member_days).toEqual([])
    expect(db.tables.member_day_runs).toEqual([])
  })

  it('a failed write leaves a failed run saying so, and replaces an earlier ok run', async () => {
    const db = world(
      { member_day_runs: [run(DAY)] },
      { member_days: { upsert: { message: 'boom' } } },
    )
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toEqual({ status: 'failed' })
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: DAY, status: 'failed', error: 'write failed', members: null })])
    expect(logError).toHaveBeenCalledWith('member-days', 'write failed', expect.objectContaining({ location_id: LOC, day: DAY }))
  })

  it('the run row is written last: a failing run write leaves no ok row', async () => {
    const db = world({}, { member_day_runs: { upsert: { message: 'boom' } } })
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toEqual({ status: 'failed' })
    expect(db.tables.member_day_runs).toEqual([])
    expect(db.tables.member_days).toHaveLength(2)
  })

  it('a failed read on a day with no run row writes the failed row with null counts', async () => {
    const db = world({}, { person_groups: { select: { message: 'boom' } } })
    // person_groups is only read for a member in a group
    db.tables.contacts[0].person_group_id = 'g1'
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out).toEqual({ status: 'failed' })
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: DAY, status: 'failed', error: 'read failed', members: null, with_unknown: null, unrecognised: null })])
  })

  it('replaces only this day\'s changes on a re-run', async () => {
    const change = (id, contact_id, occurred_on, kind, run_day) => ({ id, location_id: LOC, contact_id, occurred_on, kind, run_day })
    const db = world({
      contacts: [member('c1', { glofox_membership_state: 'paused' }), member('c2')],
      member_days: [dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')],
      member_day_runs: [run('2026-12-10')],
      member_changes: [change('x1', 'c2', '2026-12-08', 'paused', '2026-12-10'), change('x2', 'c2', '2026-12-09', 'behind', DAY)],
    })
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out.changes).toBe(1)
    const ids = db.tables.member_changes.map((c) => c.id)
    expect(ids).toContain('x1')
    expect(ids).not.toContain('x2')
    expect(db.tables.member_changes.find((c) => c.kind === 'paused' && c.contact_id === 'c1')).toMatchObject({ run_day: DAY })
  })

  it('with no day before it, and then one ok day, standing changes still show', async () => {
    const db = world({
      contacts: [member('c1', { glofox_membership_state: 'locked' }), member('c2')],
      member_days: [dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')],
      member_day_runs: [run('2026-12-10')],
    })
    const out = await writeMemberDay(db, STUDIO, { day: DAY })
    expect(out.changes).toBe(1)
    expect(db.tables.member_changes).toEqual([expect.objectContaining({ contact_id: 'c1', kind: 'behind', run_day: DAY })])
  })

  it('with no earlier ok day there are no changes', async () => {
    const db = world()
    expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok', changes: 0 })
    expect(db.tables.member_changes).toEqual([])
  })

  it('writes and reads back more than 1,000 members', async () => {
    const ids = Array.from({ length: 1200 }, (_, i) => `m${String(i).padStart(4, '0')}`)
    const db = world({
      contacts: ids.map((id) => member(id)),
      contact_studios: ids.map(studioRow),
      glofox_plan_purchases: ids.map(purchase),
    })
    expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok', members: 1200 })
    expect(db.tables.member_days).toHaveLength(1200)
    // the last member leaves: only a paged read of the stored rows can find them
    db.tables.contacts.pop()
    db.tables.contact_studios.pop()
    expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok', members: 1199 })
    expect(db.tables.member_days).toHaveLength(1199)
    expect(db.tables.member_days.some((r) => r.contact_id === 'm1199')).toBe(false)
  })

  it('a studio with no timezone uses the default zone for its day', async () => {
    const db = world({ contacts: [], contact_studios: [], glofox_plan_purchases: [] })
    // 23:30 UTC on 1 July is 00:30 on 2 July in Dublin
    const out = await writeMemberDay(db, { ...STUDIO, timezone: null }, { nowMs: Date.parse('2026-07-01T23:30:00Z') })
    expect(out).toMatchObject({ status: 'ok', members: 0 })
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: '2026-07-02' })])
  })
})

describe('loadCancelRequests', () => {
  it('reads the studio day of the request in the studio zone, and throws on a failed read', async () => {
    const db = world({ agent_membership_requests: [{ id: 'r1', location_id: LOC, contact_id: 'c1', kind: 'cancellation', status: 'pending', created_at: '2026-06-30T23:30:00Z' }] })
    expect((await loadCancelRequests(db, LOC, { zone: DEFAULT_TZ })).get('c1')).toBe('2026-07-01')
    const failing = world({}, { agent_membership_requests: { select: { message: 'boom' } } })
    await expect(loadCancelRequests(failing, LOC, { zone: DEFAULT_TZ })).rejects.toThrow('boom')
  })
})

describe('shapeMemberDayRows', () => {
  const base = (over = {}) => ({
    contact_id: 'c1', standing: 'active', leaving_on: null, plan_name: 'Monthly', monthly_value_cents: 9900, cycle_months: 1,
    period_end: '2027-01-03', member_since: null, platform_attended_30d: null, platform_counter_at: null, person_group_id: null, unknown: [], ...over,
  })
  const input = (over = {}) => ({
    bases: [base()], bookingsByContact: new Map(), cancelRequests: new Map(), prevRowsByContact: new Map(),
    locationId: LOC, zone: DEFAULT_TZ, platform: 'glofox', day: DAY, ...over,
  })

  it('names unknown columns in the fixed order, then any other name, each once', () => {
    const [r] = shapeMemberDayRows(input({ bases: [base({ unknown: ['zzz', 'period_end', 'leaving_on', 'next_booking_on'] })], backfilled: true }))
    expect(r.unknown).toEqual(['leaving_on', 'period_end', 'next_booking_on', 'zzz'])
  })

  it('a backfilled day has next_booking_on unknown and runs no cross-check', () => {
    const bookings = new Map([['c1', [{ starts_at: '2026-12-05T19:00:00Z', status: 'BOOKED', attended: true }]]])
    const counter = { platform_attended_30d: 9, platform_counter_at: '2026-12-11T06:00:00Z' }
    const [done] = shapeMemberDayRows(input({ bases: [base(counter)], bookingsByContact: bookings, backfilled: true }))
    expect(done).toMatchObject({ backfilled: true, next_booking_on: null, attended_30d: 1 })
    expect(done.unknown).toContain('next_booking_on')
    const [live] = shapeMemberDayRows(input({ bases: [base(counter)], bookingsByContact: bookings }))
    expect(live.attended_30d).toBeNull()
    expect(live.unknown).toContain('attended_30d')
  })

  it('returns rows by ascending contact_id with exactly the table\'s columns, and changes nothing it was given', () => {
    const bases = [base({ contact_id: 'c9', unknown: ['period_end'] }), base({ contact_id: 'c2' })]
    const copy = JSON.parse(JSON.stringify(bases))
    const rows = shapeMemberDayRows(input({ bases }))
    expect(rows.map((r) => r.contact_id)).toEqual(['c2', 'c9'])
    expect(Object.keys(rows[0]).sort()).toEqual([
      'attended_30d', 'attended_7d', 'attended_90d', 'attended_prev_30d', 'backfilled', 'cancel_requested_on', 'contact_id', 'cycle_months', 'day',
      'last_attended_on', 'leaving_on', 'location_id', 'member_since', 'member_since_exact', 'monthly_value_cents', 'next_booking_on',
      'noshow_30d', 'period_end', 'plan_name', 'platform', 'standing', 'unknown',
    ])
    expect(bases).toEqual(copy)
  })
})
