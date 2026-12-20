// STRIPERECON.1 — the backstop for a lost Stripe Checkout webhook.
//
// A third-party host's event tickets are paid by a Stripe Checkout Session, a
// direct charge on the host's connected account. Before this, a session whose
// webhook never landed was recovered only if the buyer kept the status page
// open: the money was taken and the row stayed pending. Only the Revolut rail
// had a reconcile (src/lib/revolut-reconcile.js, whose design this mirrors).
// /api/cron/stripe-reconcile (every 15 minutes) runs runStripeReconcile(): it
// lists the Stripe-backed rows still waiting on the provider, asks Stripe for
// each session's state (the adapter's getPayment, on the row's connected
// account) and applies it through THE SAME helpers the Stripe webhook uses
// (src/lib/stripe-checkout-settle.js), so the side effects and their
// idempotency are identical:
//
//   race_payment  race_payments 'pending', provider 'stripe_connect', with a
//                 session id and a connected account: entries AND move_gap
//                 price differences
//                 → settleStripeRacePayment (mark, then the confirmations or
//                   the gap receipt) / releaseStripeRacePayment
//   donation      donations 'awaiting_payment', provider 'stripe_connect'
//                 → settleStripeDonation (mark, re-read, paid side effects) /
//                   releaseStripeDonation
//
// A new sale table on the Stripe Checkout rail needs a domain here (a list
// and an apply), or a lost webhook leaves its buyer charged and its row
// pending for ever.
//
// WHAT STRIPE SAYS. getPayment answers 'completed' for a session Stripe calls
// paid, 'cancelled' for an expired one, and 'pending' for anything else (an
// open checkout, or a delayed payment still in flight: the async_payment
// events or a later tick decide it). Completed settles; cancelled releases
// the row exactly as checkout.session.expired does.
//
// A row the webhook settles between the listing and the apply is re-read
// first and skipped; where the two still race on the write, both marks are a
// compare-and-set, so only one of them sends.
//
// WINDOW. A row is a candidate from 10 minutes old (the webhook normally
// lands in seconds and the buyer's status page re-checks while it is open) to
// 3 days old. A session lives 24 hours at most, so by then Stripe has said
// paid or expired; three days covers a webhook outage over a weekend, which
// is also as long as Stripe keeps retrying an event.
//
// READS. The race payment is resolved with throwOnError and the donation
// resolver throws, so a failed read is an error (counted, retried next tick),
// never "already settled".
//
// BUDGET AND FAIRNESS. At most STRIPE_RECONCILE_BUDGET (50) provider calls a
// tick. A row is DUE on a tick by the shared age backoff
// (src/lib/reconcile-backoff.js): every tick while under 2 hours old, one
// tick in 4 until a day old, one in 24 after that. Due rows go oldest first.
//
// FAILURES. One row's failure never stops the run: a getPayment failure is a
// skip (provider_failed, retried on a later tick), a throw is counted
// (errors). The run is healthy, and the route stamps its heartbeat, when
// every list was read and Stripe answered at least one call it was asked (a
// run with nothing due is healthy). A list that could not be read, or a tick
// where EVERY provider call failed (an outage, throttling), is not. A read
// Stripe refuses for one connected account (a host who disconnected it) is
// account_refused: a count, and never part of "every call failed".

import { resolveRacePaymentByProviderRef } from './race-payments'
import { resolveDonationByRef } from './donation-payments'
import {
  settleStripeRacePayment, releaseStripeRacePayment, settleStripeDonation, releaseStripeDonation,
} from './stripe-checkout-settle'
import { paymentsFor } from './payments'
import { isDueInWindow, paginate } from './reconcile-backoff'
import { logError, logWarn } from './log'

const LOG_MODULE = 'stripe-reconcile'
const STRIPE_CONNECT = 'stripe_connect'

