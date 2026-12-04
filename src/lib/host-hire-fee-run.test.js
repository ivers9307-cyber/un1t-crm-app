// HIREFEE.1 — the hourly venue hire fee run: rows, claims, the charge order,
// "never twice", "never when not live", the retry cycle and the backstops.
// Stripe and the notifiers are mocked; the database is createFakeDb.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({ findFeePaymentIntents: vi.fn(), chargeSavedCard: vi.fn(), cancelPaymentIntent: vi.fn() }))
vi.mock('@/lib/host-hire-fee-notify', () => ({ notifyHireFeeCharged: vi.fn(async () => ({ sent: true })), notifyHireFeeOutstanding: vi.fn(async () => ({ sent: true })) }))

import { findFeePaymentIntents, chargeSavedCard, cancelPaymentIntent } from '@/lib/host-hire-stripe'
import { logError, logWarn } from '@/lib/log'
import { notifyHireFeeCharged, notifyHireFeeOutstanding } from '@/lib/host-hire-fee-notify'
import { PLATFORM_TZ, zonedWallClockToInstant } from '@/lib/location-time'
import { RETRY_GAP_MS, STUCK_CHARGING_MS } from '@/lib/host-hire-fee'
import { ensureHireFeeRows, claimFee, chargeOneFee, chargeDueHireFees, IN_DOUBT_TIMEOUT_MS } from '@/lib/host-hire-fee-run'

const ORG = '00000000-0000-4000-8000-00000000000a'
const VENUE = '00000000-0000-4000-8000-0000000000b1'
const ANCHOR = '00000000-0000-4000-8000-0000000000b2'
const HOST = '00000000-0000-4000-8000-0000000000c1'
const EV = '00000000-0000-4000-8000-0000000000d1'
const EV2 = '00000000-0000-4000-8000-0000000000d2'
const FEE = '00000000-0000-4000-8000-0000000000e1'

// Thu 10 Dec 2026, 10:00 at the venue: an hour after the fee for Sat 12 Dec fell due.
const NOW = Date.parse('2026-12-10T10:00:00.000Z')
const DUE_ISO = new Date(zonedWallClockToInstant('2026-12-10', '09:00', PLATFORM_TZ)).toISOString()
const iso = (ms) => new Date(ms).toISOString()

const host = (over = {}) => ({
  id: HOST, organization_id: ORG, name: 'A host', venue_hire_fee_cents: 15000,
  stripe_customer_id: 'cus_1', hire_payment_method_id: 'pm_1', hire_consent_at: '2026-11-01T10:00:00.000Z',
  ...over,
})
const event = (over = {}) => ({
  id: EV, location_id: ANCHOR, name: 'Winter Throwdown', slug: 'winter-throwdown', race_date: '2026-12-12',
  active: true, status: 'published', host_id: HOST, venue_location_id: VENUE, held_offsite: false, venue_hire_fee_cents: null,
  ...over,
})
const feeRow = (over = {}) => ({
  id: FEE, race_event_id: EV, host_id: HOST, organization_id: ORG, venue_location_id: VENUE,
  amount_cents: 15000, currency: 'EUR', status: 'pending', charge_due_at: DUE_ISO, attempts: 0,
  next_attempt_at: null, charge_started_at: null, charged_at: null, payment_method_id: null,
  stripe_payment_intent_id: null, paid_via: null, failure_code: null, failure_message: null,
  updated_at: '2026-12-01T10:00:00.000Z',
  ...over,
})

function makeDb({ hosts = [host()], events = [event()], fees = [], errors } = {}) {
  return createFakeDb({
    tables: {
      locations: [{ id: VENUE, organization_id: ORG, timezone: PLATFORM_TZ }, { id: ANCHOR, organization_id: ORG, timezone: PLATFORM_TZ }],
      event_hosts: hosts,
      race_events: events,
      host_hire_fees: fees,
    },
    errors,
  })
}
const row = (db, id = FEE) => db.tables.host_hire_fees.find((f) => f.id === id)
const succeeded = { kind: 'succeeded', paymentIntentId: 'pi_ok' }
const retryDecline = { kind: 'declined', class: 'retry', code: 'card_declined', message: 'Your card was declined.', paymentIntentId: 'pi_dec' }

beforeEach(() => {
  vi.clearAllMocks()
  findFeePaymentIntents.mockResolvedValue([])
  cancelPaymentIntent.mockResolvedValue(true)
})

// ── ensureHireFeeRows ──────────────────────────────────────────────────────

