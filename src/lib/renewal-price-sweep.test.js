// RENEWPRICE.1 — one studio's pass, on the schema-checked fake database.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('./ops-alerts', () => ({ sendOpsAlert: vi.fn() }))
vi.mock('./un1t-online-write-ops', () => ({ readRenewal: vi.fn(), setRenewalPrice: vi.fn() }))

import { createFakeDb } from '../../tests/helpers/fake-db'
import { readRenewal, setRenewalPrice } from './un1t-online-write-ops'
import { Un1tWriteRefused } from './un1t-online-write'
import { resetLocationZoneCache } from './location-time'
import { sweepRenewalPrices, MAX_MEMBERS_PER_RUN } from './renewal-price-sweep'

const LOC = 'a0000000-0000-0000-0000-000000000001'
const OTHER = 'a0000000-0000-0000-0000-000000000002'
const SINCE = '2027-01-01T00:00:00.000Z'
const RENEWS = '2027-02-02T09:00:00.000Z'
const NOON = '2027-01-02T12:00:00.000Z'
const live = (over) => ({ status: 'active', priceCents: 9900, pendingCents: null, nextChargeAt: RENEWS, periodStart: '2027-01-02T09:00:00.000Z', endsAtPeriodEnd: false, ...over })
const member = (id, over) => ({ location_id: LOC, un1t_id: id, un1t_user_id: `u-${id}`, product_id: 'p1', remote_created_at: '2027-01-02T09:00:00.000Z', ...over })

function setup({ subs = [member('s1')], enabled = true, told = true, rows = [], errors } = {}) {
  const db = createFakeDb({
    errors,
    tables: {
      locations: [{ id: LOC, name: 'Studio', organization_id: 'b0000000-0000-0000-0000-000000000001', membership_source: 'un1t_online', timezone: 'Europe/Dublin', settings: {} }],
      location_automations: [{ location_id: LOC, automation_key: 'renewal_price', enabled, config: { buyers_told: told, rules: [{ product_id: 'p1', prices: [{ price_cents: 21900, since: SINCE }] }] } }],
      un1t_subscriptions: subs,
      un1t_renewal_prices: rows,
    },
  })
  const writer = { ensureOp: vi.fn(async () => {}) }
  const alert = vi.fn(async () => ({ channel: 'email' }))
  const run = (at = NOON) => sweepRenewalPrices(db, LOC, { writerFactory: async () => writer, now: () => new Date(at), alert })
  return { db, writer, alert, run, rows: () => db.tables.un1t_renewal_prices }
}

beforeEach(() => {
  vi.resetAllMocks()
  resetLocationZoneCache()
  readRenewal.mockResolvedValue(live())
  setRenewalPrice.mockResolvedValue({ verdict: 'done' })
})