export const STRIPE_RECONCILE_MIN_AGE_MS = 10 * 60_000
export const STRIPE_RECONCILE_MAX_AGE_MS = 3 * 24 * 60 * 60_000
export const STRIPE_RECONCILE_BUDGET = 50
/**
 * Wall-clock limit for the row loop. The route's maxDuration is 300 s; a
 * Stripe outage makes every read wait out its timeout, and 50 of those would
 * outlast the function. Rows not reached are counted as out_of_time and come
 * back on a later tick.
 */
export const STRIPE_RECONCILE_RUN_DEADLINE_MS = 240_000

/** The cron's own session read: one retry and a short timeout (the library's default is 80 s a try). */
const cronGetPayment = (ref, opts) => paymentsFor(STRIPE_CONNECT).getPayment(ref, { ...opts, timeoutMs: 8_000, maxNetworkRetries: 1 })

export const DOMAINS = ['race_payment', 'donation']

/** Pure: is this row due a provider check on the tick that contains `nowMs`? */
export function isDue({ id, createdAtMs, nowMs }) {
  return isDueInWindow({ id, createdAtMs, nowMs, minAgeMs: STRIPE_RECONCILE_MIN_AGE_MS, maxAgeMs: STRIPE_RECONCILE_MAX_AGE_MS })
}

/**
 * Pure: pick this tick's batch from every candidate. Due rows only, oldest
 * first (id breaks ties), at most `budget`.
 * @param {{ domain: string, id: string, ref: string, createdAt: string }[]} candidates
 * @returns {{ batch: object[], due: number, overBudget: number }}
 */
export function selectBatch(candidates, nowMs, budget = STRIPE_RECONCILE_BUDGET) {
  const due = candidates
    .map((c) => ({ ...c, createdAtMs: Date.parse(c.createdAt) }))
    .filter((c) => c.ref && isDue({ id: c.id, createdAtMs: c.createdAtMs, nowMs }))
    .sort((a, b) => (a.createdAtMs - b.createdAtMs) || String(a.id).localeCompare(String(b.id)))
  const batch = due.slice(0, Math.max(0, budget))
  return { batch, due: due.length, overBudget: due.length - batch.length }
}

// ── Candidate lists: the window is applied in SQL, the backoff in isDue ─────

const LISTS = {
  race_payment: async (db, fromIso, toIso) => (await paginate((a, b) => db.from('race_payments')
    .select('id, payment_provider_ref, created_at')
    .eq('status', 'pending')
    .eq('payment_provider', STRIPE_CONNECT)
    .not('payment_provider_ref', 'is', null)
    .not('connected_account_id', 'is', null)
    .gte('created_at', fromIso)
    .lte('created_at', toIso)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(a, b)))
    .map((r) => ({ id: r.id, ref: r.payment_provider_ref, createdAt: r.created_at })),

  donation: async (db, fromIso, toIso) => (await paginate((a, b) => db.from('donations')
    .select('id, payment_provider_ref, created_at')
    .eq('status', 'awaiting_payment')
    .eq('payment_provider', STRIPE_CONNECT)
    .not('payment_provider_ref', 'is', null)
    .not('connected_account_id', 'is', null)
    .gte('created_at', fromIso)
    .lte('created_at', toIso)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(a, b)))
    .map((r) => ({ id: r.id, ref: r.payment_provider_ref, createdAt: r.created_at })),
}

// ── Apply: one row, through the webhook's own helpers ──────────────────────
//
// Each returns { outcome } where outcome is one of
//   settled          THIS call moved the row to a terminal state (side effects ran)
//   still_pending    Stripe says the session is still open or in flight
//   already_settled  the row left the pending set since it was listed
//   not_applied      Stripe is terminal but the write was not this caller's
//                    (another observer won the compare-and-set)
//   provider_failed  getPayment threw or returned nothing (retried next tick)
//   account_refused  Stripe refused the read for this row's connected account
//                    (the host disconnected it): a fact about one host, never
//                    a failed run
// A failed read or a failed status write throws: counted in errors, and the
// row, still pending, is retried on a later tick.

