// @ts-check
// HIREFEE.1 — the venue hire fee I/O: keep one host_hire_fees row per
// fee-bearing event, and charge each fee on the host's saved card when it is
// due. The rules are pure in host-hire-fee.js; the only Stripe calls are in
// host-hire-stripe.js. The hourly cron (/api/cron/host-hire-fees) calls
// ensureHireFeeRows then chargeDueHireFees; staff Retry now calls claimFee then
// chargeOneFee(…, { manual: true }).
//
// NEVER TWICE. Every state change is a compare-and-set on the status it was
// read in, so two runs (or a run and a staff action) can never both own a fee.
// Before any attempt the server asks Stripe for the fee's PaymentIntents: one
// that succeeded settles the row with no new attempt, one still processing
// leaves it for the next run. `attempts` (part of the Stripe idempotency key)
// only rises when a decline has been RECORDED, so a resumed attempt replays the
// same key with the same frozen card and amount.
//
// THE CLAIM. While a row is `charging`, `charge_started_at` is when its current
// ATTEMPT began (stamped on a fresh claim, kept on a stuck re-claim, so the
// 24-hour in-doubt timeout is measured from it) and `next_attempt_at` is the
// claim's LEASE: every claim stamps it, a row is stuck once its lease is older
// than STUCK_CHARGING_MS, and every write to a held row is guarded on it.
//
// NEVER WHEN NOT LIVE. The event and host are read again after the claim; an
// event that is not published and active goes back to pending uncharged.

import { findFeePaymentIntents, chargeSavedCard, cancelPaymentIntent } from '@/lib/host-hire-stripe'
import { notifyHireFeeCharged, notifyHireFeeOutstanding } from '@/lib/host-hire-fee-notify'
import {
  STUCK_CHARGING_MS,
  resolveHireFeeCents,
  eventCarriesHireFee,
  hireFeeDueAtMs,
  patchAfterAttempt,
} from '@/lib/host-hire-fee'
import { eventIsPublic } from '@/lib/host-events'
import { getLocationZone, getLocationZones, dateKeyIn, addDaysISO } from '@/lib/location-time'
import { selectAll } from '@/lib/select-all'
import { logError, logWarn } from '@/lib/log'

const LOG_MODULE = 'host-hire-fees'

/**
 * A row left `charging` this long with nothing at Stripe goes to outstanding
 * WITHOUT a new attempt: Stripe keeps an idempotency key for about a day, so a
 * blind retry after that could charge twice.
 */
export const IN_DOUBT_TIMEOUT_MS = 24 * 60 * 60_000
/** The Pay now backstop re-checks outstanding rows touched this recently. */
export const BACKSTOP_WINDOW_MS = 7 * 24 * 60 * 60_000
/** One run takes at most this many due fees; the rest wait an hour. */
const CHARGE_BATCH = 100
const ID_CHUNK = 200

const FEE_COLUMNS =
  'id, race_event_id, host_id, organization_id, venue_location_id, amount_cents, currency, status, charge_due_at, attempts, next_attempt_at, charge_started_at, charged_at, payment_method_id, stripe_payment_intent_id, paid_via, failure_code, failure_message, updated_at'
const EVENT_COLUMNS = 'id, name, race_date, active, status, host_id, venue_location_id, held_offsite, venue_hire_fee_cents'
const HOST_COLUMNS = 'id, organization_id, venue_hire_fee_cents, stripe_customer_id, hire_payment_method_id, hire_consent_at'

/** @typedef {import('../../supabase/schema/database').Database['public']['Tables']['host_hire_fees']['Update']} FeeUpdate */

/** @param {number} ms */
const iso = (ms) => new Date(ms).toISOString()

/**
 * @template T
 * @param {T[]} arr
 * @param {number} n
 * @returns {T[][]}
 */
