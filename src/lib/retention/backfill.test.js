// RETAIN.4 — rebuilding the daily member record for the days before the cron began.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { DEFAULT_TZ } from '@/lib/location-time'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { BACKFILL_START, backfillMemberDays, cancelRequestsOn, glofoxBasesOn, glofoxChainBroken, glofoxTripleAt, un1tBasesOn } from './backfill.js'

const ZONE = DEFAULT_TZ
const LOC = 'loc-stillorgan'
const STUDIO = { id: LOC, timezone: ZONE, source: 'glofox' }

const MEMBER = ['member', 'time', 'active']
const PAUSED = ['member', 'time', 'paused']
const GONE = ['lead', null, null]

const t = (at, prev, next) => ({ occurred_at: at, prev_status: prev[0], prev_type: prev[1], prev_state: prev[2], new_status: next[0], new_type: next[1], new_state: next[2] })

describe('glofoxTripleAt', () => {
  it('before a change the triple is that change\'s "before"', () => {
    const tr = [t('2026-09-10T08:00:00Z', ['member', 'time', 'active'], ['member', 'payg', 'active'])]
    expect(glofoxTripleAt('2026-09-01T00:00:00Z', { status: 'member', type: 'payg', state: 'active' }, tr)).toEqual({ status: 'member', type: 'time', state: 'active' })
    expect(glofoxTripleAt('2026-09-11T00:00:00Z', { status: 'member', type: 'payg', state: 'active' }, tr)).toEqual({ status: 'member', type: 'payg', state: 'active' })
  })

  it('takes the first change after the instant, whatever the order it is handed', () => {
    const tr = [t('2026-09-20T08:00:00Z', PAUSED, MEMBER), t('2026-09-10T08:00:00Z', MEMBER, PAUSED)]
    expect(glofoxTripleAt('2026-09-01T00:00:00Z', { status: 'member', type: 'time', state: 'active' }, tr)).toEqual({ status: 'member', type: 'time', state: 'active' })
    expect(glofoxTripleAt('2026-09-15T00:00:00Z', { status: 'member', type: 'time', state: 'active' }, tr)).toEqual({ status: 'member', type: 'time', state: 'paused' })
  })
})

describe('glofoxBasesOn', () => {
  const contact = (id, triple, over = {}) => ({
    id, glofox_membership_status: triple[0], glofox_membership_type: triple[1], glofox_membership_state: triple[2],
    glofox_membership_plan: 'Monthly', glofox_membership_price_cents: 9900, glofox_billing_interval: '1 month', person_group_id: null, ...over,
  })
  const input = {
    zone: ZONE,
    contacts: [
      contact('c1', MEMBER),
      contact('leaver', GONE, { glofox_membership_plan: null, glofox_membership_price_cents: null, glofox_billing_interval: null }),
      contact('pauser', MEMBER),
    ],
    transitionsByContact: new Map([
      ['c1', [{ ...t('2026-07-01T09:00:00Z', GONE, MEMBER), kind: 'recurring_start' }]],
      ['leaver', [{ ...t('2026-09-20T09:00:00Z', MEMBER, GONE), kind: 'recurring_cancel', price_cents: 27000, billing_interval: '3 months' }]],
      ['pauser', [t('2026-09-10T08:00:00Z', MEMBER, PAUSED), t('2026-09-20T08:00:00Z', PAUSED, MEMBER)]],
    ]),
  }

  it('someone who cancelled in September is a member on 1 Sep and not on 1 Oct', () => {
    expect(glofoxBasesOn('2026-09-01', input).map((b) => b.contact_id)).toContain('leaver')
    expect(glofoxBasesOn('2026-10-01', input).map((b) => b.contact_id)).not.toContain('leaver')
  })

  it('a past paused or locked state is the standing that day', () => {
    expect(glofoxBasesOn('2026-09-15', input).find((b) => b.contact_id === 'pauser').standing).toBe('paused')
    expect(glofoxBasesOn('2026-09-21', input).find((b) => b.contact_id === 'pauser').standing).toBe('active')
  })

  it('a past Glofox day does not claim an end date or a next charge', () => {
    expect(glofoxBasesOn('2026-09-01', input)[0].unknown).toEqual(expect.arrayContaining(['leaving_on', 'period_end']))
    expect(glofoxBasesOn('2026-09-01', input).every((b) => b.leaving_on === null && b.period_end === null)).toBe(true)
  })

  it('a current member keeps their plan; a leaver\'s plan is unknown and their price is the one on their last change', () => {
    const rows = glofoxBasesOn('2026-09-01', input)
    expect(rows.find((b) => b.contact_id === 'c1')).toMatchObject({ plan_name: 'Monthly', cycle_months: 1, monthly_value_cents: 9900 })
    const leaver = rows.find((b) => b.contact_id === 'leaver')
    expect(leaver).toMatchObject({ plan_name: null, cycle_months: 3, monthly_value_cents: 9000 })
    expect(leaver.unknown).toContain('plan_name')
  })

  it('member_since is the latest start on or before the day, else left to the carry', () => {
    const rows = glofoxBasesOn('2026-09-01', input)
    expect(rows.find((b) => b.contact_id === 'c1').member_since).toBe('2026-07-01')
    expect(rows.find((b) => b.contact_id === 'pauser').member_since).toBeNull()
  })

  it('a contact created already holding a membership has no row before the day their record was created', () => {
    const created = { ...input, contacts: [...input.contacts, contact('newbie', MEMBER, { created_at: '2026-09-05T10:00:00Z' })] }
    expect(glofoxBasesOn('2026-09-04', created).map((b) => b.contact_id)).not.toContain('newbie')
    expect(glofoxBasesOn('2026-09-05', created).map((b) => b.contact_id)).toContain('newbie')
  })

  it('before their start a member has no row', () => {
    expect(glofoxBasesOn('2026-06-30', input).map((b) => b.contact_id)).not.toContain('c1')
  })
})