const PROVIDER_FAILED = Object.freeze({ outcome: 'provider_failed' })
const ALREADY_SETTLED = Object.freeze({ outcome: 'already_settled' })
const STILL_PENDING = Object.freeze({ outcome: 'still_pending' })
const ACCOUNT_REFUSED = Object.freeze({ outcome: 'account_refused' })

/**
 * Pure: did Stripe refuse this call because of the CONNECTED ACCOUNT it named
 * (a host who disconnected or was deauthorised), rather than fail? HTTP 403, a
 * permission error type, or the account_invalid code. A 401 (an authentication
 * error) is NOT one: that is our own platform key refused, which fails every
 * row and must page.
 */
export function isAccountRefusal(e) {
  const st = Number(e?.statusCode)
  if (st === 401 || e?.type === 'StripeAuthenticationError') return false
  return st === 403 || e?.type === 'StripePermissionError' || e?.code === 'account_invalid'
}

async function fetchSession(getPayment, domain, ref, connectedAccountId) {
  try {
    const session = await getPayment(ref, { connectedAccountId })
    return session || null
  } catch (e) {
    if (isAccountRefusal(e)) {
      logWarn(LOG_MODULE, 'session read refused for the connected account; row skipped', { domain, status: e?.statusCode ?? null, errClass: e?.type ?? e?.name ?? null })
      return ACCOUNT_REFUSED
    }
    // Only Stripe's HTTP status and error class: no session id, account or buyer field.
    logWarn(LOG_MODULE, 'session read failed; row skipped this tick', { domain, status: e?.statusCode ?? null, errClass: e?.type ?? e?.name ?? null })
    return null
  }
}

const APPLY = {
  async race_payment({ db, row, getPayment }) {
    const payment = await resolveRacePaymentByProviderRef(db, row.ref, { throwOnError: true })
    if (!payment || payment.id !== row.id || payment.status !== 'pending'
      || payment.payment_provider !== STRIPE_CONNECT || !payment.connected_account_id) return ALREADY_SETTLED
    const session = await fetchSession(getPayment, 'race_payment', row.ref, payment.connected_account_id)
    if (!session) return PROVIDER_FAILED
    if (session === ACCOUNT_REFUSED) return ACCOUNT_REFUSED
    if (session.state === 'completed') {
      const { applied } = await settleStripeRacePayment({ db, payment, amountCents: session.amountCents, logModule: LOG_MODULE })
      return { outcome: applied ? 'settled' : 'not_applied' }
    }
    if (session.state === 'cancelled') {
      const { applied } = await releaseStripeRacePayment({ db, payment, state: 'cancelled' })
      return { outcome: applied ? 'settled' : 'not_applied' }
    }
    return STILL_PENDING
  },

  async donation({ db, row, getPayment }) {
    const donation = await resolveDonationByRef(db, row.ref)
    if (!donation || donation.id !== row.id || donation.status !== 'awaiting_payment'
      || donation.payment_provider !== STRIPE_CONNECT || !donation.connected_account_id) return ALREADY_SETTLED
    const session = await fetchSession(getPayment, 'donation', row.ref, donation.connected_account_id)
    if (!session) return PROVIDER_FAILED
    if (session === ACCOUNT_REFUSED) return ACCOUNT_REFUSED
    if (session.state === 'completed') {
      const { changed } = await settleStripeDonation({ db, donation, amountCents: session.amountCents, logModule: LOG_MODULE })
      return { outcome: changed ? 'settled' : 'not_applied' }
    }
    if (session.state === 'cancelled') {
      // The webhook's checkout.session.expired writes 'expired' on a donation.
      const { changed } = await releaseStripeDonation({ db, donation, state: 'expired' })
      return { outcome: changed ? 'settled' : 'not_applied' }
    }
    return STILL_PENDING
  },
}