const chunk = (arr, n) => {
  const out = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

/**
 * @param {string} what
 * @param {{ code?: string|null } | null} error
 */
const dbError = (what, error) =>
  Object.assign(new Error(`host hire fees: ${what} failed (${error?.code ?? 'no code'})`), { code: error?.code ?? null })

// ── reads ──────────────────────────────────────────────────────────────────

/**
 * @param {import('@/lib/supabase').Db} db
 * @param {string} id
 */
async function readEvent(db, id) {
  const { data, error } = await db.from('race_events').select(EVENT_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw dbError('event read', error)
  return data
}

/**
 * @param {import('@/lib/supabase').Db} db
 * @param {string} id
 */
async function readHost(db, id) {
  const { data, error } = await db.from('event_hosts').select(HOST_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw dbError('host read', error)
  return data
}

/**
 * @param {import('@/lib/supabase').Db} db
 * @param {string} id
 */
async function readFee(db, id) {
  const { data, error } = await db.from('host_hire_fees').select(FEE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw dbError('fee read', error)
  return data
}

/**
 * Rows of `table` whose id is in `ids`, keyed by id.
 * @param {import('@/lib/supabase').Db} db
 * @param {'race_events'|'event_hosts'} table
 * @param {string} columns
 * @param {Array<string|null|undefined>} ids
 * @returns {Promise<Map<string, any>>}
 */
async function readByIds(db, table, columns, ids) {
  const out = new Map()
  for (const part of chunk(/** @type {string[]} */ ([...new Set(ids.filter(Boolean))]), ID_CHUNK)) {
    const { data, error } = await db.from(table).select(columns).in('id', part).limit(ID_CHUNK)
    if (error) throw dbError(`${table} read`, error)
    for (const r of /** @type {any[]} */ (data || [])) out.set(r.id, r)
  }
  return out
}

// ── rows ───────────────────────────────────────────────────────────────────

/**
 * One row per fee-bearing event. Inserts a `pending` row for each live event
 * (published and active) that carries a fee and has not passed in its venue's
 * zone, due at 09:00 two days before (an event that first qualifies inside the
 * window is due at once). A `pending` row whose date, studio or (before any
 * attempt) fee changed is re-timed and re-priced; one whose event no longer
 * carries a fee is removed (deleted when nothing was ever attempted, else
 * marked skipped). Rows in any other status are never touched. Throws on a
 * read or write failure.
 *
 * @param {import('@/lib/supabase').Db} db
 * @param {{ nowMs?: number }} [opts]
 * @returns {Promise<{ inserted: number, retimed: number, removed: number }>}
 */
export async function ensureHireFeeRows(db, { nowMs = Date.now() } = {}) {
  // A UTC-dated pre-filter one day wide of every zone; the exact "has it
  // passed" test below is done in each venue's own zone.
  const fromDate = addDaysISO(iso(nowMs).slice(0, 10), -1)
  const live = await selectAll((from, to) => db
    .from('race_events')
    .select(EVENT_COLUMNS)
    .not('host_id', 'is', null)
    .not('venue_location_id', 'is', null)
    .eq('held_offsite', false)
    .eq('active', true)
    .eq('status', 'published')
    .gte('race_date', fromDate)
    .order('id')
    .range(from, to))

  const pending = await selectAll((from, to) => db
    .from('host_hire_fees')
    .select(FEE_COLUMNS)
    .eq('status', 'pending')
    .order('id')
    .range(from, to))

  const eventById = new Map(live.map((e) => [e.id, e]))
  const missing = pending.map((f) => f.race_event_id).filter((id) => !eventById.has(id))
  for (const [id, e] of await readByIds(db, 'race_events', EVENT_COLUMNS, missing)) eventById.set(id, e)

  // Which live events already have a row, in any status.
  const hasRow = new Set(pending.map((f) => f.race_event_id))
  for (const part of chunk(live.map((e) => e.id).filter((id) => !hasRow.has(id)), ID_CHUNK)) {
    const { data, error } = await db.from('host_hire_fees').select('race_event_id').in('race_event_id', part).limit(ID_CHUNK)
    if (error) throw dbError('existing rows read', error)
    for (const r of data || []) hasRow.add(r.race_event_id)
  }

  const events = [...eventById.values()]
  const hosts = await readByIds(db, 'event_hosts', HOST_COLUMNS, [...events.map((e) => e.host_id), ...pending.map((f) => f.host_id)])
  const zones = await getLocationZones(db, events.map((e) => e.venue_location_id), { nowMs })
  /** @param {string|null} id */
  const zoneOf = (id) => zones.get(id ?? '')
  /** @param {string|null} id */
  const hostOf = (id) => hosts.get(id ?? '')

  const toInsert = []
  for (const e of live) {
    if (hasRow.has(e.id)) continue
    const host = hostOf(e.host_id)
    if (!host || !eventCarriesHireFee(e, host)) continue
    const zone = zoneOf(e.venue_location_id)
    if (!e.race_date || e.race_date < dateKeyIn(nowMs, zone)) continue
    const dueMs = hireFeeDueAtMs(e.race_date, zone)
    if (dueMs == null) continue
    toInsert.push({
      race_event_id: e.id,
      host_id: host.id,
      organization_id: host.organization_id,
      venue_location_id: e.venue_location_id,
      amount_cents: resolveHireFeeCents(e, host),
      status: 'pending',
      attempts: 0,
      charge_due_at: iso(dueMs),
    })
  }

  let inserted = 0
  for (const part of chunk(toInsert, ID_CHUNK)) {
    const { data, error } = await db
      .from('host_hire_fees')
      .upsert(part, { onConflict: 'race_event_id', ignoreDuplicates: true })
      .select('id')
    if (error) throw dbError('insert', error)
    inserted += (data || []).length
  }

  let retimed = 0
  let removed = 0
  for (const fee of pending) {
    const e = eventById.get(fee.race_event_id)
    if (!e) continue // the event was not read: leave its row (an event with a fee row cannot be deleted, mig 900)
    const host = hosts.get(fee.host_id)
    if (!host || e.host_id !== fee.host_id || !eventCarriesHireFee(e, host)) {
      removed += await removePending(db, fee)
      continue
    }
    const dueMs = hireFeeDueAtMs(e.race_date, zoneOf(e.venue_location_id))
    if (dueMs == null) continue
    /** @type {FeeUpdate} */
    const patch = {}
    if (Date.parse(fee.charge_due_at) !== dueMs) patch.charge_due_at = iso(dueMs)
    if (e.venue_location_id !== fee.venue_location_id) patch.venue_location_id = e.venue_location_id
    const amount = resolveHireFeeCents(e, host)
    if (fee.attempts === 0 && amount !== fee.amount_cents) patch.amount_cents = amount
    if (!Object.keys(patch).length) continue
    const { data, error } = await db
      .from('host_hire_fees')
      .update(patch)
      .eq('id', fee.id)
      .eq('status', 'pending')
      .eq('attempts', fee.attempts)
      .select('id')
    if (error) throw dbError('re-time', error)
    retimed += (data || []).length
  }

  return { inserted, retimed, removed }
}

/**
 * A pending row whose event no longer carries a fee: deleted when nothing was
 * ever attempted, else kept as skipped (its history stays readable).
 * @param {import('@/lib/supabase').Db} db
 * @param {{ id: string, attempts: number, stripe_payment_intent_id: string|null }} fee
 * @returns {Promise<number>} rows removed
 */
async function removePending(db, fee) {
  const untouched = fee.attempts === 0 && !fee.stripe_payment_intent_id
  const q = untouched
    ? db.from('host_hire_fees').delete().eq('id', fee.id).eq('status', 'pending').eq('attempts', 0)
    : db.from('host_hire_fees').update({ status: 'skipped', next_attempt_at: null }).eq('id', fee.id).eq('status', 'pending')
  const { data, error } = await q.select('id')
  if (error) throw dbError('remove', error)
  return (data || []).length
}

// ── claims ─────────────────────────────────────────────────────────────────

/**
 * Claim one fee for an attempt: a compare-and-set to `charging` from the
 * status (and attempts) it was read in, stamping the lease (`next_attempt_at`)
 * and, on a fresh claim, the attempt start (`charge_started_at`). A `charging`
 * row can be claimed only once it is stuck (its lease older than
 * STUCK_CHARGING_MS, or none), guarded on its old lease; it keeps its attempt
 * start and the card and amount its attempt was frozen with. Any other claim
 * takes the host's current card, and the first automatic attempt (attempts 0,
 * not from outstanding, whose frozen amount is what is owed) also freezes the
 * fee as it resolves now.
 *
 * @param {import('@/lib/supabase').Db} db
 * @param {string} feeId
 * @param {string[]} fromStatuses
 * @param {number} [nowMs]
 * @returns {Promise<any|null>} the claimed row, or null when it is not claimable or someone else has it
 */
export async function claimFee(db, feeId, fromStatuses, nowMs = Date.now()) {
  const fee = await readFee(db, feeId)
  if (!fee || !fromStatuses.includes(fee.status)) return null
  const stuck = fee.status === 'charging'
  if (stuck && fee.next_attempt_at && nowMs - Date.parse(fee.next_attempt_at) < STUCK_CHARGING_MS) return null

  /** @type {FeeUpdate} */
  const patch = { status: 'charging', next_attempt_at: iso(nowMs) }
  if (!stuck) {
    patch.charge_started_at = iso(nowMs)
    const host = await readHost(db, fee.host_id)
    patch.payment_method_id = host?.hire_payment_method_id ?? null
    if (fee.attempts === 0 && fee.status !== 'outstanding') {
      const event = await readEvent(db, fee.race_event_id)
      const amount = resolveHireFeeCents(event, host)
      if (amount > 0) patch.amount_cents = amount
    }
  }

  let q = db
    .from('host_hire_fees')
    .update(patch)
    .eq('id', fee.id)
    .eq('status', fee.status)
    .eq('attempts', fee.attempts)
  if (stuck) q = fee.next_attempt_at ? q.eq('next_attempt_at', fee.next_attempt_at) : q.is('next_attempt_at', null)
  const { data, error } = await q.select(FEE_COLUMNS)
  if (error) throw dbError('claim', error)
  if (!data || data.length !== 1) return null
  // What a fresh claim overwrote, so a claim whose frozen card is no longer
  // the host's card can be released as it was (releaseClaim). Not a column.
  const claimedFrom = {
    status: fee.status, next_attempt_at: fee.next_attempt_at ?? null, charge_started_at: fee.charge_started_at ?? null,
    payment_method_id: fee.payment_method_id ?? null, amount_cents: fee.amount_cents,
  }
  return { ...data[0], claimed_from: claimedFrom }
}

// ── one charge ─────────────────────────────────────────────────────────────

/**
 * Release a fresh or manual claim whose frozen card is no longer the host's
 * card: the row goes back to the status (and lease, attempt start, card and
 * amount) it had before the claim, with no attempt spent and nobody told, so
 * the next claim freezes the host's current card. A row with no record of
 * what it was claimed from stays charging (never charged here); the run
 * resumes it later, and a resumed attempt never charges a replaced card.
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee
 * @returns {Promise<{ result: 'card_replaced'|'in_doubt' }>}
 */
async function releaseClaim(db, fee) {
  const from = fee.claimed_from
  if (!from || from.status === 'charging') {
    logWarn(LOG_MODULE, 'a claim whose card was replaced could not be released; left for the run', { feeId: fee.id })
    return { result: 'in_doubt' }
  }
  const written = await writeHeld(db, fee, {
    status: from.status, next_attempt_at: from.next_attempt_at, charge_started_at: from.charge_started_at,
    payment_method_id: from.payment_method_id, amount_cents: from.amount_cents,
  })
  return { result: written ? 'card_replaced' : 'in_doubt' }
}

/**
 * Write a patch to a fee this run holds (status charging, our claim's lease).
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee
 * @param {FeeUpdate} patch
 * @returns {Promise<any|null>} the written row, or null when it was not written
 */
async function writeHeld(db, fee, patch) {
  let q = db.from('host_hire_fees').update(patch).eq('id', fee.id).eq('status', 'charging')
  q = fee.next_attempt_at ? q.eq('next_attempt_at', fee.next_attempt_at) : q.is('next_attempt_at', null)
  const { data, error } = await q.select(FEE_COLUMNS)
  if (error || !data?.length) {
    logError(LOG_MODULE, 'fee outcome not recorded; the next run reconciles it with Stripe', {
      feeId: fee.id, status: patch.status ?? null, code: error?.code ?? 'zero_rows',
    })
    return null
  }
  return data[0]
}

/**
 * @param {string} what
 * @param {() => Promise<unknown>} call
 */
async function safeNotify(what, call) {
  try {
    await call()
  } catch (err) {
    logWarn(LOG_MODULE, `${what} notification failed`, { code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.name ?? 'threw' })
  }
}

/**
 * What Stripe already holds for this fee: a succeeded intent (paid), one still
 * processing (on its way), or nothing that counts as payment, with the ids of
 * the intents still open (one a host could yet confirm, such as Pay now).
 * @param {string|null|undefined} customerId
 * @param {string} feeId
 * @returns {Promise<{ kind: 'paid', intent: { id: string, metadata?: Record<string, string> } } | { kind: 'processing' } | { kind: 'none', openIds: string[] }>}
 */
async function stripeState(customerId, feeId) {
  if (!customerId) return { kind: 'none', openIds: [] }
  const intents = await findFeePaymentIntents(customerId, feeId)
  const paid = intents.find((pi) => pi.status === 'succeeded')
  if (paid) return { kind: 'paid', intent: paid }
  if (intents.some((pi) => pi.status === 'processing' || pi.status === 'requires_capture')) return { kind: 'processing' }
  return { kind: 'none', openIds: intents.filter((pi) => OPEN_INTENT_STATUSES.has(pi.status)).map((pi) => pi.id) }
}

/** Intents that could still be paid later; cancelled before any off-session attempt. */
const OPEN_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action'])

/**
 * Cancel every open intent for the fee, so none (a Pay now page left open, say)
 * can be paid after the off-session charge. → false when any could not be
 * cancelled: it may just have succeeded, so no charge may be made.
 * @param {string} feeId
 * @param {string[]} ids
 */
async function cancelOpenIntents(feeId, ids) {
  for (const id of ids) {
    let cancelled = false
    try {
      cancelled = await cancelPaymentIntent(id)
    } catch (err) {
      logWarn(LOG_MODULE, 'could not cancel an open payment for the fee', { feeId, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.type ?? 'threw' })
    }
    if (!cancelled) return false
  }
  return true
}

/**
 * Settle a held fee as charged from an intent Stripe says succeeded.
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee
 * @param {{ id: string, metadata?: Record<string, string> }} intent
 * @param {{ event: any, host: any, nowMs: number }} ctx
 */
async function settleFromIntent(db, fee, intent, { event, host, nowMs }) {
  const paidVia = intent.metadata?.paid_via === 'host_paid' ? 'host_paid' : 'auto'
  const written = await writeHeld(db, fee, patchAfterAttempt({ fee, outcome: { kind: 'succeeded', paymentIntentId: intent.id, paidVia }, nowMs }))
  if (!written) return { result: /** @type {const} */ ('in_doubt') }
  await safeNotify('charged', () => notifyHireFeeCharged(db, { fee: written, event, host }))
  return { result: /** @type {const} */ ('charged') }
}

/**
 * Move a held fee to outstanding with no new attempt, and tell the host.
 * `spendAttempt`: the attempt in doubt may have sent its key; Stripe has just
 * been listed with nothing succeeded or processing (and open intents are
 * cancelled before any later send), so `attempts` rises and the next attempt
 * uses a fresh key.
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee
 * @param {{ event: any, host: any, code: string, message: string, reason: 'no_card'|'in_doubt_timeout', spendAttempt?: boolean }} ctx
 */
async function outstandingWithoutAttempt(db, fee, { event, host, code, message, reason, spendAttempt = false }) {
  const written = await writeHeld(db, fee, {
    status: 'outstanding', failure_code: code, failure_message: message, charge_started_at: null, next_attempt_at: null,
    ...(spendAttempt ? { attempts: fee.attempts + 1 } : {}),
  })
  if (!written) return { result: /** @type {const} */ ('in_doubt') }
  await safeNotify('outstanding', () => notifyHireFeeOutstanding(db, { fee: written, event, host, reason }))
  return { result: /** @type {const} */ ('outstanding') }
}

/**
 * The attempt for one claimed fee (status `charging`), in this order:
 *   (1) re-read the event and host: a date passed in the venue's zone →
 *       skipped, or outstanding (declined, the host told) when a decline is
 *       already recorded (attempts > 0) and the event is live; not live →
 *       back to pending; no fee
 *       any more → skipped (each after checking Stripe holds no payment for it);
 *   (2) Stripe: a succeeded intent settles the fee, one processing leaves it;
 *   (3) the card frozen at the claim no longer the host's card → the claim
 *       released as it was (card_replaced: no attempt, nobody told); then no
 *       card or no consent → outstanding (no_card), the host told;
 *   (4) one off-session charge, its answer recorded through patchAfterAttempt;
 *       a throw leaves the row charging for the next run, except Stripe's
 *       invalid request (no charge was made), recorded as a hard decline;
 *   (5) the host told on charged and on reaching outstanding.
 * `manual` (staff Retry now on an outstanding fee) is one attempt on the
 * frozen amount: step (1) only asks that the event is live, a passed date, a
 * changed host or a fee now resolving to 0 do not block it, and any exit with
 * no charge (not_live, no_card) returns the row to outstanding unnotified;
 * any decline ends outstanding, also unnotified (no host email, no ops
 * alert: staff see the result on screen). A charge still sends the receipt.
 * `resumed` (the run, for a stuck re-claim: an attempt left in doubt,
 * whoever started it) re-sends the same attempt with the same semantics as a
 * manual one: no date, fee or host check, never skipped or pending, and every
 * ending other than charged is outstanding, notified (the host may not have
 * been told): no_card for a missing card or consent (or a frozen card that is
 * no longer the host's card), in_doubt_timeout for an
 * event no longer live, declined for any decline. Those no-charge endings
 * spend the attempt's key (see outstandingWithoutAttempt).
 * `timedOut` (a resumed row charging past IN_DOUBT_TIMEOUT_MS) makes no
 * attempt: with nothing at Stripe the fee goes outstanding (in_doubt_timeout).
 *
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee  a row claimFee returned
 * @param {{ nowMs?: number, manual?: boolean, resumed?: boolean, timedOut?: boolean }} [opts]
 * @returns {Promise<{ result: 'charged'|'retry_scheduled'|'outstanding'|'skipped'|'unpublished'|'in_doubt'|'not_live'|'no_card'|'card_replaced' }>}
 */
export async function chargeOneFee(db, fee, { nowMs = Date.now(), manual = false, resumed = false, timedOut = false } = {}) {
  const event = await readEvent(db, fee.race_event_id)
  const host = await readHost(db, fee.host_id)
  const customerId = host?.stripe_customer_id ?? null

  // (1) Is there still a fee to take, now?
  /** @type {null | 'skipped' | 'unpublished' | 'date_passed_owed'} */
  let exit = null
  if (manual || resumed) {
    // An outstanding debt or an attempt already under way: only "is the event
    // live" is asked, after Stripe below.
  } else if (!event || !host || event.host_id !== fee.host_id || !eventCarriesHireFee(event, host)) {
    exit = 'skipped'
  } else {
    const zone = await getLocationZone(db, event.venue_location_id ?? fee.venue_location_id, { nowMs })
    // A passed date with a decline already recorded on a live event is a debt,
    // not a skip: the fee was tried and owed. Never attempted, or the event no
    // longer live (cancelled, unpublished), is skipped.
    if (!event.race_date || event.race_date < dateKeyIn(nowMs, zone)) exit = fee.attempts > 0 && eventIsPublic(event) ? 'date_passed_owed' : 'skipped'
    else if (!eventIsPublic(event)) exit = 'unpublished'
  }

  // (2) What Stripe already holds for this fee. Asked before a non-charge
  // exit too: a run that died after Stripe took the money must still record it.
  let held
  try {
    held = await stripeState(customerId, fee.id)
  } catch (err) {
    const code = /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.type ?? 'threw'
    if (resumed && timedOut) {
      // Past the in-doubt limit and still unreadable: the row stays charging
      // (without the list nobody knows whether it was paid), so a person must look.
      logError(LOG_MODULE, 'a fee in doubt for over 24 hours still cannot be checked at Stripe; left charging', { feeId: fee.id, code })
    } else {
      logWarn(LOG_MODULE, 'could not list the fee\'s payments; left for the next run', { feeId: fee.id, code })
    }
    return { result: 'in_doubt' }
  }
  if (held.kind === 'paid') return settleFromIntent(db, fee, held.intent, { event, host, nowMs })
  if (held.kind === 'processing') return { result: 'in_doubt' }

  if (resumed && timedOut) {
    return outstandingWithoutAttempt(db, fee, {
      event, host, reason: 'in_doubt_timeout', code: 'in_doubt_timeout', spendAttempt: true,
      message: 'The charge was left unconfirmed for over a day and was not retried',
    })
  }

  if (resumed) {
    if (!event || !eventIsPublic(event)) {
      return outstandingWithoutAttempt(db, fee, {
        event, host, reason: 'in_doubt_timeout', code: 'not_live', spendAttempt: true,
        message: 'The event was not live when the unconfirmed charge was resumed',
      })
    }
    // The frozen card must still be the host's card: one replaced or removed
    // since the attempt began is never charged.
    if (!customerId || !fee.payment_method_id || !host?.hire_consent_at || host.hire_payment_method_id !== fee.payment_method_id) {
      return outstandingWithoutAttempt(db, fee, {
        event, host, reason: 'no_card', code: 'no_card', spendAttempt: true,
        message: 'No saved card or no consent on file when the unconfirmed charge was resumed',
      })
    }
  } else if (manual) {
    /** @type {null | 'not_live' | 'no_card'} */
    let stop = null
    if (!event || !eventIsPublic(event)) stop = 'not_live'
    else if (!customerId || !fee.payment_method_id || !host?.hire_consent_at) stop = 'no_card'
    if (stop) {
      const written = await writeHeld(db, fee, { status: 'outstanding', charge_started_at: null, next_attempt_at: null })
      return { result: written ? stop : 'in_doubt' }
    }
  }

  if (exit === 'unpublished') {
    const written = await writeHeld(db, fee, { status: 'pending', charge_started_at: null, next_attempt_at: null })
    return { result: written ? 'unpublished' : 'in_doubt' }
  }
  if (exit === 'skipped') {
    const written = await writeHeld(db, fee, { status: 'skipped', charge_started_at: null, next_attempt_at: null })
    return { result: written ? 'skipped' : 'in_doubt' }
  }
  if (exit === 'date_passed_owed') {
    const written = await writeHeld(db, fee, { status: 'outstanding', charge_started_at: null, next_attempt_at: null })
    if (!written) return { result: 'in_doubt' }
    await safeNotify('outstanding', () => notifyHireFeeOutstanding(db, { fee: written, event, host, reason: 'declined' }))
    return { result: 'outstanding' }
  }

  // (3) The card frozen at the claim must still be the host's card: one
  // replaced (or removed) since is never charged. A fresh or manual claim is
  // released as it was, with no attempt spent (the resumed branch above ends
  // outstanding instead).
  if (!resumed && (host?.hire_payment_method_id ?? null) !== (fee.payment_method_id ?? null)) return releaseClaim(db, fee)

  // A card and a consent, or no attempt.
  if (!customerId || !fee.payment_method_id || !host?.hire_consent_at) {
    return outstandingWithoutAttempt(db, fee, {
      event, host, reason: 'no_card', code: 'no_card', message: 'No saved card or no consent on file',
    })
  }

  // (4) The charge, once no open intent for the fee can be paid behind it.
  if (!(await cancelOpenIntents(fee.id, held.openIds))) return { result: 'in_doubt' }
  let outcome
  try {
    outcome = await chargeSavedCard({ fee, customerId, description: `Venue hire: ${event?.name}, ${event?.race_date}` })
  } catch (err) {
    const e = /** @type {any} */ (err)
    if (e?.type !== 'StripeInvalidRequestError') {
      logWarn(LOG_MODULE, 'charge attempt in doubt; the next run reconciles it with Stripe', { feeId: fee.id, code: e?.code ?? e?.type ?? 'threw' })
      return { result: 'in_doubt' }
    }
    // Stripe refused the request outright (a detached card, say): nothing was charged.
    outcome = { kind: 'declined', class: 'hard', code: e.code || 'invalid_request', message: e.message ?? null, paymentIntentId: e.payment_intent?.id }
  }

  /** @type {FeeUpdate} */
  const patch = patchAfterAttempt({ fee, outcome, nowMs })
  if ((manual || resumed) && patch.status === 'retry_scheduled') Object.assign(patch, { status: 'outstanding', next_attempt_at: null })
  const written = await writeHeld(db, fee, patch)
  if (!written) return { result: 'in_doubt' }

  // (5) Tell the host.
  if (written.status === 'charged') {
    await safeNotify('charged', () => notifyHireFeeCharged(db, { fee: written, event, host }))
    return { result: 'charged' }
  }
  if (written.status === 'outstanding') {
    // A direct staff Retry now that declines tells nobody: staff see the
    // result on screen. A resumed attempt may never have been seen, so it does.
    if (!(manual && !resumed)) {
      await safeNotify('outstanding', () => notifyHireFeeOutstanding(db, { fee: written, event, host, reason: 'declined' }))
    }
    return { result: 'outstanding' }
  }
  if (written.status === 'retry_scheduled') return { result: 'retry_scheduled' }
  return { result: 'in_doubt' } // processing: still charging
}

// ── the Pay now backstop ───────────────────────────────────────────────────

/**
 * An outstanding fee with a payment in flight (Pay now, closed tab): settled
 * as charged when Stripe lists a succeeded intent for it. Never charges.
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee
 * @param {number} nowMs
 * @returns {Promise<boolean>} settled
 */
async function settleOutstandingIfPaid(db, fee, nowMs) {
  const host = await readHost(db, fee.host_id)
  const held = await stripeState(host?.stripe_customer_id, fee.id)
  if (held.kind !== 'paid') return false
  const paidVia = held.intent.metadata?.paid_via === 'host_paid' ? 'host_paid' : 'auto'
  return !!(await settleOutstandingFee(db, fee, { paymentIntentId: held.intent.id, paidVia, host, nowMs }))
}

/**
 * Settle an `outstanding` fee as charged from a payment Stripe has already
 * said succeeded: a compare-and-set on status outstanding, then the host told
 * (a notifier failure is logged, never thrown). The Pay now backstop above and
 * the host's Pay now routes (/api/host/billing/fees/[id]/pay[/confirm]) share
 * it. Never charges. `event` may be passed by a caller that already read it;
 * when omitted it is read after the write, as the backstop always did.
 * @param {import('@/lib/supabase').Db} db
 * @param {any} fee
 * @param {{ paymentIntentId: string, paidVia: 'auto'|'host_paid', host: any, event?: any, nowMs?: number }} opts
 * @returns {Promise<any|null>} the written row, or null when the row was no longer outstanding
 */
export async function settleOutstandingFee(db, fee, { paymentIntentId, paidVia, host, event, nowMs = Date.now() }) {
  const patch = patchAfterAttempt({ fee, outcome: { kind: 'succeeded', paymentIntentId, paidVia }, nowMs })
  const { data, error } = await db
    .from('host_hire_fees')
    .update(patch)
    .eq('id', fee.id)
    .eq('status', 'outstanding')
    .select(FEE_COLUMNS)
  if (error) throw dbError('settle', error)
  if (!data?.length) return null
  const ev = event === undefined ? await readEvent(db, fee.race_event_id) : event
  await safeNotify('charged', () => notifyHireFeeCharged(db, { fee: data[0], event: ev, host }))
  return data[0]
}

// ── the run ────────────────────────────────────────────────────────────────

/**
 * Charge every fee that is due: pending past its due time, a retry past its
 * time, a charge stuck in `charging` past STUCK_CHARGING_MS (resumed with its
 * own key; past IN_DOUBT_TIMEOUT_MS, reconciled with no new attempt), and the
 * Pay now backstop for outstanding fees with a payment on file. One fee
 * failing is counted in `failed` and the run carries on. Throws only when a
 * due read fails.
 *
 * @param {import('@/lib/supabase').Db} db
 * @param {{ nowMs?: number, budgetMs?: number }} [opts]
 * @returns {Promise<Record<string, number>>} counts only
 */
export async function chargeDueHireFees(db, { nowMs = Date.now(), budgetMs = 240_000 } = {}) {
  const started = Date.now()
  const nowIso = iso(nowMs)
  const leaseIso = iso(nowMs - STUCK_CHARGING_MS)
  /** @type {Record<string, number>} */
  const counts = {
    due: 0, charged: 0, retry_scheduled: 0, outstanding: 0, skipped: 0, unpublished: 0, in_doubt: 0, card_replaced: 0,
    claimed_elsewhere: 0, failed: 0, backstop_checked: 0, backstop_settled: 0, deferred_budget: 0,
  }

  const { data: due, error } = await db
    .from('host_hire_fees')
    .select(FEE_COLUMNS)
    .or(`and(status.eq.pending,charge_due_at.lte.${nowIso}),and(status.eq.retry_scheduled,next_attempt_at.lte.${nowIso}),and(status.eq.charging,or(next_attempt_at.lt.${leaseIso},next_attempt_at.is.null))`)
    .order('charge_due_at')
    .order('id')
    .limit(CHARGE_BATCH)
  if (error) throw dbError('due read', error)
  counts.due = (due || []).length

  for (const [i, fee] of (due || []).entries()) {
    if (Date.now() - started > budgetMs) { counts.deferred_budget += counts.due - i; break }
    try {
      // The attempt began over a day ago (re-claims keep its start): no re-send.
      const timedOut = fee.status === 'charging' && !!fee.charge_started_at && nowMs - Date.parse(fee.charge_started_at) > IN_DOUBT_TIMEOUT_MS
      const claimed = await claimFee(db, fee.id, [fee.status], nowMs)
      if (!claimed) { counts.claimed_elsewhere++; continue }
      // A stuck re-claim resumes an attempt already under way (automatic or
      // manual): it takes the manual semantics and never skips the debt.
      const { result } = await chargeOneFee(db, claimed, { nowMs, resumed: fee.status === 'charging', timedOut })
      counts[result]++
    } catch (err) {
      counts.failed++
      logError(LOG_MODULE, 'fee run failed for one fee', { feeId: fee.id, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.name ?? 'threw' })
    }
  }

  const { data: owed, error: owedErr } = await db
    .from('host_hire_fees')
    .select(FEE_COLUMNS)
    .eq('status', 'outstanding')
    .not('stripe_payment_intent_id', 'is', null)
    .gte('updated_at', iso(nowMs - BACKSTOP_WINDOW_MS))
    .order('updated_at')
    .order('id')
    .limit(CHARGE_BATCH)
  if (owedErr) throw dbError('backstop read', owedErr)
  for (const fee of owed || []) {
    if (Date.now() - started > budgetMs) { counts.deferred_budget++; continue }
    counts.backstop_checked++
    try {
      if (await settleOutstandingIfPaid(db, fee, nowMs)) counts.backstop_settled++
    } catch (err) {
      counts.failed++
      logError(LOG_MODULE, 'Pay now backstop failed for one fee', { feeId: fee.id, code: /** @type {any} */ (err)?.code ?? /** @type {any} */ (err)?.name ?? 'threw' })
    }
  }

  return counts
}