describe('ensureHireFeeRows', () => {
  it('inserts one row for a qualifying published event and none for a draft', async () => {
    const db = makeDb({ events: [event(), event({ id: EV2, slug: 'draft', status: 'draft' })] })
    const out = await ensureHireFeeRows(db, { nowMs: NOW })
    expect(out).toEqual({ inserted: 1, retimed: 0, removed: 0 })
    expect(db.tables.host_hire_fees).toHaveLength(1)
    expect(db.tables.host_hire_fees[0]).toMatchObject({
      race_event_id: EV, host_id: HOST, organization_id: ORG, venue_location_id: VENUE,
      amount_cents: 15000, status: 'pending', attempts: 0, charge_due_at: DUE_ISO,
    })
  })

  it('is a no-op on a second call', async () => {
    const db = makeDb()
    await ensureHireFeeRows(db, { nowMs: NOW })
    const before = JSON.stringify(db.tables.host_hire_fees)
    expect(await ensureHireFeeRows(db, { nowMs: NOW })).toEqual({ inserted: 0, retimed: 0, removed: 0 })
    expect(JSON.stringify(db.tables.host_hire_fees)).toBe(before)
  })

  it('takes the event override over the host default, and skips offsite, no-studio, no-fee and past events', async () => {
    const db = makeDb({
      events: [
        event({ venue_hire_fee_cents: 9000 }),
        event({ id: EV2, slug: 'offsite', held_offsite: true }),
        event({ id: '00000000-0000-4000-8000-0000000000d3', slug: 'nostudio', venue_location_id: null }),
        event({ id: '00000000-0000-4000-8000-0000000000d4', slug: 'free', venue_hire_fee_cents: 0 }),
        event({ id: '00000000-0000-4000-8000-0000000000d5', slug: 'past', race_date: '2026-12-09' }),
      ],
    })
    const out = await ensureHireFeeRows(db, { nowMs: NOW })
    expect(out.inserted).toBe(1)
    expect(db.tables.host_hire_fees.map((f) => [f.race_event_id, f.amount_cents])).toEqual([[EV, 9000]])
  })

  it('re-times a pending row when race_date moves', async () => {
    const db = makeDb({ events: [event({ race_date: '2026-12-19' })], fees: [feeRow()] })
    const out = await ensureHireFeeRows(db, { nowMs: NOW })
    expect(out).toEqual({ inserted: 0, retimed: 1, removed: 0 })
    expect(row(db).charge_due_at).toBe(new Date(zonedWallClockToInstant('2026-12-17', '09:00', PLATFORM_TZ)).toISOString())
    expect(row(db).status).toBe('pending')
  })

  it('re-prices a pending row that has had no attempt', async () => {
    const db = makeDb({ hosts: [host({ venue_hire_fee_cents: 20000 })], fees: [feeRow()] })
    expect((await ensureHireFeeRows(db, { nowMs: NOW })).retimed).toBe(1)
    expect(row(db).amount_cents).toBe(20000)
  })

  it('never touches a charged row', async () => {
    const charged = feeRow({ status: 'charged', charged_at: DUE_ISO, stripe_payment_intent_id: 'pi_ok', paid_via: 'auto' })
    const db = makeDb({ events: [event({ race_date: '2026-12-19', venue_hire_fee_cents: 0 })], fees: [charged] })
    expect(await ensureHireFeeRows(db, { nowMs: NOW })).toEqual({ inserted: 0, retimed: 0, removed: 0 })
    expect(row(db)).toMatchObject({ status: 'charged', charge_due_at: DUE_ISO, amount_cents: 15000 })
  })

  it('removes a pending row whose fee now resolves to 0', async () => {
    const db = makeDb({ events: [event({ venue_hire_fee_cents: 0 })], fees: [feeRow()] })
    expect(await ensureHireFeeRows(db, { nowMs: NOW })).toEqual({ inserted: 0, retimed: 0, removed: 1 })
    expect(db.tables.host_hire_fees).toHaveLength(0)
  })

  it('leaves the pending row of an unpublished event alone', async () => {
    const db = makeDb({ events: [event({ status: 'draft' })], fees: [feeRow()] })
    expect(await ensureHireFeeRows(db, { nowMs: NOW })).toEqual({ inserted: 0, retimed: 0, removed: 0 })
    expect(row(db).status).toBe('pending')
  })

  it('throws when the event read fails', async () => {
    const db = makeDb({ errors: { race_events: { select: { code: 'XX000', message: 'boom' } } } })
    await expect(ensureHireFeeRows(db, { nowMs: NOW })).rejects.toThrow()
  })
})

// ── claimFee ───────────────────────────────────────────────────────────────

