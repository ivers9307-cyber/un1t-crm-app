// RETAIN.2 — the un1t.online read for the daily member record.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { DEFAULT_TZ } from '@/lib/location-time'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'
import { un1tOnlineMemberDayRows } from './un1t-online-member-days'
import { un1tOnlineReads } from './un1t-online'
import { pickLiveMembership, dearestSub } from './un1t-online-radar-shape'

const LOC = 'loc-hatch'
const OTHER = 'loc-other'
const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const FRESH = '2026-12-12T11:55:00.000Z'
const STALE = '2026-11-01T00:00:00.000Z'
const ZONE = DEFAULT_TZ

let n = 0
const sub = (over = {}) => ({
  id: `sub-row-${++n}`, location_id: LOC, un1t_id: `s${n}`, un1t_user_id: `u${n}`, contact_id: 'c1',
  product_id: 'p-monthly', product_title: 'Monthly', status: 'active', price_cents: 12000,
  billing_interval: 'month', billing_interval_count: 1, current_period_end: '2026-12-28T10:00:00Z',
  cancel_at_period_end: false, paused_at: null, paused_until: null, past_due_at: null,
  remote_created_at: '2026-06-10T09:00:00Z', synced_at: FRESH, ...over,
})
const client = (over = {}) => ({
  id: `cl-row-${++n}`, location_id: LOC, contact_id: 'c1', bookings_30d_attended: 3, synced_at: FRESH, ...over,
})

const world = (tables = {}, errors = {}) => createFakeDb({
  tables: {
    locations: [{ id: LOC, settings: { trial_products: [{ platform: 'un1t_online', product_id: 'p-trial' }, { platform: 'glofox', product_id: 'p-glofox-only' }] } }],
    contacts: [],
    un1t_subscriptions: [],
    un1t_invoices: [],
    un1t_clients: [],
    un1t_sync_runs: [],
    ...tables,
  },
  errors,
})
const run = (db) => un1tOnlineMemberDayRows(db, LOC, { day: '2026-12-12', zone: ZONE, nowMs: NOW })
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.contact_id, r]))

const base = () => world({
  contacts: [{ id: 'c1', person_group_id: 'g1' }, { id: 'c2' }, { id: 'c3' }, { id: 'c4' }, { id: 'c5' }, { id: 'c6' }],
  un1t_subscriptions: [
    // c1 is billing on one plan and past due on another
    sub({ contact_id: 'c1', un1t_user_id: 'u-c1', un1t_id: 'c1-a' }),
    sub({ contact_id: 'c1', un1t_user_id: 'u-c1', un1t_id: 'c1-b', status: 'past_due', past_due_at: '2026-12-01T00:00:00Z', price_cents: 3000 }),
    // c2 is billing and has a paused plan
    sub({ contact_id: 'c2', un1t_id: 'c2-a', price_cents: 6000 }),
    sub({ contact_id: 'c2', un1t_id: 'c2-b', status: 'paused', paused_at: '2026-12-02T00:00:00Z', price_cents: 20000 }),
    // c3 is only paused
    sub({ contact_id: 'c3', un1t_id: 'c3-a', status: 'paused', paused_at: '2026-12-02T00:00:00Z', price_cents: 9000, product_title: 'Paused plan' }),
    // c4 is leaving: its one live plan is set to cancel
    sub({ contact_id: 'c4', un1t_id: 'c4-a', cancel_at_period_end: true, current_period_end: '2026-12-28T23:30:00Z' }),
    // c5 has two plans, only one set to cancel
    sub({ contact_id: 'c5', un1t_id: 'c5-a', cancel_at_period_end: true }),
    sub({ contact_id: 'c5', un1t_id: 'c5-b', cancel_at_period_end: false }),
    // stale, a trialist, an ended plan, and one with no contact
    sub({ contact_id: 'stale', un1t_id: 'st', synced_at: STALE }),
    sub({ contact_id: 'trialist', un1t_id: 'tr', product_id: 'p-trial' }),
    sub({ contact_id: 'gone', un1t_id: 'gn', status: 'canceled' }),
    sub({ contact_id: null, un1t_id: 'nc' }),
    // another studio's member
    sub({ contact_id: 'elsewhere', un1t_id: 'el', location_id: OTHER }),
  ],
  un1t_clients: [
    client({ contact_id: 'c2', bookings_30d_attended: 4, synced_at: '2026-12-12T11:50:00Z' }),
    client({ contact_id: 'c2', bookings_30d_attended: 3, synced_at: '2026-12-12T11:55:00Z' }),
    client({ contact_id: 'c3', bookings_30d_attended: 9, location_id: OTHER }),
  ],
})