describe('glofoxChainBroken', () => {
  const now = { status: 'member', type: 'time', state: 'active' }

  it('a history with no transitions, or one that chains to today\'s values, is not broken', () => {
    expect(glofoxChainBroken(now, [])).toBe(false)
    expect(glofoxChainBroken(now, [t('2026-09-20T08:00:00Z', PAUSED, MEMBER), t('2026-09-10T08:00:00Z', MEMBER, PAUSED)])).toBe(false)
  })

  it('a change whose "before" is not the last change\'s "after" is broken', () => {
    expect(glofoxChainBroken(now, [t('2026-09-10T08:00:00Z', MEMBER, PAUSED), t('2026-09-20T08:00:00Z', GONE, MEMBER)])).toBe(true)
  })

  it('a last change that is not today\'s values is broken', () => {
    expect(glofoxChainBroken(now, [t('2026-09-10T08:00:00Z', MEMBER, PAUSED)])).toBe(true)
  })
})

describe('un1tBasesOn', () => {
  const FRESH = '2026-12-10T04:30:00Z'
  const sub = (id, over = {}) => ({
    id, un1t_id: `un-${id}`, contact_id: 'u1', product_id: 'p-monthly', product_title: 'Monthly', status: 'active', price_cents: 12000,
    billing_interval: 'month', billing_interval_count: 1, paused_at: null, past_due_at: null,
    remote_created_at: '2026-10-20T09:00:00Z', remote_updated_at: '2026-10-20T09:00:00Z', synced_at: FRESH, ...over,
  })
  const un1tInput = {
    zone: ZONE,
    subscriptions: [
      // u1 paused on 10 Nov; the studio row calls them ended that day
      sub('s1', { status: 'paused', paused_at: '2026-11-10T09:00:00Z' }),
      // u2 cancelled; the studio row ended on 5 Nov, and the row was touched again later
      sub('s2', { contact_id: 'u2', status: 'canceled', remote_updated_at: '2026-11-20T08:00:00Z' }),
      // u3's row was not in the latest pull; last updated 20 Nov
      sub('s3', { contact_id: 'u3', remote_updated_at: '2026-11-20T10:00:00Z', synced_at: '2026-11-20T10:05:00Z' }),
      // u4 holds only a trial
      sub('s4', { contact_id: 'u4', product_id: 'p-trial' }),
      // u5 fell behind on 25 Nov, on a cheaper plan beside a dearer one
      sub('s5', { contact_id: 'u5', past_due_at: '2026-11-25T10:00:00Z', price_cents: 6000 }),
      sub('s6', { contact_id: 'u5', product_title: 'Unlimited', price_cents: 20000, remote_created_at: '2026-10-25T09:00:00Z' }),
    ],
    endedByContact: new Map([['u1', '2026-11-10T09:00:00Z'], ['u2', '2026-11-05T12:00:00Z']]),
    freshIds: new Set(['s1', 's2', 's4', 's5', 's6']),
    trialProductIds: new Set(['p-trial']),
    groupOf: new Map([['u5', 'g5']]),
  }
  const on = (day) => Object.fromEntries(un1tBasesOn(day, un1tInput).map((b) => [b.contact_id, b]))

  it('a past un1t.online day marks standing as not certain', () => {
    expect(un1tBasesOn('2026-11-01', un1tInput)[0].unknown).toContain('standing')
    expect(un1tBasesOn('2026-11-01', un1tInput)[0].unknown).toEqual(expect.arrayContaining(['leaving_on', 'period_end']))
  })

  it('a paused member whose studio row says ended is a member every day, paused from the pause day', () => {
    expect(on('2026-11-09').u1.standing).toBe('active')
    expect(on('2026-11-10').u1.standing).toBe('paused')
    expect(on('2026-12-09').u1.standing).toBe('paused')
  })

  it('a cancelled member stops on the day their membership ended', () => {
    expect(on('2026-11-04').u2).toBeDefined()
    expect(on('2026-11-05').u2).toBeUndefined()
  })

  it('a live row the latest pull did not see ends on the last pull that saw it', () => {
    expect(on('2026-11-19').u3).toBeDefined()
    expect(on('2026-11-20').u3).toBeUndefined()
  })

  describe('a subscription ends on its own date, never on a later one of the same person', () => {
    const own = (subscriptions, ended, fresh) => ({ ...un1tInput, subscriptions, endedByContact: new Map(ended), freshIds: new Set(fresh) })
    const member = (input, day, id) => un1tBasesOn(day, input).find((b) => b.contact_id === id)

    it('an older plan cancelled in September is not stretched to the newer plan\'s end in December', () => {
      const input = own([
        sub('a1', { contact_id: 'p1', status: 'canceled', remote_created_at: '2026-08-01T09:00:00Z', remote_updated_at: '2026-09-15T09:00:00Z' }),
        sub('a2', { contact_id: 'p1', status: 'canceled', remote_created_at: '2026-10-10T09:00:00Z', remote_updated_at: '2026-12-05T10:00:00Z' }),
      ], [['p1', '2026-12-05T10:00:00Z']], ['a1', 'a2'])
      expect(member(input, '2026-09-10', 'p1')).toMatchObject({ member_since: '2026-08-01' })
      expect(member(input, '2026-09-20', 'p1')).toBeUndefined()
      // the re-join starts a new run: its start is the covering subscription's, not the one they left
      expect(member(input, '2026-10-10', 'p1').member_since).toBe('2026-10-10')
      expect(member(input, '2026-12-04', 'p1')).toBeDefined()
      expect(member(input, '2026-12-06', 'p1')).toBeUndefined()
    })

    it('an older cancelled plan stays ended when the newer one is paused and the studio row ends at the pause', () => {
      const input = own([
        sub('b1', { contact_id: 'p2', status: 'canceled', remote_created_at: '2026-08-01T09:00:00Z', remote_updated_at: '2026-09-15T09:00:00Z' }),
        sub('b2', { contact_id: 'p2', status: 'paused', paused_at: '2026-11-10T09:00:00Z', remote_created_at: '2026-10-10T09:00:00Z' }),
      ], [['p2', '2026-11-10T09:00:00Z']], ['b1', 'b2'])
      expect(member(input, '2026-09-20', 'p2')).toBeUndefined()
      expect(member(input, '2026-10-20', 'p2').standing).toBe('active')
      expect(member(input, '2026-11-10', 'p2').standing).toBe('paused')
      expect(member(input, '2026-12-01', 'p2').standing).toBe('paused')
    })

    it('a live row the latest pull did not see ends on its last pull, not an older update; a cancelled one on its update', () => {
      const input = own([
        sub('c1', { contact_id: 'p3', remote_updated_at: '2026-10-25T09:00:00Z', synced_at: '2026-11-20T10:05:00Z' }),
        sub('c2', { contact_id: 'p4', status: 'canceled', remote_updated_at: '2026-10-25T09:00:00Z', synced_at: '2026-11-20T10:05:00Z' }),
      ], [], [])
      expect(member(input, '2026-11-19', 'p3')).toBeDefined()
      expect(member(input, '2026-11-20', 'p3')).toBeUndefined()
      expect(member(input, '2026-10-24', 'p4')).toBeDefined()
      expect(member(input, '2026-10-25', 'p4')).toBeUndefined()
    })
  })

  it('a trial is no membership, and nobody is a member before their subscription began', () => {
    expect(on('2026-11-01').u4).toBeUndefined()
    expect(on('2026-10-19')).toEqual({})
  })

  it('behind from the day it fell due; plan and value from the dearest covering subscription; start from the earliest', () => {
    expect(on('2026-11-24').u5).toMatchObject({ standing: 'active', plan_name: 'Unlimited', monthly_value_cents: 20000, member_since: '2026-10-20', person_group_id: 'g5' })
    expect(on('2026-11-25').u5.standing).toBe('behind')
    expect(on('2026-10-22').u5).toMatchObject({ plan_name: 'Monthly', member_since: '2026-10-20' })
  })
})