describe('claimFee', () => {
  it('claims a pending row: charging, stamped, amount and card frozen from the event and host', async () => {
    const db = makeDb({ events: [event({ venue_hire_fee_cents: 12000 })], fees: [feeRow({ amount_cents: 15000 })] })
    const claimed = await claimFee(db, FEE, ['pending', 'retry_scheduled'], NOW)
    expect(claimed).toMatchObject({ id: FEE, status: 'charging', charge_started_at: iso(NOW), amount_cents: 12000, payment_method_id: 'pm_1', attempts: 0 })
    expect(row(db)).toMatchObject({ status: 'charging', payment_method_id: 'pm_1' })
  })

  it('Review Focus 4: a second claim of the same row returns null', async () => {
    const db = makeDb({ fees: [feeRow()] })
    expect(await claimFee(db, FEE, ['pending', 'retry_scheduled'], NOW)).not.toBeNull()
    expect(await claimFee(db, FEE, ['pending', 'retry_scheduled'], NOW)).toBeNull()
    // Even a caller allowed to resume stuck rows cannot take a fresh claim.
    expect(await claimFee(db, FEE, ['charging'], NOW + 60_000)).toBeNull()
  })

  it('refuses a row in a status it was not asked to claim from', async () => {
    const db = makeDb({ fees: [feeRow({ status: 'charged' })] })
    expect(await claimFee(db, FEE, ['pending', 'retry_scheduled', 'outstanding'], NOW)).toBeNull()
    expect(row(db).status).toBe('charged')
  })

  it('re-claims a stuck charging row with its frozen card and amount: the attempt start kept, the lease re-stamped', async () => {
    const started = iso(NOW - 3 * 3_600_000)
    const lease = iso(NOW - STUCK_CHARGING_MS - 60_000)
    const db = makeDb({
      hosts: [host({ hire_payment_method_id: 'pm_new', venue_hire_fee_cents: 20000 })],
      fees: [feeRow({ status: 'charging', charge_started_at: started, next_attempt_at: lease, payment_method_id: 'pm_1', amount_cents: 15000 })],
    })
    const claimed = await claimFee(db, FEE, ['charging'], NOW)
    expect(claimed).toMatchObject({ status: 'charging', charge_started_at: started, next_attempt_at: iso(NOW), payment_method_id: 'pm_1', amount_cents: 15000 })
    const update = db.calls.find((c) => c.table === 'host_hire_fees' && c.op === 'update')
    expect(update.filters).toContainEqual({ column: 'next_attempt_at', op: 'eq', value: lease })
    // The lease is fresh now: a second re-claim is refused.
    expect(await claimFee(db, FEE, ['charging'], NOW + 60_000)).toBeNull()
  })

  it('a fresh claim stamps both the attempt start and the lease', async () => {
    const db = makeDb({ fees: [feeRow()] })
    expect(await claimFee(db, FEE, ['pending'], NOW)).toMatchObject({ charge_started_at: iso(NOW), next_attempt_at: iso(NOW) })
  })

  it('a claim from outstanding keeps the frozen amount even before any attempt', async () => {
    const db = makeDb({ hosts: [host({ venue_hire_fee_cents: 20000 })], fees: [feeRow({ status: 'outstanding', failure_code: 'no_card' })] })
    expect(await claimFee(db, FEE, ['outstanding'], NOW)).toMatchObject({ amount_cents: 15000, payment_method_id: 'pm_1' })
  })

  it('a later attempt refreshes the card from the host but keeps the frozen amount', async () => {
    const db = makeDb({
      hosts: [host({ hire_payment_method_id: 'pm_new', venue_hire_fee_cents: 20000 })],
      fees: [feeRow({ status: 'retry_scheduled', attempts: 1, payment_method_id: 'pm_1', next_attempt_at: iso(NOW - 1000) })],
    })
    const claimed = await claimFee(db, FEE, ['retry_scheduled'], NOW)
    expect(claimed).toMatchObject({ payment_method_id: 'pm_new', amount_cents: 15000, attempts: 1 })
  })
})

// ── chargeOneFee: the order ────────────────────────────────────────────────

async function claimed(db, from = ['pending', 'retry_scheduled', 'outstanding']) {
  const fee = await claimFee(db, FEE, from, NOW)
  expect(fee).not.toBeNull()
  return fee
}

