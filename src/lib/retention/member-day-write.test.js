// RETAIN.2 — writing one studio's daily member record, through the real Glofox adapter.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

vi.mock('./member-changes.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, diffMemberDays: vi.fn(actual.diffMemberDays) }
})

import { logError } from '@/lib/log'
import { diffMemberDays } from './member-changes.js'
import { DEFAULT_TZ } from '@/lib/location-time'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { loadCancelRequests, shapeMemberDayRows, sinceCarry, writeMemberDay } from './member-day-write.js'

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

  describe('member_since carries across a one-day gap', () => {
    const days = ['2026-12-08', '2026-12-09', '2026-12-10']
    const stored = (presence) => ({
      member_days: days.flatMap((d, i) => [dayRow('c2', d), ...(presence[i] === 'P' ? [dayRow('c1', d)] : [])]),
      member_day_runs: days.map((d) => run(d)),
    })

    it('present, present, absent, present keeps the first day\'s inexact start', async () => {
      const db = world(stored('PPA'))
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok' })
      expect(row(db, 'c1')).toMatchObject({ member_since: '2026-08-01', member_since_exact: false })
    })

    it('absent two ok days running starts again on the day they are back', async () => {
      const db = world(stored('PAA'))
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok' })
      expect(row(db, 'c1')).toMatchObject({ member_since: DAY, member_since_exact: false })
    })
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

  describe('the run row marks the day unfinished while it is written', () => {
    // Records the day's run row at the moment the first member_days write runs.
    const spyOnFirstWrite = (db) => {
      const seen = []
      db.errors.member_days = { upsert: () => { seen.push({ ...db.tables.member_day_runs.find((r) => r.day === DAY) }); return undefined } }
      return seen
    }

    it('on a first write the day is failed / write not finished when the first row is written', async () => {
      const db = world()
      const seen = spyOnFirstWrite(db)
      await writeMemberDay(db, STUDIO, { day: DAY })
      expect(seen[0]).toMatchObject({ status: 'failed', error: 'write not finished', members: null, with_unknown: null, unrecognised: null })
    })

    it('on a re-run of an ok day the ok row is replaced by the mark before the first row is written', async () => {
      const db = world({ member_days: [dayRow('c1', DAY), dayRow('c2', DAY)], member_day_runs: [run(DAY)] })
      const seen = spyOnFirstWrite(db)
      await writeMemberDay(db, STUDIO, { day: DAY })
      expect(seen[0]).toMatchObject({ status: 'failed', error: 'write not finished' })
    })

    it('a successful run ends ok with no error', async () => {
      const db = world()
      await writeMemberDay(db, STUDIO, { day: DAY })
      expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: DAY, status: 'ok', error: null, members: 2 })])
    })

    it('the ok row is written after the member_changes writes', async () => {
      const db = world({ member_days: [dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')], member_day_runs: [run('2026-12-10')] })
      await writeMemberDay(db, STUDIO, { day: DAY })
      const writes = db.calls.filter((c) => ['upsert', 'delete', 'insert'].includes(c.op)).map((c) => `${c.table}:${c.op}`)
      expect(writes[writes.length - 1]).toBe('member_day_runs:upsert')
      expect(writes.lastIndexOf('member_changes:delete')).toBeLessThan(writes.length - 1)
    })

    it('a failing member_changes write on a re-run of an ok day leaves the day failed / write failed', async () => {
      const db = world(
        { member_days: [dayRow('c1', DAY), dayRow('c2', DAY)], member_day_runs: [run(DAY)] },
        { member_changes: { delete: { message: 'boom' } } },
      )
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toEqual({ status: 'failed' })
      expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: DAY, status: 'failed', error: 'write failed' })])
    })

    it('a failing mark write is a write failure and nothing is written to member_days', async () => {
      const db = world({}, { member_day_runs: { upsert: { message: 'boom' } } })
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toEqual({ status: 'failed' })
      expect(db.tables.member_day_runs).toEqual([])
      expect(db.tables.member_days).toEqual([])
    })
  })

  describe('it never throws', () => {
    it('a day that is not a date answers failed and writes no member rows or changes', async () => {
      const db = world({ member_day_runs: [run('2026-12-10')] })
      await expect(writeMemberDay(db, STUDIO, { day: 'not-a-day' })).resolves.toEqual({ status: 'failed' })
      expect(db.tables.member_days).toEqual([])
      expect(db.tables.member_changes).toEqual([])
      expect(logError).toHaveBeenCalledWith('member-days', 'read failed', expect.objectContaining({ location_id: LOC }))
    })

    it('a throw while the changes are worked out answers failed, writes no member rows, and leaves an ok run alone', async () => {
      const db = world({ member_days: [dayRow('c1', '2026-12-10')], member_day_runs: [run('2026-12-10'), run(DAY)] })
      vi.mocked(diffMemberDays).mockImplementationOnce(() => { throw new Error('diff boom') })
      await expect(writeMemberDay(db, STUDIO, { day: DAY })).resolves.toEqual({ status: 'failed' })
      expect(db.tables.member_days).toHaveLength(1)
      expect(db.tables.member_changes).toEqual([])
      expect(db.tables.member_day_runs.find((r) => r.day === DAY)).toMatchObject({ status: 'ok' })
      expect(logError).toHaveBeenCalledWith('member-days', 'read failed', expect.objectContaining({ error: 'diff boom' }))
    })

    it('a time that is not a time, with no day, answers failed and writes nothing', async () => {
      const db = world()
      await expect(writeMemberDay(db, STUDIO, { nowMs: NaN })).resolves.toEqual({ status: 'failed' })
      expect(db.calls.filter((c) => c.op !== 'select')).toEqual([])
      expect(db.tables.member_day_runs).toEqual([])
      expect(logError).toHaveBeenCalledWith('member-days', 'day not worked out', expect.objectContaining({ location_id: LOC }))
    })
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

  describe('a failed day\'s changes are removed by the next good run', () => {
    const change = (id, contact_id, occurred_on, kind, run_day) => ({ id, location_id: LOC, contact_id, occurred_on, kind, run_day })
    const failedDay = (day) => run(day, { status: 'failed', members: null, with_unknown: null, unrecognised: null, error: 'write failed' })

    it('a change left behind by a failed day is not written twice', async () => {
      const db = world({
        contacts: [member('c1', { glofox_membership_state: 'paused' }), member('c2')],
        member_days: [dayRow('c1', '2026-12-09'), dayRow('c2', '2026-12-09')],
        member_day_runs: [run('2026-12-09'), failedDay('2026-12-10')],
        member_changes: [change('x1', 'c1', '2026-12-10', 'paused', '2026-12-10')],
      })
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok' })
      const paused = db.tables.member_changes.filter((c) => c.contact_id === 'c1' && c.kind === 'paused')
      expect(paused).toEqual([expect.objectContaining({ occurred_on: DAY, run_day: DAY })])
    })

    it('a change whose run day is the last ok day or earlier is kept untouched', async () => {
      const kept = [change('x1', 'c2', '2026-12-08', 'behind', '2026-12-08'), change('x2', 'c2', '2026-12-09', 'cleared', '2026-12-09')]
      const db = world({
        member_days: ['2026-12-08', '2026-12-09'].flatMap((d) => [dayRow('c1', d), dayRow('c2', d)]),
        member_day_runs: [run('2026-12-08'), run('2026-12-09'), failedDay('2026-12-10')],
        member_changes: kept.map((c) => ({ ...c })),
      })
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok' })
      expect(db.tables.member_changes).toEqual(kept)
    })

    it('a change already stored under an earlier ok run day keeps that run day', async () => {
      const db = world({
        member_days: [dayRow('c2', '2026-12-09'), dayRow('c1', '2026-12-10'), dayRow('c2', '2026-12-10')],
        member_day_runs: [run('2026-12-09'), run('2026-12-10')],
        member_changes: [change('x1', 'c1', '2026-12-10', 'joined', '2026-12-10')],
      })
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok', changes: 1 })
      expect(db.tables.member_changes).toEqual([change('x1', 'c1', '2026-12-10', 'joined', '2026-12-10')])
    })
  })

  describe('joins and leaves look back over the earlier ok days', () => {
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
    const stored = (presence) => ({
      member_days: days.flatMap((d, i) => [dayRow('c2', d), ...(presence[i] === 'P' ? [dayRow('c1', d)] : [])]),
      member_day_runs: days.map((d) => run(d)),
    })

    it('gone one day and back the next is no join', async () => {
      const db = world(stored('PPAP'))
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok' })
      expect(db.tables.member_changes.filter((c) => c.contact_id === 'c1' && ['joined', 'left'].includes(c.kind))).toEqual([])
    })

    it('seen one day only is no leave', async () => {
      const db = world({ ...stored('AAPA'), contacts: [member('c2')], contact_studios: [studioRow('c2')], glofox_plan_purchases: [purchase('c2')] })
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok' })
      expect(db.tables.member_changes.filter((c) => c.contact_id === 'c1' && ['joined', 'left'].includes(c.kind))).toEqual([])
    })

    it('reads every earlier row when the ok days hold more than 1,000', async () => {
      const ids = Array.from({ length: 600 }, (_, i) => `m${String(i).padStart(4, '0')}`)
      const db = world({
        contacts: ids.map((id) => member(id)),
        contact_studios: ids.map(studioRow),
        glofox_plan_purchases: ids.map(purchase),
        member_days: ['2026-12-09', '2026-12-10'].flatMap((d) => ids.map((id) => dayRow(id, d))),
        member_day_runs: [run('2026-12-09'), run('2026-12-10')],
      })
      expect(await writeMemberDay(db, STUDIO, { day: DAY })).toMatchObject({ status: 'ok', members: 600 })
      expect(db.tables.member_changes.filter((c) => ['joined', 'left'].includes(c.kind))).toEqual([])
      // Every member's start carries from the earlier day, which only a whole read finds.
      expect(db.tables.member_days.filter((r) => r.day === DAY && r.member_since !== '2026-08-01')).toEqual([])
    })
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
  }, 20000)

  it('a studio with no timezone uses the default zone for its day', async () => {
    const db = world({ contacts: [], contact_studios: [], glofox_plan_purchases: [] })
    // 23:30 UTC on 1 July is 00:30 on 2 July in Dublin
    const out = await writeMemberDay(db, { ...STUDIO, timezone: null }, { nowMs: Date.parse('2026-07-01T23:30:00Z') })
    expect(out).toMatchObject({ status: 'ok', members: 0 })
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: '2026-07-02' })])
  })
})

