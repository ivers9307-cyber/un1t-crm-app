// RETAIN.2 — the Glofox read for the daily member record.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { DEFAULT_TZ } from '@/lib/location-time'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'
import { glofoxMemberDayRows, GLOFOX_STANDING } from './glofox-member-days'
import { glofoxReads } from './glofox'

const STILLORGAN = 'loc-stillorgan'
const HATCH = 'loc-hatch'
const ORG = 'org-1'
const opts = { day: '2026-12-11', zone: DEFAULT_TZ }

// A Glofox member as the member sync leaves the contact.
const member = (id, over = {}) => ({
  id, location_id: STILLORGAN, glofox_membership_status: 'member', glofox_membership_type: 'time',
  glofox_membership_state: 'active', glofox_membership_plan: 'Monthly', glofox_membership_price_cents: 9900,
  glofox_billing_interval: '1 month', glofox_membership_expiry: '2027-01-03T10:00:00Z',
  glofox_user_membership_id: `um-${id}`, total_attended_30d: 5, glofox_synced_at: '2026-12-11T06:00:00Z',
  person_group_id: null, ...over,
})
const studio = (contact_id, location_id = STILLORGAN) => ({ contact_id, location_id, membership_status: 'inactive' })
const purchase = (id, over = {}) => ({
  id: `pp-${id}`, location_id: STILLORGAN, user_membership_id: `um-${id}`, glofox_membership_id: 'm-plan',
  plan_code: null, contract_end_at: null, contract_end_seen_at: '2026-12-01T00:00:00Z', ...over,
})
const transition = (contact_id, kind, occurred_at, over = {}) => ({
  id: `tr-${contact_id}-${kind}-${occurred_at}`, contact_id, location_id: STILLORGAN, kind, occurred_at, ...over,
})

const world = (tables = {}, errors = {}) => createFakeDb({
  tables: {
    locations: [
      { id: STILLORGAN, organization_id: ORG, membership_source: 'glofox', settings: {} },
      { id: HATCH, organization_id: ORG, membership_source: 'un1t_online', settings: {} },
    ],
    contacts: [],
    contact_studios: [],
    glofox_plan_purchases: [],
    membership_transitions: [],
    ...tables,
  },
  errors,
})
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.contact_id, r]))