describe('chargeOneFee', () => {
  it('(1) an event no longer published goes back to pending and is not charged', async () => {
    const db = makeDb({ events: [event({ status: 'draft' })], fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('unpublished')
    expect(row(db)).toMatchObject({ status: 'pending', charge_started_at: null, attempts: 0 })
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('Review Focus 3: an event switched off (active false) at charge time is never charged', async () => {
    const db = makeDb({ fees: [feeRow()] })
    const fee = await claimed(db)
    db.tables.race_events[0].active = false
    const out = await chargeOneFee(db, fee, { nowMs: NOW })
    expect(out.result).toBe('unpublished')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db).status).toBe('pending')
  })

  it('(1) an event whose date has passed in the venue zone is skipped', async () => {
    const db = makeDb({ events: [event({ race_date: '2026-12-09' })], fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('skipped')
    expect(row(db)).toMatchObject({ status: 'skipped', charge_started_at: null })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(1) a retry with a recorded decline whose event date has passed is owed: outstanding, declined, the host told, no charge', async () => {
    const db = makeDb({
      events: [event({ race_date: '2026-12-09' })],
      fees: [feeRow({ status: 'retry_scheduled', attempts: 1, next_attempt_at: iso(NOW - 1), failure_code: 'card_declined', payment_method_id: 'pm_1' })],
    })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('outstanding')
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 1, failure_code: 'card_declined', charge_started_at: null, next_attempt_at: null })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'declined' }))
  })

  it('(1) a retry with a recorded decline whose event was cancelled (not live) and whose date has passed is skipped, nobody told', async () => {
    const db = makeDb({
      events: [event({ race_date: '2026-12-09', status: 'cancelled', active: false })],
      fees: [feeRow({ status: 'retry_scheduled', attempts: 1, next_attempt_at: iso(NOW - 1), failure_code: 'card_declined', payment_method_id: 'pm_1' })],
    })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('skipped')
    expect(row(db)).toMatchObject({ status: 'skipped', attempts: 1, charge_started_at: null })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(1) a fee that now resolves to 0 is skipped', async () => {
    const db = makeDb({ fees: [feeRow({ status: 'retry_scheduled', attempts: 1, next_attempt_at: iso(NOW - 1) })] })
    const fee = await claimed(db)
    db.tables.race_events[0].venue_hire_fee_cents = 0
    const out = await chargeOneFee(db, fee, { nowMs: NOW })
    expect(out.result).toBe('skipped')
    expect(row(db).status).toBe('skipped')
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('(1) a non-charge exit still settles a payment Stripe already took', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_ok', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE } }])
    const db = makeDb({ events: [event({ status: 'draft' })], fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('charged')
    expect(row(db)).toMatchObject({ status: 'charged', stripe_payment_intent_id: 'pi_ok' })
  })

  it('(2) a succeeded intent settles the row as charged with no new attempt', async () => {
    findFeePaymentIntents.mockResolvedValue([
      { id: 'pi_dead', status: 'canceled', amount: 15000, metadata: { hire_fee_id: FEE } },
      { id: 'pi_ok', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE } },
    ])
    const db = makeDb({ fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('charged')
    expect(findFeePaymentIntents).toHaveBeenCalledWith('cus_1', FEE)
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'charged', paid_via: 'auto', stripe_payment_intent_id: 'pi_ok', charged_at: iso(NOW), attempts: 0 })
    expect(notifyHireFeeCharged).toHaveBeenCalledTimes(1)
  })

  it('(2) a succeeded intent from Pay now settles as host_paid', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_host', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    const db = makeDb({ fees: [feeRow()] })
    await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(row(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid', stripe_payment_intent_id: 'pi_host' })
  })

  it('(2) a processing intent leaves the row charging, in doubt', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_p', status: 'processing', amount: 15000, metadata: { hire_fee_id: FEE } }])
    const db = makeDb({ fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('in_doubt')
    expect(row(db).status).toBe('charging')
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('(2) intents that need action, a new card or were cancelled are not payment: the charge goes ahead', async () => {
    findFeePaymentIntents.mockResolvedValue(['requires_action', 'requires_payment_method', 'canceled'].map((status, i) => ({ id: `pi_${i}`, status, amount: 15000, metadata: { hire_fee_id: FEE } })))
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('charged')
    expect(chargeSavedCard).toHaveBeenCalledTimes(1)
    // The open ones are cancelled first, so none can be paid later; a cancelled one is left alone.
    expect(cancelPaymentIntent.mock.calls.map(([id]) => id)).toEqual(['pi_0', 'pi_1'])
    expect(cancelPaymentIntent.mock.invocationCallOrder.at(-1)).toBeLessThan(chargeSavedCard.mock.invocationCallOrder[0])
  })

  it('(3) an open Pay now intent is cancelled before the off-session charge', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paynow', status: 'requires_confirmation', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('charged')
    expect(cancelPaymentIntent).toHaveBeenCalledWith('pi_paynow')
  })

  it('(3) an open intent that cannot be cancelled stops the charge: the row stays held, in doubt', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paynow', status: 'requires_payment_method', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    cancelPaymentIntent.mockRejectedValue(new Error('network'))
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('in_doubt')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'charging', attempts: 0 })
  })

  it('(3) an open intent Stripe refuses to cancel (it may just have succeeded) also stops the charge', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paynow', status: 'requires_action', amount: 15000, metadata: { hire_fee_id: FEE } }])
    cancelPaymentIntent.mockResolvedValue(false)
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('in_doubt')
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('(2) an unreadable Stripe list leaves the row charging, in doubt, with no charge', async () => {
    findFeePaymentIntents.mockRejectedValue(new Error('network'))
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('in_doubt')
    expect(row(db).status).toBe('charging')
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('(3) no saved card: outstanding with no_card, the host told, no attempt', async () => {
    const db = makeDb({ hosts: [host({ hire_payment_method_id: null })], fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('outstanding')
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'no_card', attempts: 0, charge_started_at: null })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'no_card' }))
  })

  it('(3) no consent: outstanding with no_card', async () => {
    const db = makeDb({ hosts: [host({ hire_consent_at: null })], fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('outstanding')
    expect(row(db).failure_code).toBe('no_card')
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('(4) a successful charge: the frozen card and amount, the description, charged, the host told', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    const out = await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(out.result).toBe('charged')
    expect(chargeSavedCard).toHaveBeenCalledWith({
      fee: expect.objectContaining({ id: FEE, amount_cents: 15000, payment_method_id: 'pm_1', attempts: 0 }),
      customerId: 'cus_1',
      description: 'Venue hire: Winter Throwdown, 2026-12-12',
    })
    expect(row(db)).toMatchObject({ status: 'charged', paid_via: 'auto', stripe_payment_intent_id: 'pi_ok', charged_at: iso(NOW) })
    expect(notifyHireFeeCharged).toHaveBeenCalledWith(db, expect.objectContaining({ fee: expect.objectContaining({ id: FEE, status: 'charged' }) }))
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(4) a retryable decline schedules the next attempt an hour on', async () => {
    chargeSavedCard.mockResolvedValue(retryDecline)
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('retry_scheduled')
    expect(row(db)).toMatchObject({ status: 'retry_scheduled', attempts: 1, next_attempt_at: iso(NOW + RETRY_GAP_MS), failure_code: 'card_declined', charge_started_at: null })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(4) a hard decline goes straight to outstanding and tells the host', async () => {
    chargeSavedCard.mockResolvedValue({ kind: 'declined', class: 'hard', code: 'expired_card', message: 'Expired', paymentIntentId: 'pi_x' })
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('outstanding')
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 1, failure_code: 'expired_card' })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'declined' }))
  })

  it('(4) a charge that throws leaves the row charging, in doubt, with nothing recorded', async () => {
    chargeSavedCard.mockRejectedValue(Object.assign(new Error('socket hang up'), { type: 'StripeConnectionError' }))
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('in_doubt')
    expect(row(db)).toMatchObject({ status: 'charging', attempts: 0, failure_code: null })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(4) a processing charge stays charging with its intent recorded', async () => {
    chargeSavedCard.mockResolvedValue({ kind: 'processing', paymentIntentId: 'pi_p' })
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('in_doubt')
    expect(row(db)).toMatchObject({ status: 'charging', stripe_payment_intent_id: 'pi_p', attempts: 0 })
  })

  it('(b) an invalid request from Stripe is a hard decline: outstanding, the host told', async () => {
    chargeSavedCard.mockRejectedValue(Object.assign(new Error('No such PaymentMethod'), { type: 'StripeInvalidRequestError', code: 'resource_missing' }))
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('outstanding')
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 1, failure_code: 'resource_missing' })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'declined' }))
  })

  it('(b) an invalid request with no code records invalid_request', async () => {
    chargeSavedCard.mockRejectedValue(Object.assign(new Error('bad'), { type: 'StripeInvalidRequestError' }))
    const db = makeDb({ fees: [feeRow()] })
    await chargeOneFee(db, await claimed(db), { nowMs: NOW })
    expect(row(db).failure_code).toBe('invalid_request')
  })

  it('(e) a manual retry makes one attempt: even a retryable decline ends outstanding', async () => {
    chargeSavedCard.mockResolvedValue(retryDecline)
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, failure_code: 'card_declined' })] })
    const fee = await claimFee(db, FEE, ['outstanding'], NOW)
    const out = await chargeOneFee(db, fee, { nowMs: NOW, manual: true })
    expect(out.result).toBe('outstanding')
    expect(chargeSavedCard).toHaveBeenCalledWith(expect.objectContaining({ fee: expect.objectContaining({ attempts: 4 }) }))
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 5, next_attempt_at: null })
  })

  it('HIREFEE.2: a manual retry whose card is replaced after the claim charges nothing and goes back to outstanding as it was', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, failure_code: 'card_declined', payment_method_id: 'pm_0' })] })
    const fee = await claimFee(db, FEE, ['outstanding'], NOW)
    db.tables.event_hosts[0].hire_payment_method_id = 'pm_2'
    expect((await chargeOneFee(db, fee, { nowMs: NOW, manual: true })).result).toBe('card_replaced')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 4, failure_code: 'card_declined', charge_started_at: null, next_attempt_at: null, payment_method_id: 'pm_0' })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(e) a manual retry that declines tells nobody: staff see the result on screen', async () => {
    chargeSavedCard.mockResolvedValue({ kind: 'declined', class: 'hard', code: 'expired_card', message: 'Expired', paymentIntentId: 'pi_dec' })
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, failure_code: 'card_declined' })] })
    const fee = await claimFee(db, FEE, ['outstanding'], NOW)
    expect((await chargeOneFee(db, fee, { nowMs: NOW, manual: true })).result).toBe('outstanding')
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'expired_card' })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(e) a manual retry on the first attempt also ends outstanding on a decline', async () => {
    chargeSavedCard.mockResolvedValue(retryDecline)
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW, manual: true })).result).toBe('outstanding')
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 1 })
  })

  const outstanding = (over = {}) => feeRow({ status: 'outstanding', attempts: 4, failure_code: 'card_declined', ...over })
  const manualRetry = async (db) => chargeOneFee(db, await claimFee(db, FEE, ['outstanding'], NOW), { nowMs: NOW, manual: true })

  it('(e) a manual retry after the event date still charges the frozen amount', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ events: [event({ race_date: '2026-12-05' })], fees: [outstanding()] })
    expect((await manualRetry(db)).result).toBe('charged')
    expect(chargeSavedCard).toHaveBeenCalledWith(expect.objectContaining({ fee: expect.objectContaining({ amount_cents: 15000 }) }))
    expect(row(db).status).toBe('charged')
  })

  it('(e) a manual retry charges the frozen amount though the fee now resolves to 0', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ events: [event({ venue_hire_fee_cents: 0 })], fees: [outstanding()] })
    expect((await manualRetry(db)).result).toBe('charged')
    expect(chargeSavedCard).toHaveBeenCalledWith(expect.objectContaining({ fee: expect.objectContaining({ amount_cents: 15000 }) }))
  })

  it('(e) a manual retry on an unpublished event makes no charge and returns the row to outstanding', async () => {
    const db = makeDb({ events: [event({ status: 'draft' })], fees: [outstanding()] })
    expect((await manualRetry(db)).result).toBe('not_live')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 4, charge_started_at: null, next_attempt_at: null })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(e) a manual retry with no card returns the row to outstanding, no_card, nobody notified', async () => {
    const db = makeDb({ hosts: [host({ hire_payment_method_id: null })], fees: [outstanding({ attempts: 0, failure_code: 'no_card' })] })
    expect((await manualRetry(db)).result).toBe('no_card')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 0 })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(e) a manual retry settles a payment Stripe already holds, with no new attempt', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_host', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    const db = makeDb({ events: [event({ status: 'draft', race_date: '2026-12-05' })], fees: [outstanding()] })
    expect((await manualRetry(db)).result).toBe('charged')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid' })
  })

  it('a notifier that throws never changes the recorded state', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    notifyHireFeeCharged.mockRejectedValueOnce(new Error('postmark down'))
    const db = makeDb({ fees: [feeRow()] })
    expect((await chargeOneFee(db, await claimed(db), { nowMs: NOW })).result).toBe('charged')
    expect(row(db).status).toBe('charged')
  })
})