describe('sweepRenewalPrices', () => {
  it('changes a new member once, and never again after a person edits the price', async () => {
    const t = setup()
    expect(await t.run()).toMatchObject({ ok: true, found: 1, done: 1 })
    expect(setRenewalPrice).toHaveBeenCalledWith(t.db, expect.objectContaining({ subscriptionId: 's1', un1tUserId: 'u-s1', priceCents: 21900, clientAgreed: true }), expect.anything())
    expect(t.rows()[0]).toMatchObject({ status: 'done', from_cents: 9900, to_cents: 21900, renews_at: RENEWS })
    readRenewal.mockResolvedValue(live({ priceCents: 15000 }))
    expect(await t.run()).toMatchObject({ found: 0, done: 0 })
    expect(setRenewalPrice).toHaveBeenCalledTimes(1)
    expect(t.alert).not.toHaveBeenCalled()
  })

  it.each([['switched off', { enabled: false }], ['without the tick', { told: false }]])('does nothing %s', async (_n, opts) => {
    const t = setup(opts)
    expect(await t.run()).toMatchObject({ off: true })
    expect([t.rows().length, readRenewal.mock.calls.length]).toEqual([0, 0])
  })

  it('leaves earlier members, other memberships and other studios alone', async () => {
    const t = setup({ subs: [member('old', { remote_created_at: '2026-12-31T09:00:00.000Z' }), member('else', { product_id: 'p2' }), member('away', { location_id: OTHER })] })
    expect(await t.run()).toMatchObject({ found: 0 })
    expect(readRenewal).not.toHaveBeenCalled()
  })

  it('a refusal is told once, asked again at each run, and settles when it goes through', async () => {
    const t = setup()
    setRenewalPrice.mockResolvedValue({ verdict: 'refused', code: 'SUBSCRIPTION_NOT_ACTIVE' })
    expect(await t.run()).toMatchObject({ ok: true, refused: 1 })
    expect(t.rows()[0]).toMatchObject({ status: 'pending', last_code: 'SUBSCRIPTION_NOT_ACTIVE', needs_alert: false })
    await t.run('2027-01-03T12:00:00.000Z')
    expect(setRenewalPrice).toHaveBeenCalledTimes(2)
    expect(t.alert).toHaveBeenCalledTimes(1)
    setRenewalPrice.mockResolvedValue({ verdict: 'done' })
    await t.run('2027-01-04T12:00:00.000Z')
    expect(t.rows()[0]).toMatchObject({ status: 'done', last_code: null })
  })

  it('holds the alert overnight, and keeps it when it could not be sent', async () => {
    const t = setup()
    setRenewalPrice.mockResolvedValue({ verdict: 'refused', code: 'SUBSCRIPTION_NOT_ACTIVE' })
    await t.run('2027-01-02T23:00:00.000Z')
    expect(t.alert).not.toHaveBeenCalled()
    t.alert.mockResolvedValueOnce({ channel: 'none' })
    await t.run('2027-01-03T09:00:00.000Z')
    expect(t.rows()[0].needs_alert).toBe(true)
    await t.run('2027-01-03T09:15:00.000Z')
    expect(t.rows()[0].needs_alert).toBe(false)
    expect(JSON.stringify(t.alert.mock.calls.map((c) => c[0]))).not.toContain('s1')
  })

  it('a member who renewed at the old price is closed and told, not changed', async () => {
    const t = setup({ rows: [{ location_id: LOC, un1t_subscription_id: 's1', product_id: 'p1', joined_at: '2027-01-02T09:00:00.000Z', from_cents: 9900, to_cents: 21900, status: 'pending', attempts: 0, needs_alert: false, renews_at: RENEWS }] })
    readRenewal.mockResolvedValue(live({ periodStart: RENEWS }))
    await t.run('2027-02-02T12:00:00.000Z')
    expect(t.rows()[0]).toMatchObject({ status: 'refused', last_code: 'renewed_first' })
    expect(setRenewalPrice).not.toHaveBeenCalled()
    expect(t.alert).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['switched off and on since', [{ product_id: 'p1', prices: [{ price_cents: 21900, since: '2027-01-03T00:00:00.000Z' }] }]],
    ['removed and added again at another price', [{ product_id: 'p1', prices: [{ price_cents: 25000, since: '2027-01-03T00:00:00.000Z' }] }]],
    ['removed', [{ product_id: 'p2', prices: [{ price_cents: 21900, since: SINCE }] }]],
  ])('a waiting change is closed and never sent once its price was %s', async (_n, rules) => {
    const t = setup()
    setRenewalPrice.mockResolvedValue({ verdict: 'refused', code: 'SUBSCRIPTION_NOT_ACTIVE' })
    await t.run()
    t.db.tables.location_automations[0].config.rules = rules
    readRenewal.mockClear()
    expect(await t.run('2027-01-04T12:00:00.000Z')).toMatchObject({ ok: true, skipped: 1 })
    expect(t.rows()[0]).toMatchObject({ status: 'skipped', last_code: 'withdrawn' })
    expect([setRenewalPrice.mock.calls.length, readRenewal.mock.calls.length]).toEqual([1, 0])
  })

  it('an edited price leaves a waiting member on the price they joined at', async () => {
    const t = setup()
    setRenewalPrice.mockResolvedValueOnce({ verdict: 'refused', code: 'SUBSCRIPTION_NOT_ACTIVE' })
    await t.run()
    t.db.tables.location_automations[0].config.rules[0].prices.push({ price_cents: 22900, since: '2027-01-03T00:00:00.000Z' })
    await t.run('2027-01-04T12:00:00.000Z')
    expect(setRenewalPrice).toHaveBeenLastCalledWith(t.db, expect.objectContaining({ priceCents: 21900 }), expect.anything())
    expect(t.rows()[0]).toMatchObject({ status: 'done' })
  })

  it('an unclear answer is settled by the next read; two in a row are told', async () => {
    const t = setup()
    setRenewalPrice.mockResolvedValue({ verdict: 'unknown' })
    await t.run()
    readRenewal.mockResolvedValue(live({ priceCents: 21900 }))
    await t.run()
    expect(t.rows()[0]).toMatchObject({ status: 'done', from_cents: 9900 })
    const u = setup()
    readRenewal.mockRejectedValue(new Error('down'))
    await u.run()
    expect(u.alert).not.toHaveBeenCalled()
    await u.run()
    expect(u.alert).toHaveBeenCalledTimes(1)
  })

  it('stops quietly on a spent budget, and as a failure when un1t.online shuts the CRM out', async () => {
    const t = setup()
    t.writer.ensureOp.mockRejectedValueOnce(new Un1tWriteRefused('UN1T_RATE_BUDGET', 'x', { retryable: true }))
    expect(await t.run()).toMatchObject({ ok: true, done: 0 })
    t.writer.ensureOp.mockRejectedValueOnce(new Un1tWriteRefused('UN1T_PERMISSION_MISSING', 'x', { retryable: false }))
    expect(await t.run()).toMatchObject({ ok: false, reason: 'UN1T_PERMISSION_MISSING' })
    expect(t.rows()[0]).toMatchObject({ status: 'pending' })
  })

  it('sends nothing when the row could not be noted, and fails on an unreadable list', async () => {
    const t = setup({ errors: { un1t_renewal_prices: { update: { message: 'x' } } } })
    await t.run()
    expect(setRenewalPrice).not.toHaveBeenCalled()
    expect(await setup({ errors: { un1t_subscriptions: { select: { message: 'x' } } } }).run()).toMatchObject({ ok: false, reason: 'read_failed' })
  })

  it('looks at a few members a run and says how many wait', async () => {
    const t = setup({ subs: Array.from({ length: MAX_MEMBERS_PER_RUN + 2 }, (_, i) => member(`s${i}`)) })
    expect(await t.run()).toMatchObject({ done: MAX_MEMBERS_PER_RUN, deferred: 2 })
    expect(await t.run()).toMatchObject({ done: 2, deferred: 0 })
  })
})