describe('cancelRequestsOn', () => {
  const req = (id, contact_id, status, created_at, decided_at = null) => ({ id, contact_id, status, created_at, decided_at })

  it('counts a request made on or before the day that is still open, or was decided after it; the latest date wins', () => {
    const out = cancelRequestsOn('2026-11-10', [
      req('r1', 'a', 'pending', '2026-11-01T10:00:00Z'),
      req('r2', 'a', 'approved', '2026-11-05T10:00:00Z', '2026-11-06T10:00:00Z'),
      req('r3', 'b', 'saved', '2026-11-02T10:00:00Z', '2026-11-12T10:00:00Z'),
      req('r4', 'c', 'saved', '2026-11-02T10:00:00Z', '2026-11-08T10:00:00Z'),
      req('r5', 'd', 'pending', '2026-11-11T10:00:00Z'),
      req('r6', null, 'pending', '2026-11-01T10:00:00Z'),
    ], ZONE)
    expect(Object.fromEntries(out)).toEqual({ a: '2026-11-05', b: '2026-11-02' })
  })
})

// ── The rebuild, through a fake database ────────────────────────────────────

const gContact = (id, triple = MEMBER, over = {}) => ({
  id, location_id: LOC, glofox_membership_status: triple[0], glofox_membership_type: triple[1], glofox_membership_state: triple[2],
  glofox_membership_plan: 'Monthly', glofox_membership_price_cents: 9900, glofox_billing_interval: '1 month', person_group_id: null, ...over,
})
const studioRow = (contact_id, over = {}) => ({ contact_id, location_id: LOC, kind: 'member', status: 'active', source: 'glofox', ...over })
const liveDayRow = (contact_id, day, over = {}) => ({
  location_id: LOC, contact_id, day, platform: 'glofox', standing: 'active', leaving_on: null, cancel_requested_on: null,
  member_since: day, member_since_exact: false, unknown: [], backfilled: false, ...over,
})
const liveRun = (day, over = {}) => ({ location_id: LOC, day, status: 'ok', members: 2, with_unknown: 0, unrecognised: 0, backfilled: false, error: null, ran_at: `${day}T04:37:00Z`, ...over })
const change = (id, contact_id, occurred_on, kind, run_day) => ({ id, location_id: LOC, contact_id, occurred_on, kind, run_day })
const cancelled = (id, at) => ({ id: `t-${id}`, contact_id: id, location_id: LOC, occurred_at: at, ...t(at, MEMBER, GONE), kind: 'recurring_cancel', price_cents: 9900, billing_interval: '1 month' })