describe('loadCancelRequests', () => {
  const req = (id, contact_id, status, created_at, over = {}) => ({ id, location_id: LOC, contact_id, kind: 'cancellation', status, created_at, ...over })
  const load = (rows) => loadCancelRequests(world({ agent_membership_requests: rows }), LOC, { zone: DEFAULT_TZ })

  it('reads the studio day of the request in the studio zone, and throws on a failed read', async () => {
    expect((await load([req('r1', 'c1', 'pending', '2026-06-30T23:30:00Z')])).get('c1')).toBe('2026-07-01')
    const failing = world({}, { agent_membership_requests: { select: { message: 'boom' } } })
    await expect(loadCancelRequests(failing, LOC, { zone: DEFAULT_TZ })).rejects.toThrow('boom')
  })

  it('two open requests for one contact give the later date, whatever the read order', async () => {
    const out = await load([req('r1', 'c1', 'pending', '2026-12-06T10:00:00Z'), req('r2', 'c1', 'approved', '2026-12-01T10:00:00Z')])
    expect(out.get('c1')).toBe('2026-12-06')
  })

  it('a contact whose only request is approved is counted; a saved or other-kind request is not', async () => {
    const out = await load([
      req('r1', 'c1', 'approved', '2026-12-02T10:00:00Z'),
      req('r2', 'c2', 'saved', '2026-12-02T10:00:00Z'),
      req('r3', 'c3', 'pending', '2026-12-02T10:00:00Z', { kind: 'pause' }),
    ])
    expect([...out.keys()]).toEqual(['c1'])
  })

  it('a request at another studio for the same contact is not counted', async () => {
    const out = await load([req('r1', 'c1', 'pending', '2026-12-06T10:00:00Z', { location_id: 'loc-other' })])
    expect(out.size).toBe(0)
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

  describe('the cross-check uses the row\'s own contact\'s count only', () => {
    const at = (iso) => ({ starts_at: iso, status: 'BOOKED', attended: true })
    const linked = (counter) => input({
      bases: [{ ...base(counter), attendance_contact_ids: ['c1', 'c7'] }],
    })
    const fresh = { platform_counter_at: '2026-12-11T06:00:00Z' }

    it('own 0, linked account 4, platform 0: the counts stand', () => {
      const bookingsByContact = new Map([['c7', ['2026-11-20', '2026-11-25', '2026-12-02', '2026-12-08'].map((d) => at(`${d}T19:00:00Z`))]])
      const [r] = shapeMemberDayRows({ ...linked({ ...fresh, platform_attended_30d: 0 }), bookingsByContact })
      expect(r.attended_30d).toBe(4)
      expect(r.unknown).not.toContain('attended_30d')
    })

    it('own 0, linked 0, platform 4: the check trips and the four counts are unknown', () => {
      const [r] = shapeMemberDayRows(linked({ ...fresh, platform_attended_30d: 4 }))
      expect([r.attended_7d, r.attended_30d, r.attended_prev_30d, r.attended_90d]).toEqual([null, null, null, null])
      expect(r.unknown).toEqual(expect.arrayContaining(['attended_7d', 'attended_30d', 'attended_prev_30d', 'attended_90d']))
    })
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

describe('sinceCarry', () => {
  const r = (contact_id, member_since) => ({ contact_id, member_since, member_since_exact: false })

  it('takes the last ok day\'s row, else the row of the ok day before it', () => {
    const out = sinceCarry([r('a', '2026-12-10')], [r('a', '2026-08-01'), r('b', '2026-09-01')])
    expect(out.get('a')).toEqual(r('a', '2026-12-10'))
    expect(out.get('b')).toEqual(r('b', '2026-09-01'))
    expect(out.has('c')).toBe(false)
  })

  it('answers an empty map with no days to carry from', () => {
    expect(sinceCarry(null, null).size).toBe(0)
    expect(sinceCarry([r('a', '2026-12-10')], null).get('a')).toEqual(r('a', '2026-12-10'))
  })
})