/**
 * One reconcile run. Never throws.
 *
 * @param {object} args
 * @param {object} args.db  service-role client
 * @param {Date}   [args.now]
 * @param {(ref: string, opts: { connectedAccountId: string }) => Promise<{ state: string, amountCents: number|null }|null>} [args.getPayment]  injected in tests
 * @param {number} [args.budget]
 * @returns {Promise<{ healthy: boolean, counts: object }>}  counts only: no ids, no buyer fields
 */
export async function runStripeReconcile({
  db, now = new Date(), getPayment = cronGetPayment, budget = STRIPE_RECONCILE_BUDGET,
  runDeadlineMs = STRIPE_RECONCILE_RUN_DEADLINE_MS, clock = Date.now,
}) {
  const startedMs = clock()
  const nowMs = now.getTime()
  const fromIso = new Date(nowMs - STRIPE_RECONCILE_MAX_AGE_MS).toISOString()
  const toIso = new Date(nowMs - STRIPE_RECONCILE_MIN_AGE_MS).toISOString()

  const counts = {
    candidates: 0, due: 0, checked: 0, over_budget: 0,
    settled: 0, still_pending: 0, already_settled: 0, not_applied: 0, provider_failed: 0, account_refused: 0, errors: 0,
    out_of_time: 0,
    list_failed: [],
    by_domain: {},
  }

  const candidates = []
  for (const domain of DOMAINS) {
    try {
      const rows = await LISTS[domain](db, fromIso, toIso)
      for (const r of rows) candidates.push({ domain, ...r })
    } catch (e) {
      counts.list_failed.push(domain)
      logError(LOG_MODULE, 'candidate list unreadable', { domain, code: e?.code ?? null, errClass: e?.name ?? null })
    }
  }
  counts.candidates = candidates.length

  const { batch, due, overBudget } = selectBatch(candidates, nowMs, budget)
  counts.due = due
  counts.over_budget = overBudget

  // Every provider call this run made, and how many failed, for the health
  // rule below (the Revolut reconcile's rule). A 4xx about ONE session (a 404
  // for a session the connected account does not hold) is Stripe answering,
  // not Stripe failing: it is still a skipped row, but it must not page on a
  // tick where that row is the only one due. Nor must one host who
  // disconnected their Stripe account (isAccountRefusal: counted as
  // account_refused). 429 (throttled), a 5xx and a call with no status at all
  // (the network) do count.
  const calls = { made: 0, failed: 0, refused: 0 }
  const countedGetPayment = async (ref, opts) => {
    calls.made++
    try {
      const session = await getPayment(ref, opts)
      if (!session) calls.failed++
      return session
    } catch (e) {
      const st = Number(e?.statusCode)
      // 401 is our own platform key refused: a failure of every row, so it counts.
      const answeredAboutTheSession = st >= 400 && st < 500 && st !== 429 && st !== 401
      if (isAccountRefusal(e)) calls.refused++
      else if (!answeredAboutTheSession) calls.failed++
      throw e
    }
  }

  for (const [i, row] of batch.entries()) {
    if (clock() - startedMs > runDeadlineMs) {
      counts.out_of_time = batch.length - i
      logWarn(LOG_MODULE, 'run deadline reached; remaining rows wait for a later tick', { out_of_time: counts.out_of_time })
      break
    }
    counts.checked++
    const d = (counts.by_domain[row.domain] ||= { checked: 0, settled: 0 })
    d.checked++
    try {
      const { outcome } = await APPLY[row.domain]({ db, row, getPayment: countedGetPayment })
      counts[outcome] = (counts[outcome] || 0) + 1
      if (outcome === 'settled') d.settled++
    } catch (e) {
      counts.errors++
      logError(LOG_MODULE, 'row reconcile failed', { domain: row.domain, err: e })
    }
  }

  counts.provider_calls = calls.made

  // Refused accounts are left out of both sides: they neither fail a run nor
  // vouch for Stripe when every other call failed.
  const everyProviderCallFailed = calls.failed > 0 && calls.failed === calls.made - calls.refused
  const healthy = counts.list_failed.length === 0 && !everyProviderCallFailed
  return { healthy, counts }
}
