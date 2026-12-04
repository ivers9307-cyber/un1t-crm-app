// HIREFEE.1 — POST /api/hosts/[id]/hire-fees/[feeId]/refund: owners and
// masters refund a charged fee, in full or in part, on the platform
// PaymentIntent with the key hire-refund:<fee.id>:<request_id>. The amount is
// checked before Stripe is called; the write after Stripe is a compare-and-set
// on the refunded amount read, so two refunds never both count against the
// same remaining amount. Nothing but the fee row changes.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeBillingDb, feeOf, jsonPost, HOST, FEE, FEE2 } from '@/lib/host-billing.test-helpers'
import { staffUser, feeParams, OTHER_ORG, STAFF_USER_ID } from '@/lib/host-hire-fee-staff.test-helpers'

let db
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({ refundHireFee: vi.fn(), readRefundedTotal: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { logError } = await import('@/lib/log')
const stripe = await import('@/lib/host-hire-stripe')
const { POST } = await import('./route.js')

const REQ = '00000000-0000-4000-8000-0000000000aa'
const refund = (body = { reason: 'Event moved', request_id: REQ }, feeId = FEE, hostId = HOST) =>
  POST(jsonPost(`/api/hosts/${hostId}/hire-fees/${feeId}/refund`, body), feeParams(feeId, hostId))

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(staffUser('owner'))
  db = makeBillingDb()
  Object.assign(feeOf(db), { status: 'charged', stripe_payment_intent_id: 'pi_paid', charged_at: '2026-12-10T09:00:05.000Z', refunded_amount_cents: 0 })
  // A small Stripe: each new refund id adds its amount to the running total;
  // the same refund id (an idempotent replay) adds nothing.
  stripeTotal = 0
  const seen = new Set()
  stripe.refundHireFee.mockImplementation(async ({ amountCents, idempotencyKey }) => {
    const refundId = `re_${idempotencyKey.split(':').pop().slice(-2)}`
    if (!seen.has(refundId)) { seen.add(refundId); stripeTotal += amountCents }
    return { refundId }
  })
  stripe.readRefundedTotal.mockImplementation(async () => stripeTotal)
})
let stripeTotal = 0
const stripeDown = () => Object.assign(new Error('down'), { type: 'StripeConnectionError' })
// The start-of-request read answers; every read after it (the one that follows
// the refund) fails.
const failReadsAfterStart = () => {
  let reads = 0
  stripe.readRefundedTotal.mockImplementation(async () => {
    reads += 1
    if (reads > 1) throw stripeDown()
    return stripeTotal
  })
}
const CHECK_FAILED = 'Could not check this fee with Stripe. Nothing was refunded. Try again in a moment.'