// ── chargeDueHireFees ──────────────────────────────────────────────────────

describe('chargeDueHireFees', () => {
  const run = (db, nowMs) => chargeDueHireFees(db, { nowMs, budgetMs: 60_000 })

  it('four declines in a row end outstanding with attempts 4 and one outstanding notification', async () => {
    chargeSavedCard.mockResolvedValue(retryDecline)
    const db = makeDb({ fees: [feeRow()] })
    for (let i = 0; i < 4; i++) await run(db, NOW + i * RETRY_GAP_MS)
    // A fifth run finds nothing due.
    await run(db, NOW + 4 * RETRY_GAP_MS)
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 4, next_attempt_at: null })
    expect(chargeSavedCard.mock.calls.map(([a]) => a.fee.attempts)).toEqual([0, 1, 2, 3])
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
  })

  it('does not charge a pending row before it is due, nor a retry before its time', async () => {
    const db = makeDb({ fees: [feeRow({ charge_due_at: iso(NOW + 1000) })] })
    expect((await run(db, NOW)).due).toBe(0)
    db.tables.host_hire_fees[0] = feeRow({ status: 'retry_scheduled', attempts: 1, next_attempt_at: iso(NOW + 1000) })
    expect((await run(db, NOW)).due).toBe(0)
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('(c) a charge that keeps throwing is retried hourly, then after 24 hours goes outstanding once, with no further attempt', async () => {
    chargeSavedCard.mockRejectedValue(Object.assign(new Error('Stripe 500'), { type: 'StripeAPIError' }))
    const db = makeDb({ fees: [feeRow()] })
    for (let h = 0; h <= 26; h++) await run(db, NOW + h * 3_600_000)
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'in_doubt_timeout', attempts: 1, charge_started_at: null, next_attempt_at: null })
    // Runs at 0..24 h re-send the same attempt; from 25 h (past the 24 h limit) nothing is sent.
    expect(chargeSavedCard).toHaveBeenCalledTimes(25)
    expect(chargeSavedCard.mock.calls.every(([a]) => a.fee.attempts === 0)).toBe(true)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'in_doubt_timeout' }))
  })

  it('Review Focus 1: a charging row whose payment Stripe already took is settled, not charged again', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_ok', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE } }])
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - STUCK_CHARGING_MS - 1000), payment_method_id: 'pm_1' })] })
    const out = await run(db, NOW)
    expect(out.charged).toBe(1)
    expect(row(db)).toMatchObject({ status: 'charged', stripe_payment_intent_id: 'pi_ok' })
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('a charging row younger than the stuck limit is left alone', async () => {
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - 3 * 3_600_000), next_attempt_at: iso(NOW - 60_000), payment_method_id: 'pm_1' })] })
    expect((await run(db, NOW)).due).toBe(0)
    expect(findFeePaymentIntents).not.toHaveBeenCalled()
  })

  it('HIREFEE.2: a card replaced after the claim is never charged: the claim is released, no attempt spent, nobody told', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    const fee = await claimFee(db, FEE, ['pending'], NOW)
    db.tables.event_hosts[0].hire_payment_method_id = 'pm_2'
    expect((await chargeOneFee(db, fee, { nowMs: NOW })).result).toBe('card_replaced')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'pending', attempts: 0, charge_started_at: null, next_attempt_at: null, payment_method_id: null })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
    // The next run re-claims it with the host's current card.
    const out = await run(db, NOW + RETRY_GAP_MS)
    expect(out.charged).toBe(1)
    expect(chargeSavedCard).toHaveBeenCalledTimes(1)
    expect(chargeSavedCard.mock.calls[0][0].fee).toMatchObject({ payment_method_id: 'pm_2', attempts: 0 })
  })

  it('HIREFEE.2: a card replaced between the claim\'s host read and its write is never charged; a retry goes back to its own time', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const retryAt = iso(NOW - 1000)
    let swapped = false
    const db = makeDb({
      fees: [feeRow({ status: 'retry_scheduled', attempts: 1, payment_method_id: 'pm_0', next_attempt_at: retryAt })],
      errors: {
        host_hire_fees: {
          update: () => {
            if (!swapped) { swapped = true; db.tables.event_hosts[0].hire_payment_method_id = 'pm_2' }
            return null
          },
        },
      },
    })
    const out = await run(db, NOW)
    expect(out).toMatchObject({ due: 1, card_replaced: 1, charged: 0 })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'retry_scheduled', attempts: 1, next_attempt_at: retryAt, charge_started_at: null, payment_method_id: 'pm_0' })
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
    await run(db, NOW + 60_000)
    expect(chargeSavedCard.mock.calls[0][0].fee).toMatchObject({ payment_method_id: 'pm_2', attempts: 1 })
  })

  it('Review Focus 2: a stuck attempt is resumed with its frozen card while it is still the host\'s card', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({
      fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - STUCK_CHARGING_MS - 1000), payment_method_id: 'pm_1' })],
    })
    await run(db, NOW)
    expect(chargeSavedCard.mock.calls[0][0].fee).toMatchObject({ payment_method_id: 'pm_1', attempts: 0 })
  })

  it('a resumed attempt whose card the host has since replaced charges nothing: outstanding, no_card, notified, key spent', async () => {
    chargeSavedCard.mockRejectedValueOnce(Object.assign(new Error('Stripe 500'), { type: 'StripeAPIError' }))
    const db = makeDb({ fees: [feeRow()] })
    await run(db, NOW)
    db.tables.event_hosts[0].hire_payment_method_id = 'pm_2'
    const out = await run(db, NOW + 3_600_000)
    expect(out.outstanding).toBe(1)
    expect(chargeSavedCard).toHaveBeenCalledTimes(1)
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'no_card', attempts: 1 })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'no_card' }))
  })

  it('a resumed attempt whose card the host has since removed charges nothing: outstanding, no_card, notified, key spent', async () => {
    const db = makeDb({
      hosts: [host({ hire_payment_method_id: null })],
      fees: [feeRow({ status: 'charging', attempts: 1, charge_started_at: iso(NOW - STUCK_CHARGING_MS - 1000), payment_method_id: 'pm_1' })],
    })
    await run(db, NOW)
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'no_card', attempts: 2 })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
  })

  // ── a resumed in-doubt attempt (fix round 2) ──
  const throwing = () => Object.assign(new Error('Stripe 500'), { type: 'StripeAPIError' })
  const HOUR = 3_600_000

  it('A(1) a manual attempt left in doubt is resumed after the event date as the same attempt, never skipped', async () => {
    chargeSavedCard.mockRejectedValueOnce(throwing()).mockResolvedValueOnce(succeeded)
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, failure_code: 'card_declined' })] })
    const fee = await claimFee(db, FEE, ['outstanding'], NOW)
    expect((await chargeOneFee(db, fee, { nowMs: NOW, manual: true })).result).toBe('in_doubt')
    db.tables.race_events[0].race_date = '2026-12-09'
    await run(db, NOW + HOUR)
    expect(row(db)).toMatchObject({ status: 'charged', attempts: 4 })
    expect(chargeSavedCard.mock.calls.map(([a]) => [a.fee.attempts, a.fee.payment_method_id, a.fee.amount_cents])).toEqual([[4, 'pm_1', 15000], [4, 'pm_1', 15000]])
  })

  it('A(3) a manual attempt left in doubt and resumed by the run that declines still tells the host', async () => {
    chargeSavedCard.mockRejectedValueOnce(throwing()).mockResolvedValueOnce(retryDecline)
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, failure_code: 'card_declined' })] })
    const fee = await claimFee(db, FEE, ['outstanding'], NOW)
    expect((await chargeOneFee(db, fee, { nowMs: NOW, manual: true })).result).toBe('in_doubt')
    await run(db, NOW + HOUR)
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 5 })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'declined' }))
  })

  it('(c) a row in doubt past 24 hours whose Stripe list still fails is left charging and reaches error monitoring', async () => {
    findFeePaymentIntents.mockRejectedValue(Object.assign(new Error('No such customer'), { type: 'StripeInvalidRequestError', code: 'resource_missing' }))
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - IN_DOUBT_TIMEOUT_MS - 1000), payment_method_id: 'pm_1' })] })
    expect((await run(db, NOW)).in_doubt).toBe(1)
    expect(row(db).status).toBe('charging')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('host-hire-fees', expect.stringMatching(/24 hours/), expect.objectContaining({ feeId: FEE }))
  })

  it('(c) a row in doubt under 24 hours whose Stripe list fails only warns', async () => {
    findFeePaymentIntents.mockRejectedValue(new Error('timeout'))
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - STUCK_CHARGING_MS - 1000), next_attempt_at: iso(NOW - STUCK_CHARGING_MS - 1000), payment_method_id: 'pm_1' })] })
    expect((await run(db, NOW)).in_doubt).toBe(1)
    expect(logError).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalled()
  })

  it('A(1) a resumed attempt on a fee that now resolves to 0 still re-sends the frozen attempt', async () => {
    chargeSavedCard.mockRejectedValueOnce(throwing()).mockResolvedValueOnce(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    await run(db, NOW)
    db.tables.race_events[0].venue_hire_fee_cents = 0
    await run(db, NOW + HOUR)
    expect(row(db).status).toBe('charged')
    expect(chargeSavedCard.mock.calls[1][0].fee).toMatchObject({ attempts: 0, amount_cents: 15000 })
  })

  it('A(1) a resumed attempt on an event since moved to another host still re-sends the frozen attempt', async () => {
    chargeSavedCard.mockRejectedValueOnce(throwing()).mockResolvedValueOnce(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    await run(db, NOW)
    db.tables.race_events[0].host_id = '00000000-0000-4000-8000-0000000000c2'
    await run(db, NOW + HOUR)
    expect(row(db).status).toBe('charged')
    expect(chargeSavedCard.mock.calls[1][0].fee).toMatchObject({ attempts: 0, amount_cents: 15000, payment_method_id: 'pm_1' })
  })

  it('A(2) an automatic attempt in doubt, then unpublished: the resume ends outstanding, one notification, no charge', async () => {
    chargeSavedCard.mockRejectedValue(throwing())
    const db = makeDb({ fees: [feeRow()] })
    await run(db, NOW)
    db.tables.race_events[0].status = 'draft'
    const out = await run(db, NOW + HOUR)
    expect(out.outstanding).toBe(1)
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 1, charge_started_at: null, next_attempt_at: null })
    expect(chargeSavedCard).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'in_doubt_timeout' }))
  })

  it('A(2) a resumed attempt whose card or consent is gone ends outstanding, no_card, notified', async () => {
    chargeSavedCard.mockRejectedValue(throwing())
    const db = makeDb({ fees: [feeRow()] })
    await run(db, NOW)
    db.tables.event_hosts[0].hire_consent_at = null
    await run(db, NOW + HOUR)
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'no_card' })
    expect(chargeSavedCard).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'no_card' }))
  })

  it('A(3) a resumed attempt that declines below the maximum ends outstanding, not retry_scheduled', async () => {
    chargeSavedCard.mockRejectedValueOnce(throwing()).mockResolvedValueOnce(retryDecline)
    const db = makeDb({ fees: [feeRow()] })
    await run(db, NOW)
    const out = await run(db, NOW + HOUR)
    expect(out.outstanding).toBe(1)
    expect(row(db)).toMatchObject({ status: 'outstanding', attempts: 1, next_attempt_at: null })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'declined' }))
  })

  it('A(4) an attempt first started on race day that stays in doubt reaches in_doubt_timeout, not skipped', async () => {
    chargeSavedCard.mockRejectedValue(throwing())
    const db = makeDb({ events: [event({ race_date: '2026-12-10' })], fees: [feeRow()] })
    for (let h = 0; h <= 26; h++) await run(db, NOW + h * HOUR)
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'in_doubt_timeout' })
    expect(notifyHireFeeOutstanding).toHaveBeenCalledTimes(1)
  })

  it('B after an in_doubt_timeout a manual retry sends a fresh key (attempts one higher)', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow({ status: 'charging', attempts: 2, charge_started_at: iso(NOW - IN_DOUBT_TIMEOUT_MS - 1000), payment_method_id: 'pm_1' })] })
    await run(db, NOW)
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'in_doubt_timeout', attempts: 3 })
    const fee = await claimFee(db, FEE, ['outstanding'], NOW + HOUR)
    expect((await chargeOneFee(db, fee, { nowMs: NOW + HOUR, manual: true })).result).toBe('charged')
    expect(chargeSavedCard).toHaveBeenCalledTimes(1)
    expect(chargeSavedCard.mock.calls[0][0].fee.attempts).toBe(3)
  })

  it('(c) a row charging for over 24 hours with nothing at Stripe goes outstanding without a new attempt', async () => {
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - IN_DOUBT_TIMEOUT_MS - 1000), payment_method_id: 'pm_1' })] })
    const out = await run(db, NOW)
    expect(out.outstanding).toBe(1)
    expect(row(db)).toMatchObject({ status: 'outstanding', failure_code: 'in_doubt_timeout', charge_started_at: null, attempts: 1 })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeOutstanding).toHaveBeenCalledWith(db, expect.objectContaining({ reason: 'in_doubt_timeout' }))
  })

  it('(c) a row charging for over 24 hours whose payment succeeded is settled as charged', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_ok', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE } }])
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - IN_DOUBT_TIMEOUT_MS - 1000), payment_method_id: 'pm_1' })] })
    await run(db, NOW)
    expect(row(db).status).toBe('charged')
    expect(notifyHireFeeOutstanding).not.toHaveBeenCalled()
  })

  it('(c) a row charging for over 24 hours with a payment still processing is left in doubt', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_p', status: 'processing', amount: 15000, metadata: { hire_fee_id: FEE } }])
    const db = makeDb({ fees: [feeRow({ status: 'charging', charge_started_at: iso(NOW - IN_DOUBT_TIMEOUT_MS - 1000), payment_method_id: 'pm_1' })] })
    expect((await run(db, NOW)).in_doubt).toBe(1)
    expect(row(db).status).toBe('charging')
    expect(chargeSavedCard).not.toHaveBeenCalled()
  })

  it('the Pay now backstop settles an outstanding row whose payment succeeded', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_host', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, stripe_payment_intent_id: 'pi_host', updated_at: iso(NOW - 3_600_000) })] })
    const out = await run(db, NOW)
    expect(out.backstop_settled).toBe(1)
    expect(row(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid', stripe_payment_intent_id: 'pi_host' })
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeCharged).toHaveBeenCalledTimes(1)
  })

  it('the Pay now backstop never charges an outstanding row with no succeeded payment', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_dec', status: 'requires_payment_method', amount: 15000, metadata: { hire_fee_id: FEE } }])
    const db = makeDb({ fees: [feeRow({ status: 'outstanding', attempts: 4, stripe_payment_intent_id: 'pi_dec', updated_at: iso(NOW - 3_600_000) })] })
    await run(db, NOW)
    expect(row(db).status).toBe('outstanding')
    expect(chargeSavedCard).not.toHaveBeenCalled()
    expect(notifyHireFeeCharged).not.toHaveBeenCalled()
  })

  it('answers counts only: no ids, names or amounts', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const db = makeDb({ fees: [feeRow()] })
    const out = await run(db, NOW)
    expect(out.charged).toBe(1)
    for (const v of Object.values(out)) expect(typeof v).toBe('number')
  })

  it('one row that throws is counted and the run carries on', async () => {
    chargeSavedCard.mockResolvedValue(succeeded)
    const other = feeRow({ id: '00000000-0000-4000-8000-0000000000e2', race_event_id: EV2 })
    const BROKEN = '00000000-0000-4000-8000-0000000000c9'
    const db = makeDb({
      events: [event(), event({ id: EV2, slug: 'two' })],
      fees: [feeRow({ host_id: BROKEN }), other],
      errors: { event_hosts: { select: ({ filters }) => (filters.some((f) => f.value === BROKEN) ? { code: 'XX000', message: 'boom' } : null) } },
    })
    const out = await run(db, NOW)
    expect(out).toMatchObject({ due: 2, charged: 1, failed: 1 })
    expect(row(db).status).toBe('pending')
  })

  it('throws when the due read fails', async () => {
    const db = makeDb({ errors: { host_hire_fees: { select: { code: 'XX000', message: 'boom' } } } })
    await expect(run(db, NOW)).rejects.toThrow()
  })
})