describe('un1tOnlineMemberDayRows', () => {
  it('a member who is billing and past due is behind only', async () => {
    const { rows } = await run(base())
    expect(rows.filter((r) => r.contact_id === 'c1')).toHaveLength(1)
    expect(byId(rows).c1.standing).toBe('behind')
  })

  it('billing beats paused; only paused is paused', async () => {
    const { rows } = await run(base())
    expect(byId(rows).c2.standing).toBe('active')
    expect(byId(rows).c3.standing).toBe('paused')
  })

  it('leaving_on is the period end only when every live subscription is set to cancel', async () => {
    const r = byId((await run(base())).rows)
    expect(r.c4.leaving_on).toBe('2026-12-28')
    expect(r.c5.leaving_on).toBeNull()
    expect(r.c5.unknown).not.toContain('leaving_on')
    expect(r.c4.unknown).not.toContain('leaving_on')
  })

  it('rows from before the freshness line are not members', async () => {
    expect(byId((await run(base())).rows).stale).toBeUndefined()
  })

  it('a subscription to a Trial products entry makes nobody a member, and is not unrecognised', async () => {
    const result = await run(base())
    expect(byId(result.rows).trialist).toBeUndefined()
    expect(result.unrecognised).toBe(1)
  })

  it('an ended subscription and another studio make nobody a member', async () => {
    const r = byId((await run(base())).rows)
    expect(r.gone).toBeUndefined()
    expect(r.elsewhere).toBeUndefined()
  })

  it('sums the counter across a contact with two client rows, with the newest stamp', async () => {
    const r = byId((await run(base())).rows)
    expect(r.c2.platform_attended_30d).toBe(7)
    expect(r.c2.platform_counter_at).toBe('2026-12-12T11:55:00Z')
    expect(r.c2.unknown).toEqual([])
  })

  it('a contact with no client row at this studio has a null counter', async () => {
    const r = byId((await run(base())).rows)
    expect(r.c3.platform_attended_30d).toBeNull()
    expect(r.c3.platform_counter_at).toBeNull()
  })

  it('a null counter on one of two client rows makes the sum unknown', async () => {
    const db = world({
      contacts: [{ id: 'c1' }],
      un1t_subscriptions: [sub()],
      un1t_clients: [client({ bookings_30d_attended: 5 }), client({ bookings_30d_attended: null })],
    })
    const [row] = (await run(db)).rows
    expect(row.platform_attended_30d).toBeNull()
    expect(row.platform_counter_at).toBeNull()
  })

  it('a subscription with no contact is counted, not listed', async () => {
    const result = await run(base())
    expect(result.unrecognised).toBe(1)
    expect(result.rows.map((r) => r.contact_id)).not.toContain('null')
  })

  it('standing is behind when the past-due read names the member by un1t user id only', async () => {
    const db = world({
      contacts: [{ id: 'c1' }],
      un1t_subscriptions: [sub({ un1t_id: 'a', un1t_user_id: 'u-9' })],
      // an open invoice for the same account, linked to no contact
      un1t_invoices: [{ id: 'inv-row-1', location_id: LOC, un1t_id: 'i1', un1t_user_id: 'u-9', contact_id: null, subscription_id: 'a', status: 'open', amount_cents: 12000, currency: 'eur', remote_created_at: '2026-12-01T00:00:00Z', synced_at: FRESH }],
    })
    expect((await run(db)).rows[0].standing).toBe('behind')
  })

  it('only paused: the plan is the dearest subscription', async () => {
    const db = world({
      contacts: [{ id: 'c1' }],
      un1t_subscriptions: [
        sub({ un1t_id: 'a', status: 'paused', paused_at: '2026-12-02T00:00:00Z', price_cents: 5000, product_title: 'Cheap' }),
        sub({ un1t_id: 'b', status: 'paused', paused_at: '2026-12-02T00:00:00Z', price_cents: 15000, product_title: 'Dear' }),
      ],
    })
    const [row] = (await run(db)).rows
    expect(row.standing).toBe('paused')
    expect(row.plan_name).toBe('Dear')
    expect(row.monthly_value_cents).toBe(15000)
  })

  it('the plan is the live subscription pickLiveMembership picks', async () => {
    const r = byId((await run(base())).rows)
    expect(r.c2.plan_name).toBe('Monthly')
    expect(r.c2.monthly_value_cents).toBe(6000)
  })

  it('an unreadable period end is null and named unknown; with every plan cancelling, leaving_on too', async () => {
    const db = world({
      contacts: [{ id: 'c1' }, { id: 'c2' }],
      un1t_subscriptions: [
        sub({ contact_id: 'c1', current_period_end: null }),
        sub({ contact_id: 'c2', current_period_end: null, cancel_at_period_end: true }),
      ],
    })
    const r = byId((await run(db)).rows)
    expect(r.c1.period_end).toBeNull()
    expect(r.c1.leaving_on).toBeNull()
    expect(r.c1.unknown).toEqual(['period_end'])
    expect(r.c2.unknown).toEqual(['leaving_on', 'period_end'])
  })

  it('cycle_months and the monthly value: a year, a month count, and an unknown interval', async () => {
    const db = world({
      contacts: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }, { id: 'c4' }],
      un1t_subscriptions: [
        sub({ contact_id: 'c1', billing_interval: 'year', billing_interval_count: 1, price_cents: 120000 }),
        sub({ contact_id: 'c2', billing_interval: 'month', billing_interval_count: 3, price_cents: 10000 }),
        sub({ contact_id: 'c3', billing_interval: 'week', billing_interval_count: 1, price_cents: 3000 }),
        sub({ contact_id: 'c4', billing_interval: 'month', billing_interval_count: null, price_cents: 3000 }),
      ],
    })
    const r = byId((await run(db)).rows)
    expect(r.c1.cycle_months).toBe(12)
    expect(r.c1.monthly_value_cents).toBe(10000)
    expect(r.c2.cycle_months).toBe(3)
    expect(r.c2.monthly_value_cents).toBe(3333)
    expect(r.c3.cycle_months).toBeNull()
    expect(r.c3.monthly_value_cents).toBeNull()
    expect(r.c4.cycle_months).toBeNull()
    expect(r.c4.monthly_value_cents).toBeNull()
  })

  it('period_end and member_since are studio days; member_since is the earliest of the member\'s rows', async () => {
    const r = byId((await run(base())).rows)
    expect(r.c4.period_end).toBe('2026-12-28')
    // 23:30Z on 28 Dec is still 28 Dec in Dublin; 00:30 local on the 29th is 00:30Z
    const db = world({
      contacts: [{ id: 'c1' }],
      un1t_subscriptions: [
        sub({ un1t_id: 'a', remote_created_at: '2026-06-10T09:00:00Z' }),
        sub({ un1t_id: 'b', remote_created_at: '2026-03-31T23:30:00Z' }),
        sub({ un1t_id: 'c', remote_created_at: null }),
      ],
    })
    const [row] = (await run(db)).rows
    expect(row.member_since).toBe('2026-04-01')
  })

  it('carries person_group_id; a contact not found has null', async () => {
    const db = world({ contacts: [{ id: 'c1', person_group_id: 'g1' }], un1t_subscriptions: [sub({ contact_id: 'c1' }), sub({ contact_id: 'c2' })] })
    const r = byId((await run(db)).rows)
    expect(r.c1.person_group_id).toBe('g1')
    expect(r.c2.person_group_id).toBeNull()
  })

  it('rows come back in ascending contact_id order', async () => {
    const { rows } = await run(base())
    const ids = rows.map((r) => r.contact_id)
    expect(ids).toEqual([...ids].sort())
  })

  it('a studio nothing has been pulled for answers no members', async () => {
    const db = world({ un1t_subscriptions: [sub({ location_id: OTHER })] })
    expect(await run(db)).toEqual({ rows: [], unrecognised: 0 })
  })

  it('only subscriptions of this studio are read', async () => {
    const db = base()
    await run(db)
    for (const call of db.calls.filter((c) => c.table.startsWith('un1t_'))) {
      expect(call.filters.some((f) => f.column === 'location_id' && f.value === LOC)).toBe(true)
    }
  })

  it('throws without a studio', async () => {
    await expect(un1tOnlineMemberDayRows(base(), '', { zone: ZONE })).rejects.toThrow()
  })

  it.each(['un1t_subscriptions', 'un1t_invoices', 'un1t_clients', 'contacts', 'locations', 'un1t_sync_runs'])(
    'throws when the %s read fails', async (table) => {
      const db = world({
        contacts: [{ id: 'c1' }],
        un1t_subscriptions: [sub()],
        un1t_invoices: [{ id: 'inv-row-1', location_id: LOC, un1t_id: 'i1', synced_at: FRESH }],
        un1t_clients: [client()],
        un1t_sync_runs: [{ id: 'run-1', location_id: LOC, started_at: FRESH, status: 'ok' }],
      }, { [table]: { select: { message: `${table} boom` } } })
      await expect(run(db)).rejects.toThrow()
    })

  it('is registered as memberDayRows', () => {
    expect(typeof un1tOnlineReads.memberDayRows).toBe('function')
  })
})

describe('dearestSub', () => {
  it('is null for none, and agrees with pickLiveMembership', () => {
    expect(dearestSub([])).toBeNull()
    const subs = [sub({ price_cents: 1000 }), sub({ price_cents: 9000 })]
    expect(dearestSub(subs)).toBe(pickLiveMembership(subs, NOW).sub)
  })
})
