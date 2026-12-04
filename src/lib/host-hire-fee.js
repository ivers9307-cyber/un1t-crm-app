// HIREFEE.1 — the venue hire fee a host owes per event, charged to the
// host's saved card: the pure rules. No db, no fetch, no clock of its own
// (every "now" is passed in). Zone maths only through @/lib/location-time.

import { zonedWallClockToInstant, addDaysISO, formatInZone } from '@/lib/location-time'

export const HIRE_FEE_STATUSES = Object.freeze(['pending', 'charging', 'retry_scheduled', 'charged', 'outstanding', 'waived', 'refunded', 'skipped'])
/** One first attempt plus three retries per automatic cycle. */
export const MAX_AUTO_ATTEMPTS = 4
export const RETRY_GAP_MS = 60 * 60_000
/** Charged this many calendar days before race_date... */
export const DUE_DAYS_BEFORE = 2
/** ...at this wall-clock time in the venue studio's zone. */
export const DUE_LOCAL_TIME = '09:00'
/** A charging claim older than this is resumed with the same idempotency key. */
export const STUCK_CHARGING_MS = 15 * 60_000
export const HIRE_CONSENT_VERSION = '2026-12-v1'
/** Staff may waive from these; never once charging or charged. */
export const WAIVABLE = Object.freeze(['pending', 'retry_scheduled', 'outstanding'])
/** Staff may retry the charge from these. */
export const RETRYABLE = Object.freeze(['outstanding'])

const HARD_DECLINES = new Set([
  'lost_card', 'stolen_card', 'expired_card', 'pickup_card', 'restricted_card', 'do_not_try_again',
  'revocation_of_authorization', 'revocation_of_all_authorizations', 'invalid_account', 'card_not_supported',
])

const cents = (v) => (Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0)

/** The event's own override if set (0 means no fee), else the host's default. Never negative. */
export function resolveHireFeeCents(event, host) {
  const override = event?.venue_hire_fee_cents
  if (override !== null && override !== undefined) return cents(override)
  return cents(host?.venue_hire_fee_cents)
}

/** A host, a studio, not held offsite, and a fee above 0. */
export function eventCarriesHireFee(event, host) {
  if (!event?.host_id || !event?.venue_location_id) return false
  if (event.held_offsite === true) return false
  return resolveHireFeeCents(event, host) > 0
}

/** UTC ms of 09:00 in the studio's zone, two calendar days before the race date; null if unreadable. */
export function hireFeeDueAtMs(raceDate, zone) {
  if (typeof raceDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raceDate)) return null
  return zonedWallClockToInstant(addDaysISO(raceDate, -DUE_DAYS_BEFORE), DUE_LOCAL_TIME, zone)
}

/** @returns {'retry' | 'needs_action' | 'hard'} from a Stripe error's code / decline_code. */
export function classifyDecline(error) {
  const codes = [error?.decline_code, error?.code]
  if (codes.includes('authentication_required')) return 'needs_action'
  if (codes.some((c) => HARD_DECLINES.has(c))) return 'hard'
  return 'retry'
}

const iso = (ms) => new Date(ms).toISOString()

/**
 * The host_hire_fees patch after one charge attempt.
 * outcome: { kind: 'succeeded', paymentIntentId, paidVia? }
 *        | { kind: 'declined', class, code, message, paymentIntentId? }
 *        | { kind: 'processing', paymentIntentId }
 */
export function patchAfterAttempt({ fee, outcome, nowMs }) {
  const pi = outcome.paymentIntentId ? { stripe_payment_intent_id: outcome.paymentIntentId } : {}
  if (outcome.kind === 'succeeded') {
    return {
      status: 'charged',
      charged_at: iso(nowMs),
      paid_via: outcome.paidVia === 'host_paid' ? 'host_paid' : 'auto',
      failure_code: null,
      failure_message: null,
      charge_started_at: null,
      next_attempt_at: null,
      ...pi,
    }
  }
  if (outcome.kind === 'processing') {
    // Stays charging; charge_started_at (the attempt's start, which the 24-hour
    // in-doubt timeout reads) and next_attempt_at (the claim's lease) are left alone.
    return { status: 'charging', ...pi }
  }
  const attempts = (fee?.attempts ?? 0) + 1
  const failure = {
    attempts,
    failure_code: outcome.code ?? null,
    failure_message: outcome.message ?? null,
    charge_started_at: null,
    ...pi,
  }
  if (outcome.class === 'retry' && attempts < MAX_AUTO_ATTEMPTS) {
    return { ...failure, status: 'retry_scheduled', next_attempt_at: iso(nowMs + RETRY_GAP_MS) }
  }
  return { ...failure, status: 'outstanding', next_attempt_at: null }
}

/** The host may not change studio once the event has a fee row. */
export function studioIsLockedForHost(event, feeRowExists) {
  return feeRowExists === true
}

// The locale may put a comma after the weekday ("Thu, 10 Dec"); the label has none.
const shortDate = (ms, zone, withWeekday) =>
  formatInZone(ms, zone, withWeekday ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' }).replace(',', '')

/** The short state words shown beside a fee: "Due Thu 10 Dec", "Paid 26 Nov", ... */
export function feeStateLabel(fee, zone) {
  switch (fee?.status) {
    case 'pending':
    case 'retry_scheduled':
    case 'charging':
      return fee.charge_due_at ? `Due ${shortDate(Date.parse(fee.charge_due_at), zone, true)}` : 'Due'
    case 'charged':
      return fee.charged_at ? `Paid ${shortDate(Date.parse(fee.charged_at), zone, false)}` : 'Paid'
    case 'outstanding': return 'Could not be taken'
    case 'waived': return 'Waived'
    case 'refunded': return 'Refunded'
    case 'skipped': return 'Not charged'
    default: return ''
  }
}