const world = (tables = {}, errors = {}) => createFakeDb({
  tables: {
    locations: [{ id: LOC, membership_source: 'glofox', settings: {} }],
    contacts: [gContact('c1'), gContact('c2')],
    contact_studios: [studioRow('c1'), studioRow('c2')],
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
const liveDays = (days, ids) => days.flatMap((d) => ids.map((id) => liveDayRow(id, d)))
/** c4 held a membership on 9 and 10 Dec and cancelled in the evening of 10 Dec; the cron's 11 and 12 Dec hold c1 and c2. */
const leaverWorld = (tables = {}, errors = {}) => world({
  contacts: [gContact('c1'), gContact('c2'), gContact('c4', GONE)],
  contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c4')],
  membership_transitions: [cancelled('c4', '2026-12-10T20:00:00Z')],
  member_days: liveDays(['2026-12-11', '2026-12-12'], ['c1', 'c2']),
  member_day_runs: [liveRun('2026-12-11'), liveRun('2026-12-12')],
  ...tables,
}, errors)
const writes = (db) => db.calls.filter((c) => c.op !== 'select')
const strip = (rows) => rows
  .map(({ created_at, ran_at, id, ...rest }) => rest) // eslint-disable-line no-unused-vars
  .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
const snapshot = (db) => ({ days: strip(db.tables.member_days), runs: strip(db.tables.member_day_runs), changes: strip(db.tables.member_changes) })

describe('backfillMemberDays', () => {
  it('starts each platform\'s rebuild on its agreed day', () => {
    expect(BACKFILL_START).toEqual({ glofox: '2026-08-01', un1t_online: '2026-10-16' })
    expect(Object.isFrozen(BACKFILL_START)).toBe(true)
  })

  it('never overwrites a day the cron wrote', async () => {
    const db = world({ member_days: liveDays(['2026-12-11'], ['c1', 'c2']), member_day_runs: [liveRun('2026-12-11')] })
    const out = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-11', apply: true }) // 11 Dec has a live run
    expect(out).toMatchObject({ days: 2, skipped: 1 })
    expect(db.tables.member_days.filter((r) => r.day === '2026-12-11').every((r) => r.backfilled === false)).toBe(true)
    expect(db.tables.member_days.filter((r) => r.day === '2026-12-11')).toHaveLength(2)
  })

  it('writes each rebuilt day as the cron would, marked backfilled, with an ok run row', async () => {
    const db = world({ agent_membership_requests: [{ id: 'r1', location_id: LOC, contact_id: 'c1', kind: 'cancellation', status: 'pending', created_at: '2026-12-10T10:00:00Z' }] })
    const out = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    expect(out).toMatchObject({ days: 2, rows: 4, skipped: 0 })
    expect(db.tables.member_days).toHaveLength(4)
    expect(db.tables.member_days.every((r) => r.backfilled === true && r.platform === 'glofox' && r.unknown.includes('next_booking_on'))).toBe(true)
    expect(db.tables.member_days.find((r) => r.contact_id === 'c1' && r.day === '2026-12-09').cancel_requested_on).toBeNull()
    expect(db.tables.member_days.find((r) => r.contact_id === 'c1' && r.day === '2026-12-10').cancel_requested_on).toBe('2026-12-10')
    expect(strip(db.tables.member_day_runs)).toEqual([
      { location_id: LOC, day: '2026-12-09', status: 'ok', members: 2, with_unknown: 2, unrecognised: 0, backfilled: true, error: null },
      { location_id: LOC, day: '2026-12-10', status: 'ok', members: 2, with_unknown: 2, unrecognised: 0, backfilled: true, error: null },
    ])
  })

  it('a dry run writes nothing', async () => {
    const db = world()
    await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10' })
    expect(db.tables.member_days).toEqual([])
    expect(writes(db)).toEqual([])
  })

  it('a dry run counts what an apply writes', async () => {
    const dry = await backfillMemberDays(leaverWorld(), STUDIO, { from: '2026-12-09', to: '2026-12-10' })
    const db = leaverWorld()
    const applied = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    expect(dry).toEqual(applied)
    expect(applied.changes).toBe(db.tables.member_changes.length)
    expect(applied.changes).toBeGreaterThan(0)
    expect(applied).toMatchObject({
      from: '2026-12-09', to: '2026-12-10',
      changesByKind: { left: 1 }, unrecognised: 0, rowsPerDay: { min: 3, max: 3 }, checks: { chain_breaks: 0, cut_at_creation: 0 },
    })
    expect(applied.byDay).toEqual([
      { day: '2026-12-09', rows: 3, changes: 0, changesByKind: {} },
      { day: '2026-12-10', rows: 3, changes: 0, changesByKind: {} },
    ])
  })

  it('a contact created inside the range is a join, not a member back to the start, and is counted as cut', async () => {
    const db = world({
      contacts: [gContact('c1'), gContact('c2'), gContact('c7', MEMBER, { created_at: '2026-12-09T10:00:00Z' })],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c7')],
    })
    const out = await backfillMemberDays(db, STUDIO, { from: '2026-12-07', to: '2026-12-10', apply: true })
    expect(db.tables.member_days.filter((r) => r.contact_id === 'c7').map((r) => [r.day, r.member_since])).toEqual([['2026-12-09', '2026-12-09'], ['2026-12-10', '2026-12-09']])
    expect(db.tables.member_changes).toEqual([expect.objectContaining({ contact_id: 'c7', kind: 'joined', occurred_on: '2026-12-09', run_day: '2026-12-10' })])
    expect(out).toMatchObject({ changesByKind: { joined: 1 }, rowsPerDay: { min: 2, max: 3 }, checks: { chain_breaks: 0, cut_at_creation: 1 } })
  })

  it('counts the contacts whose history does not chain, and changes none of their rows for it', async () => {
    const db = world({ membership_transitions: [{ id: 't-c2', contact_id: 'c2', location_id: LOC, ...t('2026-11-01T08:00:00Z', GONE, PAUSED) }] })
    const out = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10' })
    expect(out.checks).toEqual({ chain_breaks: 1, cut_at_creation: 0 })
    expect(out.rows).toBe(4)
  })

  describe('refuses a day it cannot know, before reading anything', () => {
    const NOW = Date.parse('2026-12-12T12:00:00Z')
    const cases = [
      ['a to of today', { from: '2026-12-09', to: '2026-12-12' }, /today/],
      ['a to in the future', { from: '2026-12-09', to: '2027-01-05' }, /today/],
      ['a from before the platform\'s history', { from: '2026-07-31', to: '2026-12-10' }, /2026-08-01/],
      ['an impossible date', { from: '2026-12-09', to: '2026-13-45' }, /not a real day/],
      ['a from after the to', { from: '2026-12-10', to: '2026-12-09' }, /after/],
    ]
    for (const [name, range, message] of cases) {
      it(name, async () => {
        const db = world()
        await expect(backfillMemberDays(db, STUDIO, { ...range, nowMs: NOW })).rejects.toThrow(message)
        expect(db.calls).toEqual([])
      })
    }
  })

  it('a read of stored rows by day that reaches its cap throws, and nothing is written', async () => {
    const db = world({ member_days: liveDays(['2026-12-11', '2026-12-12'], ['c1', 'c2']), member_day_runs: [liveRun('2026-12-11'), liveRun('2026-12-12')] })
    await expect(backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true, limits: { dayChunk: 1, rowCap: 2 } })).rejects.toThrow('member_days read hit its row cap')
    expect(writes(db)).toEqual([])
  })

  it('someone in the rebuilt days and missing from the first two live days is recorded as leaving', async () => {
    // rebuilt 9 and 10 Dec hold c4; the cron's 11 and 12 Dec do not, and wrote no change for c4 at the time
    const db = leaverWorld()
    await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    expect(db.tables.member_changes).toContainEqual(expect.objectContaining({ contact_id: 'c4', kind: 'left', occurred_on: '2026-12-11', run_day: '2026-12-12' }))
  })

  it('re-works every live day whose look-back reaches a rebuilt day, and no later one', async () => {
    // c5 is in the rebuilt days, missing on the first live day and back from the second. With no
    // rebuilt days the cron read that as a join on the third live day; with them it is no join.
    const live = ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']
    const db = world({
      contacts: [gContact('c1'), gContact('c2'), gContact('c5')],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c5')],
      member_days: [...liveDays(live, ['c1', 'c2']), ...liveDays(live.slice(1), ['c5'])],
      member_day_runs: live.map((d) => liveRun(d)),
      member_changes: [change('x1', 'c5', '2026-12-12', 'joined', '2026-12-13'), change('x2', 'c2', '2026-12-17', 'paused', '2026-12-17')],
    })
    await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    expect(db.tables.member_changes.filter((c) => c.contact_id === 'c5')).toEqual([])
    // the seventh live day looks back over live days only, so the cron's change on it stands
    expect(db.tables.member_changes).toContainEqual(change('x2', 'c2', '2026-12-17', 'paused', '2026-12-17'))
  })

  it('the first rebuilt days look back over the ok days already held before them', async () => {
    const before = ['2026-12-07', '2026-12-08']
    const db = world({
      contacts: [gContact('c1'), gContact('c2'), gContact('c4', GONE)],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c4')],
      membership_transitions: [cancelled('c4', '2026-12-08T20:00:00Z')],
      member_days: liveDays(before, ['c1', 'c2', 'c4']).map((r) => ({ ...r, backfilled: true })),
      member_day_runs: before.map((d) => liveRun(d, { backfilled: true })),
    })
    await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    expect(db.tables.member_changes).toEqual([expect.objectContaining({ contact_id: 'c4', kind: 'left', occurred_on: '2026-12-09', run_day: '2026-12-10' })])
  })

  it('resets a live row\'s "since at least" date to the first day of the rebuilt run', async () => {
    const db = world({ member_days: liveDays(['2026-12-11', '2026-12-12'], ['c1', 'c2']), member_day_runs: [liveRun('2026-12-11'), liveRun('2026-12-12')] })
    const out = await backfillMemberDays(db, STUDIO, { apply: true }) // from 1 Aug to 10 Dec, the day before the first live run
    expect(out).toMatchObject({ days: 132, skipped: 0 })
    const liveRow = (id) => db.tables.member_days.find((r) => r.contact_id === id && r.day === '2026-12-12')
    expect(liveRow('c1')).toMatchObject({ member_since: '2026-08-01', member_since_exact: false })
    expect(liveRow('c1')).toMatchObject({ backfilled: false, standing: 'active' })
  })

  it('a live run is unbroken across one missing ok day and broken by two; an exact start is left alone', async () => {
    const live = ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']
    const exact = { member_since: '2026-09-02', member_since_exact: true }
    const db = world({
      contacts: [gContact('c1'), gContact('c2'), gContact('c3')],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c3')],
      member_days: [
        liveDayRow('c1', '2026-12-11'), liveDayRow('c1', '2026-12-13'), liveDayRow('c1', '2026-12-14', { member_since: '2026-12-13' }),
        liveDayRow('c2', '2026-12-11'), liveDayRow('c2', '2026-12-14'),
        ...live.map((d) => liveDayRow('c3', d, exact)),
      ],
      member_day_runs: live.map((d) => liveRun(d)),
    })
    await backfillMemberDays(db, STUDIO, { from: '2026-12-01', to: '2026-12-10', apply: true })
    const since = (id, day) => db.tables.member_days.find((r) => r.contact_id === id && r.day === day)
    for (const day of ['2026-12-11', '2026-12-13', '2026-12-14']) expect(since('c1', day)).toMatchObject({ member_since: '2026-12-01', member_since_exact: false })
    expect(since('c2', '2026-12-11')).toMatchObject({ member_since: '2026-12-01', member_since_exact: false })
    expect(since('c2', '2026-12-14')).toMatchObject({ member_since: '2026-12-14', member_since_exact: false })
    for (const day of live) expect(since('c3', day)).toMatchObject(exact)
    // live rows are updated in place, never upserted
    const liveWrites = db.calls.filter((c) => c.table === 'member_days' && c.op !== 'select' && c.filters.some((f) => f.column === 'day' && live.includes(f.value)))
    expect(liveWrites.map((c) => c.op)).toEqual(['update', 'update', 'update'])
  })

  it('a state Glofox no longer names is no row, and counted unrecognised for the day', async () => {
    const db = world({
      contacts: [gContact('c1'), gContact('c2'), gContact('cx')],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('cx')],
      membership_transitions: [{ id: 't-cx', contact_id: 'cx', location_id: LOC, ...t('2026-12-09T12:00:00Z', ['member', 'time', 'frozen'], MEMBER) }],
    })
    await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    const runOf = (day) => db.tables.member_day_runs.find((r) => r.day === day)
    expect(runOf('2026-12-09')).toMatchObject({ members: 2, unrecognised: 1 })
    expect(runOf('2026-12-10')).toMatchObject({ members: 3, unrecognised: 0 })
  })

  it('a rebuilt member missing for one day keeps their start; the carry is the writer\'s', async () => {
    const FROZEN = ['member', 'time', 'frozen']
    const db = world({
      contacts: [gContact('c1'), gContact('c2'), gContact('c6')],
      contact_studios: [studioRow('c1'), studioRow('c2'), studioRow('c6')],
      membership_transitions: [
        { id: 't-c6a', contact_id: 'c6', location_id: LOC, ...t('2026-12-08T12:00:00Z', MEMBER, FROZEN) },
        { id: 't-c6b', contact_id: 'c6', location_id: LOC, ...t('2026-12-09T12:00:00Z', FROZEN, MEMBER) },
      ],
    })
    await backfillMemberDays(db, STUDIO, { from: '2026-12-08', to: '2026-12-10', apply: true })
    const c6 = db.tables.member_days.filter((r) => r.contact_id === 'c6').map((r) => [r.day, r.member_since])
    expect(c6.sort()).toEqual([['2026-12-08', '2026-12-08'], ['2026-12-10', '2026-12-08']])
  })

  it('counts attendance across the days from one bookings read', async () => {
    const booking = (n, at) => ({ id: `b${n}`, location_id: LOC, contact_id: 'c1', starts_at: at, status: 'BOOKED', attended: true })
    const db = world({ class_bookings: [booking(1, '2026-12-01T19:00:00Z'), booking(2, '2026-12-09T19:00:00Z')] })
    await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    const row = (day) => db.tables.member_days.find((r) => r.contact_id === 'c1' && r.day === day)
    expect(row('2026-12-09')).toMatchObject({ attended_7d: 0, attended_30d: 1, last_attended_on: '2026-12-01' })
    expect(row('2026-12-10')).toMatchObject({ attended_7d: 1, attended_30d: 2, last_attended_on: '2026-12-09' })
    expect(db.calls.filter((c) => c.table === 'class_bookings')).toHaveLength(1)
  })

  it('a second run changes nothing', async () => {
    const db = leaverWorld()
    const first = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
    const after = snapshot(db)
    expect(await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })).toEqual(first)
    expect(snapshot(db)).toEqual(after)
  })

  it('a failed read writes nothing', async () => {
    for (const errors of [{ class_bookings: { select: { message: 'boom' } } }, { contact_studios: { select: { message: 'boom' } } }, { member_days: { select: { message: 'boom' } } }]) {
      const db = leaverWorld({}, errors)
      await expect(backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })).rejects.toThrow('boom')
      expect(writes(db)).toEqual([])
    }
  })

  it('a failed write throws and leaves the day it was on marked unfinished', async () => {
    const db = world({}, { member_changes: { delete: { message: 'boom' } } })
    await expect(backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })).rejects.toThrow('boom')
    expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: '2026-12-09', status: 'failed', error: 'write not finished', backfilled: true })])
  })

  it('reads and writes more than 1,000 rows across days', async () => {
    const ids = Array.from({ length: 600 }, (_, i) => `m${String(i).padStart(4, '0')}`)
    const db = world({ contacts: ids.map((id) => gContact(id)), contact_studios: ids.map((id) => studioRow(id)) })
    expect(await backfillMemberDays(db, STUDIO, { from: '2026-12-08', to: '2026-12-10', apply: true })).toMatchObject({ days: 3, rows: 1800, changes: 0 })
    expect(db.tables.member_days).toHaveLength(1800)
    // the last member's studio row goes: only a whole read of the stored rows finds theirs to remove
    db.tables.contact_studios.pop()
    expect(await backfillMemberDays(db, STUDIO, { from: '2026-12-08', to: '2026-12-10', apply: true })).toMatchObject({ rows: 1797 })
    expect(db.tables.member_days).toHaveLength(1797)
    expect(db.tables.member_days.some((r) => r.contact_id === 'm0599')).toBe(false)
  })

  it('with no live run the rebuild ends yesterday on the studio\'s clock', async () => {
    const db = world()
    const out = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', nowMs: Date.parse('2026-12-12T12:00:00Z') })
    expect(out.byDay.map((d) => d.day)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11'])
  })

  it('refuses a studio with no membership platform the record knows', async () => {
    await expect(backfillMemberDays(world(), { ...STUDIO, source: 'none' }, { from: '2026-12-09', to: '2026-12-10' })).rejects.toThrow()
  })

  describe('at a un1t.online studio', () => {
    const HATCH = 'loc-hatch'
    const FRESH = '2026-12-10T04:30:00Z'
    const sub = (id, contact_id, over = {}) => ({
      id, location_id: HATCH, un1t_id: `un-${id}`, contact_id, product_id: 'p-monthly', product_title: 'Monthly', status: 'active',
      price_cents: 12000, billing_interval: 'month', billing_interval_count: 1, remote_created_at: '2026-10-20T09:00:00Z',
      remote_updated_at: '2026-10-20T09:00:00Z', synced_at: FRESH, ...over,
    })
    const un1tWorld = () => createFakeDb({
      tables: {
        locations: [{ id: HATCH, membership_source: 'un1t_online', settings: { trial_products: [{ platform: 'un1t_online', product_id: 'p-trial' }] } }],
        contacts: [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }],
        contact_studios: [
          { contact_id: 'u1', location_id: HATCH, kind: 'member', status: 'ended', source: 'un1t_online', membership_ended_at: '2026-11-10T09:00:00Z' },
          { contact_id: 'u2', location_id: HATCH, kind: 'client', status: 'active', source: 'un1t_online', membership_ended_at: '2026-11-05T12:00:00Z' },
        ],
        un1t_subscriptions: [
          sub('s1', 'u1', { status: 'paused', paused_at: '2026-11-10T09:00:00Z' }),
          sub('s2', 'u2', { status: 'canceled', remote_updated_at: '2026-11-20T08:00:00Z' }),
          sub('s3', 'u3', { product_id: 'p-trial' }),
          sub('s4', null),
        ],
        class_bookings: [], agent_membership_requests: [], person_groups: [], member_days: [], member_day_runs: [], member_changes: [],
      },
    })

    it('rebuilds from the subscriptions, with standing named as not certain', async () => {
      const db = un1tWorld()
      const out = await backfillMemberDays(db, { id: HATCH, timezone: ZONE, source: 'un1t_online' }, { from: '2026-11-04', to: '2026-11-05', apply: true })
      expect(out).toMatchObject({ days: 2, rows: 3 })
      const ids = (day) => db.tables.member_days.filter((r) => r.day === day).map((r) => r.contact_id).sort()
      expect(ids('2026-11-04')).toEqual(['u1', 'u2'])
      expect(ids('2026-11-05')).toEqual(['u1'])
      expect(db.tables.member_days.every((r) => r.platform === 'un1t_online' && r.unknown.includes('standing'))).toBe(true)
      expect(db.tables.member_day_runs.map((r) => r.unrecognised)).toEqual([1, 1])
      expect(out).toMatchObject({ unrecognised: 2, checks: { chain_breaks: 0, cut_at_creation: 0 } })
    })
  })
})