describe('POST /api/hosts/[id]/hire-fees/[feeId]/refund', () => {
  it('403 for a manager (the one refusal by role); nothing at Stripe', async () => {
    getCurrentUser.mockResolvedValue(staffUser('manager'))
    const res = await refund()
    expect(res.status).toBe(403)
    expect((await res.json()).success).toBe(false)
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
  })

  it('a master may refund', async () => {
    getCurrentUser.mockResolvedValue(staffUser('master'))
    expect((await refund()).status).toBe(200)
  })

  it("404 for another organisation's host, another host's fee, an unknown or a malformed fee id", async () => {
    getCurrentUser.mockResolvedValue(staffUser('owner', OTHER_ORG))
    expect((await refund()).status).toBe(404)
    getCurrentUser.mockResolvedValue(staffUser('owner'))
    for (const id of [FEE2, '00000000-0000-4000-8000-0000000000ff', 'not-a-uuid']) {
      expect((await refund(undefined, id)).status).toBe(404)
    }
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
  })

  it('400 without a reason or a request id, or with an amount that is not a positive whole number', async () => {
    for (const body of [
      { request_id: REQ },
      { reason: 'x' },
      { reason: 'x', request_id: 'nope' },
      { reason: 'x', request_id: REQ, amount_cents: 0 },
      { reason: 'x', request_id: REQ, amount_cents: -5 },
      { reason: 'x', request_id: REQ, amount_cents: 10.5 },
    ]) {
      expect((await refund(body)).status).toBe(400)
    }
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
  })

  it('a full refund: the whole remaining amount, the idempotency key, status refunded', async () => {
    const res = await refund()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { status: 'refunded', refunded_amount_cents: 15000 } })
    expect(stripe.refundHireFee).toHaveBeenCalledTimes(1)
    expect(stripe.refundHireFee.mock.calls[0][0]).toMatchObject({
      paymentIntentId: 'pi_paid', amountCents: 15000, idempotencyKey: `hire-refund:${FEE}:${REQ}`,
      metadata: { hire_fee_id: FEE, reason: 'Event moved', refunded_by: STAFF_USER_ID },
    })
    expect(stripe.readRefundedTotal).toHaveBeenCalledWith('pi_paid')
    expect(feeOf(db)).toMatchObject({
      status: 'refunded', refunded_amount_cents: 15000, refunded_by: STAFF_USER_ID, stripe_refund_id: 're_aa',
      refund_reason: 'Event moved',
    })
    expect(Date.parse(feeOf(db).refunded_at)).toBeGreaterThan(0)
  })

  it('a partial refund keeps the fee charged and adds to the refunded amount; a second partial is capped by what is left', async () => {
    expect((await refund({ reason: 'Part', request_id: REQ, amount_cents: 5000 })).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })

    const over = await refund({ reason: 'Part', request_id: '00000000-0000-4000-8000-0000000000ac', amount_cents: 10001 })
    expect(over.status).toBe(400)
    expect(stripe.refundHireFee).toHaveBeenCalledTimes(1)

    expect((await refund({ reason: 'Rest', request_id: '00000000-0000-4000-8000-0000000000ad', amount_cents: 10000 })).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ status: 'refunded', refunded_amount_cents: 15000, stripe_refund_id: 're_ad', refund_reason: 'Rest' })
  })

  it('the reason is stored on the fee; a later partial refund replaces it with the newest', async () => {
    expect((await refund({ reason: 'Part', request_id: REQ, amount_cents: 5000 })).status).toBe(200)
    expect(feeOf(db).refund_reason).toBe('Part')
    expect((await refund({ reason: 'Second part', request_id: '00000000-0000-4000-8000-0000000000ad', amount_cents: 2000 })).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ refunded_amount_cents: 7000, refund_reason: 'Second part' })
  })

  it("the platform webhook records the refund first (as 'Refunded in Stripe'): the route still stores its reason and details, recorded true", async () => {
    const { recordHireFeeRefundFromStripe } = await import('@/lib/host-hire-fee-refund-sync')
    const realRefund = stripe.refundHireFee.getMockImplementation()
    stripe.refundHireFee.mockImplementation(async (args) => {
      const out = await realRefund(args)
      // charge.refunded arrives before this request writes its total.
      expect((await recordHireFeeRefundFromStripe(db, { paymentIntentId: 'pi_paid', amountRefunded: stripeTotal })).outcome).toBe('recorded')
      expect(feeOf(db).refund_reason).toBe('Refunded in Stripe')
      return out
    })
    const res = await refund({ reason: 'Part', request_id: REQ, amount_cents: 5000 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { status: 'charged', refunded_amount_cents: 5000, recorded: true } })
    expect(feeOf(db)).toMatchObject({
      status: 'charged', refunded_amount_cents: 5000, refund_reason: 'Part', refunded_by: STAFF_USER_ID, stripe_refund_id: 're_aa',
    })
  })

  it('the same request repeated does not rewrite the details of the recorded refund', async () => {
    const body = { reason: 'Part', request_id: REQ, amount_cents: 5000 }
    expect((await refund(body)).status).toBe(200)
    feeOf(db).refunded_at = '2026-12-11T10:00:00.000Z'
    expect((await refund(body)).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ refunded_amount_cents: 5000, refund_reason: 'Part', refunded_at: '2026-12-11T10:00:00.000Z' })
  })

  it('400 for more than the remaining amount, before Stripe is called', async () => {
    expect((await refund({ reason: 'x', request_id: REQ, amount_cents: 15001 })).status).toBe(400)
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
  })

  it.each(['pending', 'charging', 'retry_scheduled', 'outstanding', 'waived', 'skipped'])('409 for a %s fee; nothing at Stripe', async (status) => {
    feeOf(db).status = status
    expect((await refund()).status).toBe(409)
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
  })

  it('the same request repeated after the first was recorded: Stripe replays it, the row total is unchanged, 200', async () => {
    const body = { reason: 'Part', request_id: REQ, amount_cents: 5000 }
    expect((await refund(body)).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
    const res = await refund(body) // the response to the first was lost; the dialog sends it again
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { status: 'charged', refunded_amount_cents: 5000, recorded: true } })
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
  })

  it("two different refunds racing: the row ends at Stripe's total, both 200", async () => {
    // A and B both pass their start sync on an unrefunded row; B refunds and
    // records while A's Stripe call is in flight, so A's write races B's.
    const realRefund = stripe.refundHireFee.getMockImplementation()
    let raced = false
    stripe.refundHireFee.mockImplementation(async (args) => {
      if (!raced) {
        raced = true
        const b = await refund({ reason: 'B', request_id: '00000000-0000-4000-8000-0000000000bb', amount_cents: 5000 })
        expect(b.status).toBe(200)
      }
      return realRefund(args)
    })
    const a = await refund({ reason: 'A', request_id: REQ, amount_cents: 5000 })
    expect(a.status).toBe(200)
    expect(await a.json()).toMatchObject({ success: true, data: { refunded_amount_cents: 10000 } })
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 10000 })
  })

  it('a stale lower total never overwrites a higher recorded one (the refunded_amount_cents < total guard)', async () => {
    // Both pass the start sync at 0. A's money moves and A reads its total
    // (5000). Before A writes, B's money moves and B records 10000. A's write
    // of 5000 must match nothing.
    const realRefund = stripe.refundHireFee.getMockImplementation()
    let releaseB
    const gate = new Promise((r) => { releaseB = r })
    let bAtStripe
    const bWaiting = new Promise((r) => { bAtStripe = r })
    let bDone
    let refunds = 0
    stripe.refundHireFee.mockImplementation(async (args) => {
      refunds += 1
      if (refunds === 1) { // A: let B pass its start sync and reach Stripe first
        bDone = refund({ reason: 'B', request_id: '00000000-0000-4000-8000-0000000000bb', amount_cents: 5000 })
        await bWaiting
      } else { // B: held until A has read its total
        bAtStripe()
        await gate
      }
      return realRefund(args)
    })
    let reads = 0
    let bRes
    stripe.readRefundedTotal.mockImplementation(async () => {
      reads += 1
      if (reads !== 3) return stripeTotal // 1: A's start, 2: B's start, 4: B's after its refund
      const stale = stripeTotal // 3: A's read after its own refund
      releaseB()
      bRes = await bDone
      return stale
    })
    const a = await refund({ reason: 'A', request_id: REQ, amount_cents: 5000 })
    expect(bRes.status).toBe(200)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 10000, stripe_refund_id: 're_bb', refund_reason: 'B' })
    expect(a.status).toBe(200)
    expect(await a.json()).toMatchObject({ success: true, data: { status: 'charged', refunded_amount_cents: 10000, recorded: true } })
    expect(stripeTotal).toBe(10000)
  })

  it('the start-of-request total cannot be read: 503, no refund created, logged', async () => {
    stripe.readRefundedTotal.mockRejectedValue(stripeDown())
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 5000 })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, error: CHECK_FAILED })
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalled()
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 0 })
  })

  it('the start-of-request read shows unrecorded money but the write fails: 503, no refund created', async () => {
    stripeTotal = 5000 // refunded at Stripe, not yet on the row
    db.errors.host_hire_fees = { update: { message: 'boom', code: '57014' } }
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 5000 })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, error: CHECK_FAILED })
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(stripeTotal).toBe(5000)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 0 })
  })

  it('€50 sent but its record write failed; pressing Refund again while the write still fails sends nothing; once it works the €50 is recorded and still nothing is sent', async () => {
    const realUpdate = { message: 'boom', code: '57014' }
    const realRefund = stripe.refundHireFee.getMockImplementation()
    stripe.refundHireFee.mockImplementation(async (args) => {
      const out = await realRefund(args)
      db.errors.host_hire_fees = { update: realUpdate } // the database fails from here on
      return out
    })
    const first = await refund({ reason: 'Part', request_id: REQ, amount_cents: 5000 })
    expect(first.status).toBe(200)
    expect((await first.json()).data).toEqual({ recorded: false, message: 'Refund sent. Press Refund on this fee again to update the record; no second refund will be made.' })
    expect(stripeTotal).toBe(5000)
    expect(feeOf(db).refunded_amount_cents).toBe(0)

    stripe.refundHireFee.mockClear()
    const again = await refund({ reason: 'Part', request_id: '00000000-0000-4000-8000-0000000000af', amount_cents: 5000 })
    expect(again.status).toBe(503)
    expect(stripe.refundHireFee).not.toHaveBeenCalled()

    delete db.errors.host_hire_fees
    const third = await refund({ reason: 'Part', request_id: '00000000-0000-4000-8000-0000000000ae', amount_cents: 5000 })
    expect(third.status).toBe(409)
    expect((await third.json()).code).toBe('already_part_refunded')
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(stripeTotal).toBe(5000)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
  })

  it('the total cannot be read after the refund: no guessed write, 200 with recorded false, logged', async () => {
    failReadsAfterStart()
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 5000 })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, data: { recorded: false } })
    expect(body.data.message).toBe('Refund sent. Press Refund on this fee again to update the record; no second refund will be made.')
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 0 })
    expect(feeOf(db).stripe_refund_id ?? null).toBeNull()
    expect(logError).toHaveBeenCalled()
  })

  it('a refund whose total read failed is repaired by the next request: synced to refunded at the start, already_refunded, no new refund', async () => {
    const realRead = stripe.readRefundedTotal.getMockImplementation()
    failReadsAfterStart()
    const first = await refund({ reason: 'Full', request_id: REQ, amount_cents: 15000 })
    expect((await first.json()).data.recorded).toBe(false)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 0 })

    stripe.readRefundedTotal.mockImplementation(realRead)
    stripe.refundHireFee.mockClear()
    const second = await refund({ reason: 'Again', request_id: '00000000-0000-4000-8000-0000000000ae', amount_cents: 15000 })
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ success: true, data: { status: 'refunded', refunded_amount_cents: 15000, already_refunded: true } })
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(feeOf(db)).toMatchObject({ status: 'refunded', refunded_amount_cents: 15000 })
  })

  it('the start-of-request sync leaves less than asked: 409 with the fresh row, no refund created', async () => {
    stripeTotal = 5000 // refunded at Stripe, not yet on the row
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 15000 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('already_part_refunded')
    expect(body.error).toMatch(/A refund of €50\.00 was already made/)
    expect(body.data).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
  })

  it('a start-of-request sync that changed the row moves no money, even when enough is left: 409 with the fresh row', async () => {
    stripeTotal = 5000
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 10000 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({ success: false, code: 'already_part_refunded', data: { status: 'charged', refunded_amount_cents: 5000 } })
    expect(body.error).toBe('A refund of €50.00 was already made on this fee and is now recorded. Check the amount and try again if you still want to refund more.')
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
  })

  it('€50 partial refunded but not recorded, then a new request for €50: recorded, 409, no second refund', async () => {
    const realRead = stripe.readRefundedTotal.getMockImplementation()
    failReadsAfterStart()
    const first = await refund({ reason: 'Part', request_id: REQ, amount_cents: 5000 })
    expect((await first.json()).data.recorded).toBe(false)
    expect(feeOf(db).refunded_amount_cents).toBe(0)

    stripe.readRefundedTotal.mockImplementation(realRead)
    stripe.refundHireFee.mockClear()
    const again = await refund({ reason: 'Part', request_id: '00000000-0000-4000-8000-0000000000af', amount_cents: 5000 })
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ code: 'already_part_refunded', data: { refunded_amount_cents: 5000 } })
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
    expect(stripeTotal).toBe(5000)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000 })
  })

  it('Stripe refuses a refund: the row is synced before the 409, which carries the fresh row', async () => {
    stripe.refundHireFee.mockImplementation(async () => {
      stripeTotal = 15000 // refunded elsewhere meanwhile, so Stripe refuses this one
      throw Object.assign(new Error('charge_already_refunded'), { type: 'StripeInvalidRequestError', code: 'charge_already_refunded' })
    })
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 5000 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('refund_refused')
    expect(body.data).toMatchObject({ status: 'refunded', refunded_amount_cents: 15000 })
    expect(feeOf(db)).toMatchObject({ status: 'refunded', refunded_amount_cents: 15000 })
  })

  it('zero rows with a re-read row still short of the total reports recorded false', async () => {
    // The row moves off `charged` between the read and the write (another
    // writer), so the guarded write matches nothing and the row stays short.
    const realRefund = stripe.refundHireFee.getMockImplementation()
    stripe.refundHireFee.mockImplementation(async (args) => {
      const out = await realRefund(args)
      feeOf(db).status = 'waived'
      return out
    })
    const res = await refund({ reason: 'x', request_id: REQ, amount_cents: 5000 })
    expect(res.status).toBe(200)
    expect((await res.json()).data.recorded).toBe(false)
  })

  it('a fee already fully refunded answers 200 already_refunded without calling Stripe', async () => {
    Object.assign(feeOf(db), { status: 'refunded', refunded_amount_cents: 15000 })
    const res = await refund()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, data: { status: 'refunded', refunded_amount_cents: 15000, already_refunded: true } })
    expect(stripe.refundHireFee).not.toHaveBeenCalled()
  })

  it('a Stripe idempotency clash (same key, different values) is 409 with a plain message', async () => {
    stripe.refundHireFee.mockRejectedValue(Object.assign(new Error('Keys for idempotent requests can only be used with the same parameters'), { type: 'StripeIdempotencyError' }))
    const res = await refund()
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).not.toMatch(/idempotent/)
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 0 })
  })

  it('never changes the event, the host or another fee', async () => {
    const before = JSON.stringify({ e: db.tables.race_events, h: db.tables.event_hosts, f: feeOf(db, FEE2) })
    await refund()
    expect(JSON.stringify({ e: db.tables.race_events, h: db.tables.event_hosts, f: feeOf(db, FEE2) })).toBe(before)
  })

  it('a refund Stripe refuses: 409, nothing recorded', async () => {
    stripe.refundHireFee.mockRejectedValue(Object.assign(new Error('charge_already_refunded'), { type: 'StripeInvalidRequestError', code: 'charge_already_refunded' }))
    const res = await refund()
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).not.toContain('charge_already_refunded')
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 0 })
  })
})
