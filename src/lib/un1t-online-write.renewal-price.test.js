// RENEWPRICE.1 — setRenewalPrice: POST /subscriptions/{id}/price. Fakes only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('./error-events', () => ({ recordErrorEvent: vi.fn(async () => {}) }))

import { createUn1tWriter, _resetUn1tWriteStateForTests } from './un1t-online-write.js'
import { setRenewalPrice, readRenewal } from './un1t-online-write-ops.js'
import { LOC, STUDIO, USER, res, ok, makeFetch, makeDb, selfRes, ALL_PERMS } from './un1t-online-write.test-helpers.js'

const SUB = '88888888-8888-4888-8888-888888888888'
const POST = `POST /subscriptions/${SUB}/price`
const GET = `GET /subscriptions/${SUB}`
const PERMS = [...ALL_PERMS, 'subscriptions:read', 'subscriptions:update']
const sub = (over = {}) => ({ id: SUB, studio_id: STUDIO, status: 'active', price_amount: 9900, pending_price_amount: null, next_charge_at: '2027-02-03T12:00:00.000Z', ...over })
const args = (over) => ({ locationId: LOC, subscriptionId: SUB, un1tUserId: USER, priceCents: 21900, clientAgreed: true, origin: 'renewal_price', ...over })

async function setup(routes, perms = PERMS) {
  const made = makeDb()
  const fetchImpl = makeFetch({ 'GET /api-token': [selfRes(perms)], ...routes })
  const writer = await createUn1tWriter(made.db, LOC, { fetchImpl, sleep: vi.fn(async () => {}) })
  return { ...made, fetchImpl, writer, deps: { writerFactory: async () => writer } }
}
beforeEach(() => { vi.clearAllMocks(); _resetUn1tWriteStateForTests() })

describe('setRenewalPrice', () => {
  it.each([['the price itself', { price_amount: 21900 }], ['a pending price', { pending_price_amount: 21900 }]])('sends the price once and is done when the answer shows %s', async (_n, over) => {
    const t = await setup({ [POST]: [ok(sub(over))] })
    expect(await setRenewalPrice(t.db, args(), t.deps)).toMatchObject({ verdict: 'done', id: SUB })
    expect(t.fetchImpl.writes().map((c) => [c.key, c.body])).toEqual([[POST, { priceAmount: 21900, clientAgreed: true }]])
    expect(t.store.un1t_write_events).toEqual([expect.objectContaining({ op: 'renewal_price', target: SUB, un1t_user_id: USER, stage: 'done' })])
  })
  it('an answer that still shows the old price, or another studio, is never done', async () => {
    for (const over of [{}, { price_amount: 21900, studio_id: 'other' }]) {
      const t = await setup({ [POST]: [ok(sub(over))], [GET]: [ok(sub(over))] })
      expect((await setRenewalPrice(t.db, args(), t.deps)).verdict).toBe('unknown')
    }
  })
  it('after a 5xx reads the membership: landed is done, absent is sent once more', async () => {
    const landed = await setup({ [POST]: [res(500, {})], [GET]: [ok(sub({ price_amount: 21900 }))] })
    expect((await setRenewalPrice(landed.db, args(), landed.deps)).verdict).toBe('done')
    expect(landed.fetchImpl.writes()).toHaveLength(1)
    const absent = await setup({ [POST]: [res(500, {}), ok(sub({ price_amount: 21900 }))], [GET]: [ok(sub())] })
    expect((await setRenewalPrice(absent.db, args(), absent.deps)).verdict).toBe('done')
    expect(absent.fetchImpl.writes()).toHaveLength(2)
  })
  it('passes on a refusal', async () => {
    const t = await setup({ [POST]: [res(400, { success: false, error: { code: 'SUBSCRIPTION_ON_HOLD', message: 'no' } })] })
    expect(await setRenewalPrice(t.db, args(), t.deps)).toMatchObject({ verdict: 'refused', code: 'SUBSCRIPTION_ON_HOLD' })
  })
  it('sends nothing without the permission, without agreement, or out of range', async () => {
    const none = await setup({}, ALL_PERMS)
    expect(await setRenewalPrice(none.db, args(), none.deps)).toMatchObject({ code: 'UN1T_PERMISSION_MISSING' })
    expect(none.fetchImpl.writes()).toEqual([])
    _resetUn1tWriteStateForTests()
    const t = await setup({})
    for (const over of [{ clientAgreed: undefined }, { priceCents: 49 }, { priceCents: 1_000_001 }, { priceCents: 219.5 }, { subscriptionId: 'a/b' }]) {
      await expect(setRenewalPrice(t.db, args(over), t.deps), JSON.stringify(over)).rejects.toThrow(TypeError)
    }
    expect(() => t.writer.assertAllowed('renewal_price', 'POST', `/subscriptions/${SUB}/price`, { priceAmount: 1, reason: 'x' })).toThrow(TypeError)
    expect(() => t.writer.assertAllowed('book', 'POST', `/subscriptions/${SUB}/price`, { priceAmount: 1 })).toThrow(TypeError)
    expect(t.fetchImpl.writes()).toEqual([])
  })
  it('readRenewal gives back no personal details, and null for another studio', async () => {
    const t = await setup({ [GET]: [ok(sub({ user: { email: 'member@example.test' } })), ok(sub({ studio_id: 'other' }))] })
    expect(await readRenewal(t.writer, SUB)).toEqual({ status: 'active', priceCents: 9900, pendingCents: null, nextChargeAt: '2027-02-03T12:00:00.000Z', periodStart: null, endsAtPeriodEnd: false })
    expect(await readRenewal(t.writer, SUB)).toBeNull()
  })
})