describe('glofoxMemberDayRows', () => {
  it('a member whose home studio is the sister studio holds a row here; a sister-studio member on this list does not', async () => {
    const db = world({
      contacts: [
        member('c1', { location_id: HATCH }),
        member('c2', { glofox_membership_status: 'lead', glofox_membership_type: null, glofox_membership_state: null }),
      ],
      contact_studios: [studio('c1'), studio('c2')],
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows.map((r) => r.contact_id)).toEqual(['c1'])
  })

  describe('its own filter on status and type', () => {
    // These contacts reach the read only through contact_studios.membership_status = 'active',
    // which currentMemberIds takes whatever the Glofox type or status is.
    const viaActiveStudioRow = (c) => ({ contacts: c, contact_studios: c.map((x) => ({ contact_id: x.id, location_id: STILLORGAN, membership_status: 'active' })) })

    it('a class pack holder with a member status holds no row and is not counted', async () => {
      const db = world(viaActiveStudioRow([member('c1', { glofox_membership_type: 'num_classes' })]))
      expect(await glofoxMemberDayRows(db, STILLORGAN, opts)).toEqual({ rows: [], unrecognised: 0 })
    })

    it('a time membership with a status outside the member statuses holds no row and is not counted', async () => {
      const db = world(viaActiveStudioRow([member('c1', { glofox_membership_status: 'trial_member' })]))
      expect(await glofoxMemberDayRows(db, STILLORGAN, opts)).toEqual({ rows: [], unrecognised: 0 })
    })

    it('with a real member beside them, only the member has a row', async () => {
      const db = world(viaActiveStudioRow([
        member('c1', { glofox_membership_type: 'num_classes' }),
        member('c2'),
        member('c3', { glofox_membership_status: 'trial_member' }),
      ]))
      const { rows, unrecognised } = await glofoxMemberDayRows(db, STILLORGAN, opts)
      expect(rows.map((r) => r.contact_id)).toEqual(['c2'])
      expect(unrecognised).toBe(0)
    })
  })

  it('maps the state to a standing, and counts a state it does not know', async () => {
    const db = world({
      contacts: [
        member('c1', { glofox_membership_state: 'active' }),
        member('c2', { glofox_membership_state: 'paused' }),
        member('c3', { glofox_membership_state: 'locked' }),
        member('c4', { glofox_membership_state: 'suspended' }),
      ],
      contact_studios: ['c1', 'c2', 'c3', 'c4'].map((c) => studio(c)),
    })
    const { rows, unrecognised } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows.map((r) => r.standing).sort()).toEqual(['active', 'behind', 'paused'])
    expect(unrecognised).toBe(1)
    expect(GLOFOX_STANDING).toEqual({ active: 'active', paused: 'paused', locked: 'behind' })
  })

  it('a null state is counted as unrecognised and holds no row', async () => {
    const db = world({
      contacts: [member('c1', { glofox_membership_state: null })],
      contact_studios: [studio('c1')],
    })
    const result = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(result).toEqual({ rows: [], unrecognised: 1 })
  })

  it('class pack and pay-as-you-go holders hold no row, and are not counted', async () => {
    const db = world({
      contacts: [
        member('c1', { glofox_membership_type: 'num_classes', glofox_membership_state: null }),
        member('c2', { glofox_membership_type: 'payg', glofox_membership_state: null }),
      ],
      contact_studios: [studio('c1'), studio('c2')],
    })
    const result = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(result).toEqual({ rows: [], unrecognised: 0 })
  })

  it('a member on a plan from the studio\'s Trial products list holds no row', async () => {
    const db = world({
      locations: [
        { id: STILLORGAN, organization_id: ORG, membership_source: 'glofox', settings: { trial_products: [{ platform: 'glofox', product_id: 'm-trial' }] } },
      ],
      contacts: [member('c1'), member('c2')],
      contact_studios: [studio('c1'), studio('c2')],
      glofox_plan_purchases: [purchase('c1', { glofox_membership_id: 'm-trial' }), purchase('c2')],
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows.map((r) => r.contact_id)).toEqual(['c2'])
  })

  it('a trial holder with an unknown state is not counted', async () => {
    const db = world({
      locations: [
        { id: STILLORGAN, organization_id: ORG, membership_source: 'glofox', settings: { trial_products: [{ platform: 'glofox', product_id: 'm-trial' }] } },
      ],
      contacts: [member('c1', { glofox_membership_state: 'suspended' })],
      contact_studios: [studio('c1')],
      glofox_plan_purchases: [purchase('c1', { glofox_membership_id: 'm-trial' })],
    })
    expect(await glofoxMemberDayRows(db, STILLORGAN, opts)).toEqual({ rows: [], unrecognised: 0 })
  })

  it('an entry with a plan_code matches only that code; an entry for another platform matches nothing', async () => {
    const db = world({
      locations: [
        {
          id: STILLORGAN, organization_id: ORG, membership_source: 'glofox',
          settings: { trial_products: [{ platform: 'glofox', product_id: 'm-multi', plan_code: 'p-trial' }, { platform: 'un1t_online', product_id: 'm-other' }] },
        },
      ],
      contacts: [member('c1'), member('c2'), member('c3')],
      contact_studios: [studio('c1'), studio('c2'), studio('c3')],
      glofox_plan_purchases: [
        purchase('c1', { glofox_membership_id: 'm-multi', plan_code: 'p-trial' }),
        purchase('c2', { glofox_membership_id: 'm-multi', plan_code: 'p-full' }),
        purchase('c3', { glofox_membership_id: 'm-other' }),
      ],
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows.map((r) => r.contact_id)).toEqual(['c2', 'c3'])
  })

  it('reads the end date, and says unknown when no event has been seen', async () => {
    const db = world({
      contacts: [member('c1'), member('c2'), member('c3'), member('c4')],
      contact_studios: ['c1', 'c2', 'c3', 'c4'].map((c) => studio(c)),
      glofox_plan_purchases: [
        purchase('c1', { contract_end_at: '2027-01-14T00:00:00Z' }),
        purchase('c2'),
        purchase('c4', { contract_end_at: null, contract_end_seen_at: null }),
      ],
    })
    const byContact = byId((await glofoxMemberDayRows(db, STILLORGAN, opts)).rows)
    expect(byContact.c1.leaving_on).toBe('2027-01-14')
    expect(byContact.c1.unknown).not.toContain('leaving_on')
    expect(byContact.c2).toMatchObject({ leaving_on: null })
    expect(byContact.c2.unknown).not.toContain('leaving_on')
    expect(byContact.c3.leaving_on).toBeNull()
    expect(byContact.c3.unknown).toContain('leaving_on')
    expect(byContact.c4.unknown).toContain('leaving_on')
  })

  it('a purchase row of another studio is not this member\'s', async () => {
    const db = world({
      contacts: [member('c1')],
      contact_studios: [studio('c1')],
      glofox_plan_purchases: [purchase('c1', { location_id: HATCH, contract_end_at: '2027-01-14T00:00:00Z' })],
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows[0].leaving_on).toBeNull()
    expect(rows[0].unknown).toContain('leaving_on')
  })

  it('a 3-month plan at 29700 cents is 9900 a month with a 3-month cycle; an unreadable interval is unknown', async () => {
    const db = world({
      contacts: [
        member('c1', { glofox_membership_price_cents: 29700, glofox_billing_interval: '3 months' }),
        member('c2', { glofox_billing_interval: null }),
        member('c3', { glofox_membership_price_cents: null }),
      ],
      contact_studios: ['c1', 'c2', 'c3'].map((c) => studio(c)),
    })
    const byContact = byId((await glofoxMemberDayRows(db, STILLORGAN, opts)).rows)
    expect(byContact.c1).toMatchObject({ cycle_months: 3, monthly_value_cents: 9900, period_end: '2027-01-03', plan_name: 'Monthly' })
    expect(byContact.c2).toMatchObject({ cycle_months: null, monthly_value_cents: null })
    expect(byContact.c3).toMatchObject({ cycle_months: 1, monthly_value_cents: null })
  })

  it('a null expiry names period_end as unknown', async () => {
    const db = world({
      contacts: [member('c1', { glofox_membership_expiry: null }), member('c2')],
      contact_studios: [studio('c1'), studio('c2')],
      glofox_plan_purchases: [purchase('c1', { contract_end_seen_at: null })],
    })
    const byContact = byId((await glofoxMemberDayRows(db, STILLORGAN, opts)).rows)
    expect(byContact.c1.period_end).toBeNull()
    expect(byContact.c1.unknown).toEqual(['leaving_on', 'period_end'])
    expect(byContact.c2.unknown).toEqual(['leaving_on'])
  })

  it('member_since is the latest recurring start with no cancel after it', async () => {
    const db = world({
      contacts: [member('c1'), member('c2'), member('c3'), member('c4'), member('c5')],
      contact_studios: ['c1', 'c2', 'c3', 'c4', 'c5'].map((c) => studio(c)),
      membership_transitions: [
        transition('c1', 'recurring_start', '2026-09-02T09:00:00Z'),
        // started, cancelled, started again: the second start counts
        transition('c3', 'recurring_start', '2026-03-01T09:00:00Z'),
        transition('c3', 'recurring_cancel', '2026-05-01T09:00:00Z'),
        transition('c3', 'recurring_start', '2026-07-15T09:00:00Z'),
        // a cancel after the latest start: no date
        transition('c4', 'recurring_start', '2026-03-01T09:00:00Z'),
        transition('c4', 'recurring_cancel', '2026-05-01T09:00:00Z'),
        // a kind the read does not ask for
        transition('c5', 'plan_change', '2026-06-01T09:00:00Z'),
      ],
    })
    const byContact = byId((await glofoxMemberDayRows(db, STILLORGAN, opts)).rows)
    expect(byContact.c1.member_since).toBe('2026-09-02')
    expect(byContact.c2.member_since).toBeNull()
    expect(byContact.c3.member_since).toBe('2026-07-15')
    expect(byContact.c4.member_since).toBeNull()
    expect(byContact.c5.member_since).toBeNull()
    expect(byContact.c1.unknown).not.toContain('member_since')
  })

  it('a transition stamped with the sister studio still dates the member', async () => {
    const db = world({
      contacts: [member('c1', { location_id: HATCH })],
      contact_studios: [studio('c1')],
      membership_transitions: [transition('c1', 'recurring_start', '2026-09-02T09:00:00Z', { location_id: HATCH })],
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows[0].member_since).toBe('2026-09-02')
  })

  it('carries the platform counter, its stamp and the person group', async () => {
    const db = world({
      contacts: [member('c1', { total_attended_30d: 7, glofox_synced_at: '2026-12-11T05:30:00Z', person_group_id: 'g1' }), member('c2', { total_attended_30d: null })],
      contact_studios: [studio('c1'), studio('c2')],
    })
    const byContact = byId((await glofoxMemberDayRows(db, STILLORGAN, opts)).rows)
    expect(byContact.c1).toMatchObject({ platform_attended_30d: 7, platform_counter_at: '2026-12-11T05:30:00Z', person_group_id: 'g1' })
    expect(byContact.c2.platform_attended_30d).toBeNull()
    expect(byContact.c2.person_group_id).toBeNull()
  })

  it('returns rows in ascending contact_id order', async () => {
    const db = world({
      contacts: [member('c3'), member('c1'), member('c2')],
      contact_studios: [studio('c3'), studio('c1'), studio('c2')],
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows.map((r) => r.contact_id)).toEqual(['c1', 'c2', 'c3'])
  })

  it('answers every member of a studio with more than 1,000', async () => {
    const ids = Array.from({ length: 1250 }, (_, i) => `m${String(i).padStart(5, '0')}`)
    const db = world({
      contacts: ids.map((id) => member(id)),
      contact_studios: ids.map((id) => studio(id)),
      glofox_plan_purchases: ids.map((id) => purchase(id)),
      membership_transitions: ids.map((id) => transition(id, 'recurring_start', '2026-09-02T09:00:00Z')),
    })
    const { rows } = await glofoxMemberDayRows(db, STILLORGAN, opts)
    expect(rows).toHaveLength(1250)
    expect(rows.every((r) => r.member_since === '2026-09-02' && !r.unknown.includes('leaving_on'))).toBe(true)
  })

  it('holds no member of a studio with none, and throws with no studio', async () => {
    expect(await glofoxMemberDayRows(world(), STILLORGAN, opts)).toEqual({ rows: [], unrecognised: 0 })
    await expect(glofoxMemberDayRows(world(), '', opts)).rejects.toThrow()
  })

  it('throws when a read fails', async () => {
    const tables = {
      contacts: [member('c1')],
      contact_studios: [studio('c1')],
    }
    for (const table of ['glofox_plan_purchases', 'membership_transitions', 'contacts', 'contact_studios', 'locations']) {
      const db = world(tables, { [table]: { select: { message: 'boom' } } })
      await expect(glofoxMemberDayRows(db, STILLORGAN, opts), table).rejects.toThrow()
    }
  })

  it('is registered as memberDayRows', () => {
    expect(typeof glofoxReads.memberDayRows).toBe('function')
  })
})
