// BIZBRIEF.1 — the weekly business brief's numbers, on the schema-checked fake
// database: a Glofox studio through the real seam readers, the windows, and
// "unknown is never zero".
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ source: 'glofox' }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/membership/state-for-page', () => ({
  membershipStateForPage: vi.fn(async () => ({ source: h.source, state: 'configured' })),
}))

import { createFakeDb } from '../../../../tests/helpers/fake-db.js'
import { loadBusinessMetrics, NoBusinessPlatformError } from './metrics.js'
import { glofoxMemberStanding, glofoxMemberWeekFlows } from '@/lib/membership/member-standing'

const id = (n) => `0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d${String(n).padStart(4, '0')}`
const LOC = id(2)
const OTHER = id(3)
const ZONE = 'Europe/Dublin'
const TODAY = '2031-07-14' // a Monday
const studio = { id: LOC, name: 'Glofox Studio' }
// Noon UTC on a day `n` days from today.
const at = (n) => new Date(Date.UTC(2031, 6, 14 + n, 12)).toISOString()
const day = (n) => new Date(Date.UTC(2031, 6, 14 + n)).toISOString().slice(0, 10)

const member = (n, state, over = {}) => ({
  id: id(100 + n), location_id: LOC, glofox_membership_status: 'member', glofox_membership_type: 'time', glofox_membership_state: state, ...over,
})
const move = (n, days, over) => ({ id: id(300 + n), contact_id: id(101), location_id: LOC, occurred_at: at(days), kind: 'other', ...over })
const snap = (days, over) => ({
  id: id(500 - days), location_id: LOC, snapshot_date: day(days), active_recurring: 0, class_packs: 0, paused: null, behind: null, ...over,
})

function seed(over = {}) {
  return createFakeDb({
    tables: {
      contacts: [
        member(1, 'active'), member(2, 'active'), member(3, 'active'),
        member(4, 'paused'), member(5, 'locked'), member(6, 'locked'),
        // Not counted: a pack holder, a lead, and another studio's member.
        member(7, 'active', { glofox_membership_type: 'num_classes' }),
        member(8, 'active', { glofox_membership_status: 'lead' }),
        member(9, 'active', { location_id: OTHER }),
      ],
      membership_transitions: [
        move(1, -2, { kind: 'recurring_start', new_state: 'active' }),
        move(2, -3, { kind: 'recurring_start', new_state: 'active' }),
        move(3, -1, { kind: 'recurring_cancel', prev_state: 'active' }),
        move(4, -4, { prev_state: 'active', new_state: 'paused' }),
        move(5, -4, { prev_state: null, new_state: 'paused' }),
        move(6, -5, { prev_state: 'paused', new_state: 'active' }),
        move(7, -6, { prev_state: 'active', new_state: 'locked' }),
        move(8, -6, { prev_state: 'locked', new_state: 'active' }),
        // Last week's.
        move(9, -9, { kind: 'recurring_start', new_state: 'active' }),
        move(10, -10, { prev_state: 'active', new_state: 'locked' }),
        // Today's own is next week's, and another studio's is not ours.
        move(11, 0, { kind: 'recurring_start', new_state: 'active' }),
        move(12, -2, { kind: 'recurring_start', new_state: 'active', location_id: OTHER }),
      ],
      membership_snapshots: [
        snap(-21, { active_recurring: 1 }), snap(-14, { active_recurring: 2 }),
        snap(-7, { active_recurring: 2, class_packs: 9, paused: 3, behind: 1 }),
        snap(0, { active_recurring: 3, class_packs: 10 }),
      ],
      class_bookings: [
        { id: id(700), location_id: LOC, starts_at: at(-1), attended: true },
        { id: id(701), location_id: LOC, starts_at: at(-2), attended: true },
        { id: id(702), location_id: LOC, starts_at: at(-2), attended: false },
        { id: id(703), location_id: LOC, starts_at: at(-8), attended: true },
        { id: id(704), location_id: OTHER, starts_at: at(-1), attended: true },
      ],
      class_occurrences: [
        { id: id(800), location_id: LOC, starts_at: at(-1), cancelled_at: null },
        { id: id(801), location_id: LOC, starts_at: at(-2), cancelled_at: at(-3) },
        { id: id(802), location_id: LOC, starts_at: at(-9), cancelled_at: null },
      ],
      // status is never null on the real table (mig 762: NOT NULL).
      trial_purchases: [
        { id: id(900), location_id: LOC, status: 'granted', paid_at: at(-3) },
        { id: id(901), location_id: LOC, status: 'awaiting_payment', paid_at: null },
        // TRIALHAND.1 — paid this week, then closed by a person as refunded:
        // the money went back, so it is not a trial bought (its paid_at stays).
        { id: id(902), location_id: LOC, status: 'refunded', paid_at: at(-2) },
        // Paid and still waiting on a person: bought, until someone says otherwise.
        { id: id(903), location_id: LOC, status: 'needs_review', paid_at: at(-10) },
      ],
      contact_studios: [
        { contact_id: id(101), location_id: LOC, first_seen_at: at(-2) },
        { contact_id: id(102), location_id: LOC, first_seen_at: at(-12) },
        { contact_id: id(103), location_id: LOC, first_seen_at: at(-40) },
      ],
      ...over.tables,
    },
    errors: over.errors,
  })
}
const load = (db = seed()) => loadBusinessMetrics(db, { studio, today: TODAY, zone: ZONE })

beforeEach(() => { vi.clearAllMocks(); h.source = 'glofox' })

describe('glofox member standing and flows', () => {
  it('counts recurring members by state at the one studio: active, paused, behind (locked)', async () => {
    expect(await glofoxMemberStanding(seed(), LOC)).toEqual({ active: 3, paused: 1, behind: 2 })
  })

  it('counts what moved in a half-open window; a move from no state into paused counts as a pause', async () => {
    const week = { fromIso: at(-7).replace('T12', 'T00'), toIso: at(0).replace('T12', 'T00') }
    expect(await glofoxMemberWeekFlows(seed(), LOC, week)).toEqual({
      joined: 2, cancelled: 1, pausesStarted: 2, pausesEnded: 1, newlyBehind: 1, cleared: 1,
    })
  })

  it('refuses a call with no window or no studio', async () => {
    await expect(glofoxMemberWeekFlows(seed(), LOC, {})).rejects.toThrow(/window/)
    await expect(glofoxMemberStanding(seed(), null)).rejects.toThrow(/location/)
  })
})

describe('loadBusinessMetrics', () => {
  it('answers this week (the seven days that end yesterday) against the week before', async () => {
    const out = await load()
    expect(out).toMatchObject({
      date: TODAY,
      studio: { id: LOC, name: 'Glofox Studio' },
      this_week: { from: day(-7), to: day(-1) },
      last_week: { from: day(-14), to: day(-8) },
      unknown_reads: [],
    })
    expect(out.members.active).toEqual({ now: 3, last_week: 2 })
    expect(out.members.paused).toEqual({ now: 1, last_week: 3 })
    expect(out.members.behind).toEqual({ now: 2, last_week: 1 })
    expect(out.members.pack_holders).toEqual({ now: 10, last_week: 9 })
    expect(out.members.trend).toEqual([
      { date: day(-21), active: 1 }, { date: day(-14), active: 2 }, { date: day(-7), active: 2 }, { date: TODAY, active: 3 },
    ])
    expect(out.members.joined).toEqual({ this_week: 2, last_week: 1 })
    expect(out.members.cancelled).toEqual({ this_week: 1, last_week: 0 })
    expect(out.members.newly_behind).toEqual({ this_week: 1, last_week: 1 })
    expect(out.activity).toEqual({
      class_visits: { this_week: 2, last_week: 1 },
      classes_run: { this_week: 1, last_week: 1 },
      trials_bought: { this_week: 1, last_week: 1 },
      new_contacts: { this_week: 1, last_week: 1 },
    })
  })

  it('carries no name, contact id or money', async () => {
    const text = JSON.stringify(await load())
    expect(text).not.toMatch(/contact_id|name":"(?!Glofox Studio)|cents|amount|email|phone/)
  })

  it('a snapshot from before mig 898 has no paused or behind: last week is unknown, never zero', async () => {
    const out = await load(seed({ tables: { membership_snapshots: [snap(-7, { active_recurring: 2 }), snap(0, { active_recurring: 3 })] } }))
    expect(out.members.paused).toEqual({ now: 1, last_week: null })
    expect(out.members.behind).toEqual({ now: 2, last_week: null })
    expect(out.unknown_reads).toEqual([])
  })

  it('no snapshot a week ago: every comparison is unknown and the trend has gaps', async () => {
    const out = await load(seed({ tables: { membership_snapshots: [] } }))
    expect(out.members.active).toEqual({ now: 3, last_week: null })
    expect(out.members.pack_holders).toEqual({ now: null, last_week: null })
    expect(out.members.trend.map((p) => p.active)).toEqual([null, null, null, 3])
  })

  it('a read that fails leaves its own numbers unknown, names itself, and the rest still answer', async () => {
    const out = await load(seed({ errors: { class_bookings: { select: { message: 'boom' } } } }))
    expect(out.activity.class_visits).toEqual({ this_week: null, last_week: null })
    expect(out.activity.classes_run).toEqual({ this_week: 1, last_week: 1 })
    expect(out.members.active.now).toBe(3)
    expect(out.unknown_reads).toEqual(['class_visits'])
  })

  it('a failed standing read falls back to tonight\'s snapshot for active and leaves paused and behind unknown', async () => {
    const out = await load(seed({ errors: { contacts: { select: { message: 'boom' } } } }))
    expect(out.members.active).toEqual({ now: 3, last_week: 2 })
    expect(out.members.paused.now).toBeNull()
    expect(out.members.behind.now).toBeNull()
    expect(out.unknown_reads).toContain('member_standing')
  })

  it('a studio on no membership platform has no numbers', async () => {
    h.source = 'none'
    await expect(load()).rejects.toBeInstanceOf(NoBusinessPlatformError)
  })

  it('an unreadable membership source throws: it is never read as "no platform"', async () => {
    h.source = null
    await expect(load()).rejects.toThrow(/could not be read/)
  })
})
