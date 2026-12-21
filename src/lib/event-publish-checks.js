// PUBLISHCHECK.1 — what stops an event going on sale.
//
// An event is on sale when it is published AND active (eventIsPublic). Before
// this, every door that put one on sale did so with no questions: a paid
// hosted event whose host could not take a card payment, an event dated last
// month, one whose booking had already closed. The page then went live and
// took no booking.
//
// `publishChecks` is the one judgement, and every door asks it at the moment
// of putting an event on sale:
//   - the host's Publish button      POST /api/host/events/[id]/submit
//   - a staff approval               POST /api/events/[id]/review (approve)
//   - a staff create, born active    POST /api/events
//   - staff switching Active back on PUT  /api/events/[id]
//
// Two kinds of finding:
//   - TIME (TIME_BLOCKERS: the date has passed, the last session has started,
//     booking has closed) stops only a host's FIRST publish of an event that
//     has never been on sale. `active` and `published` gate far more than
//     signup (the display board, donations and the raffle after the event,
//     rating requests, the hire fee run, the calendar, moves, reminders), so
//     an event that has been on sale must always be able to come back: on a
//     host's re-publish, and on every staff door, the time findings are
//     `warnings` on a save that goes through. Staff can create a race late on
//     race day and switch a past event back on.
//   - Everything else (no date, no session, no group size, booking that can
//     never open, Stripe) always blocks.
//
// An event already on sale is not judged again by an edit, with one exception:
// a save that makes it CHARGEABLE where it was not (saveMakesChargeable: a free
// event given a price, or a paid one given another host) asks the Stripe part
// alone (`only: 'stripe'`). An edit that leaves a paid event paid with the same
// host is never judged.
//
// What is judged, and what is not:
//   - A date and a session, for every kind but lead_gen (a form with no date).
//   - The date and the booking window on the STUDIO's clock. The window is
//     read only through event-booking-window.js (the one rule).
//   - Stripe, only for an event that has a host on the Stripe rail AND charges
//     something. A free event needs no Stripe; a studio's own event (no host)
//     and a host on the Revolut rail settle through Revolut and need none.
//   - A missing price is not a fault: an empty price is a free event. A
//     missing capacity is not a fault: an empty capacity is unlimited. (The
//     host form requires both anyway.)
//
// Stripe readiness is read from the host row's stored facts (kept by the
// account.updated webhook and the sync route), never from a live Stripe call:
// `charges_enabled`, which is what checkout refuses on (hostCanTakePayments),
// AND `stripe_connected_account_id`, which the charge itself cannot be made
// without (createPayment throws). When the host row could not be read the answer is "could not check":
// that blocks a host's own publish (try again), and for staff it is a warning
// that does not block.
//
// The pure part (publishChecks, publishBlockers) imports nothing that needs a
// server; the two readers at the bottom take the service-role client.

import { todayIsoIn } from '@shared/events'
import { resolveZone } from '@shared/zoned-time'
import { bookingWindow } from './event-booking-window'
import { PROVIDER_STRIPE_CONNECT, resolvePaymentProvider } from './event-hosts'
import { resolveEntryAmountSettings } from './charity-entry-amount'
import { everPublished } from './event-slug'

export const PUBLISH_BLOCKER = Object.freeze({
  NO_DATE: 'no_date',
  NO_SESSIONS: 'no_sessions',
  NO_GROUP_SIZE: 'no_group_size',
  DATE_PASSED: 'date_passed',
  ALREADY_STARTED: 'already_started',
  BOOKING_CLOSED: 'booking_closed',
  BOOKING_NEVER_OPENS: 'booking_never_opens',
  STRIPE_NOT_CONNECTED: 'stripe_not_connected',
  STRIPE_NOT_READY: 'stripe_not_ready',
  STRIPE_UNCHECKED: 'stripe_unchecked',
})

/** The findings that stop only a host's first publish (see the header). */
export const TIME_BLOCKERS = Object.freeze(['date_passed', 'already_started', 'booking_closed'])

// Where the person fixes it: the event's own form, or the host's payments.
export const FIX_AT = Object.freeze({ EVENT: 'event', PAYMENTS: 'payments' })

const C = PUBLISH_BLOCKER

const MESSAGES = Object.freeze({
  [C.NO_DATE]: 'Set the date of the event.',
  [C.NO_SESSIONS]: 'Add at least one session with a start time.',
  [C.NO_GROUP_SIZE]: 'Choose at least one group size people can book.',
  [C.DATE_PASSED]: 'The date of the event has passed. Move it to a date still to come.',
  [C.ALREADY_STARTED]: 'The last session has already started, so booking would be closed. Move the date or the session time.',
  [C.BOOKING_CLOSED]: 'Booking has already closed. Move the booking closing time later, or clear it so booking closes when the event starts.',
  [C.BOOKING_NEVER_OPENS]: 'Booking opens after it closes. Move the booking opening time earlier, or clear it.',
})

const STRIPE_MESSAGES = Object.freeze({
  host: {
    [C.STRIPE_NOT_CONNECTED]: 'Connect a Stripe account so this event can take card payments. You can do that from your home page.',
    [C.STRIPE_NOT_READY]: 'Your Stripe account is not ready to take payments yet. Finish setting it up from your home page.',
    [C.STRIPE_UNCHECKED]: 'Your Stripe account could not be checked just now. Try again in a minute.',
  },
  staff: {
    [C.STRIPE_NOT_CONNECTED]: 'The host has not connected a Stripe account, so this event cannot take card payments. Send them the link from Settings, Hosts.',
    [C.STRIPE_NOT_READY]: 'The host\'s Stripe account is not ready to take payments yet. They finish setting it up from their own portal.',
    [C.STRIPE_UNCHECKED]: 'The host\'s Stripe account could not be checked. Make sure the host can take card payments.',
  },
})

/** What a blocked publish answers with, in the house response shape. The
 * `error` carries the reasons itself, for a client that shows nothing else
 * (the mobile approvals hub); `issues` is the same list, structured. */
export const PUBLISH_BLOCKED_ERROR = 'This event cannot go on sale yet'
export const PUBLISH_BLOCKED_CODE = 'publish_blocked'
export function publishBlockedError(blockers) {
  const reasons = (blockers || []).map((b) => b?.message).filter(Boolean).join(' ')
  return reasons ? `${PUBLISH_BLOCKED_ERROR}: ${reasons}` : `${PUBLISH_BLOCKED_ERROR}.`
}
export function publishBlockedBody(blockers) {
  return { success: false, error: publishBlockedError(blockers), code: PUBLISH_BLOCKED_CODE, issues: blockers }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)/
const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0 && v != null

const sessionsOf = (event) => (Array.isArray(event?.waves) ? event.waves : Array.isArray(event?.race_waves) ? event.race_waves : [])

/**
 * Does a booking on this event ever charge anything? The entry price, the
 * member price when member pricing is on, any tier's price, or a
 * choose-your-amount charity day. An optional donation on a free event is not
 * counted: the booking itself still goes through.
 */
export function eventTakesMoney(event) {
  if (!event) return false
  if (positive(event.non_member_fee_cents)) return true
  if (event.member_pricing_enabled && positive(event.member_fee_cents)) return true
  if (Array.isArray(event.pricing_tiers) && event.pricing_tiers.some((t) => positive(t?.price_cents))) return true
  return resolveEntryAmountSettings(event).enabled === true
}

/**
 * Can this host take a card payment, as checkout will judge it?
 * @param {object|null|undefined} host  the event_hosts row (payment_provider,
 *   stripe_connected_account_id, charges_enabled); null/undefined = not read
 * @returns {boolean|null} true (ready, or not on the Stripe rail at all),
 *   false (on Stripe and not ready), null (the host row was not read)
 */
export function hostStripeReady(host) {
  if (!host) return null
  if (resolvePaymentProvider(host) !== PROVIDER_STRIPE_CONNECT) return true
  return Boolean(host.stripe_connected_account_id) && host.charges_enabled === true
}

const onSale = (e) => !!e && e.active === true && e.status === 'published'

/**
 * Does this save make an event that is ON SALE chargeable where it was not?
 * (a) it charged nothing and now charges something, or (b) it charges
 * something and its host changes. Pure. False for an event that is not on
 * sale before and after, and for a paid event left paid with the same host.
 * @param {object} before  the stored row (status, active, host_id, the price columns)
 * @param {object} after   the row as the save would leave it
 */
export function saveMakesChargeable(before, after) {
  if (!onSale(before) || !onSale(after)) return false
  if (!eventTakesMoney(after)) return false
  if (!eventTakesMoney(before)) return true
  return (before.host_id || null) !== (after.host_id || null)
}

/**
 * Everything that stops this event going on sale now, and what staff should
 * know but are not stopped by. Pure.
 *
 * @param {object} event  the race_events row as it would be ON SALE: kind,
 *   host_id, race_date, start_time, registration_opens_at,
 *   registration_closes_at, allowed_team_sizes, the price columns,
 *   `waves` (or `race_waves`) with start_time, and optionally
 *   `locations: { timezone }`
 * @param {object} [opts]
 * @param {object|null} [opts.host]  the event's host row; null for a studio's own event or one not read
 * @param {boolean|null} [opts.stripeReady]  overrides hostStripeReady(host): true, false, or null for "could not check"
 * @param {number} [opts.now]  UTC ms
 * @param {string} [opts.zone]  the studio's zone; else the row's own `locations.timezone`
 * @param {'host'|'staff'} [opts.audience]  who is publishing: picks the Stripe wording; for staff "could not check" and the time findings are warnings
 * @param {boolean} [opts.republish]  a host putting back on sale an event that has been on sale before (everPublished): the time findings are warnings
 * @param {'stripe'} [opts.only]  judge the Stripe part alone (a save that makes an on-sale event chargeable)
 * @returns {{ blockers: Array<{ code: string, message: string, fix: string }>, warnings: Array<{ code: string, message: string, fix: string }> }}
 */
export function publishChecks(event, { host = null, stripeReady, now = Date.now(), zone, audience = 'host', republish = false, only = null } = {}) {
  const blockers = []
  const warnings = []
  const timeBlocks = audience !== 'staff' && !republish
  const add = (code, fix = FIX_AT.EVENT) => (TIME_BLOCKERS.includes(code) && !timeBlocks ? warnings : blockers).push({ code, message: MESSAGES[code], fix })
  const e = event || {}
  const tz = resolveZone(zone ?? e.locations?.timezone)
  const dated = e.kind !== 'lead_gen' // a lead-gen form has no date and no session, by design

  const date = e.race_date ? String(e.race_date).slice(0, 10) : ''
  const hasDate = DATE_RE.test(date)
  if (only !== 'stripe') {
    if (dated) {
      if (!hasDate) add(C.NO_DATE)
      const times = sessionsOf(e).filter((w) => TIME_RE.test(String(w?.start_time ?? '')))
      if (times.length === 0 && !TIME_RE.test(String(e.start_time ?? ''))) add(C.NO_SESSIONS)
      if (Array.isArray(e.allowed_team_sizes) && e.allowed_team_sizes.length === 0) add(C.NO_GROUP_SIZE)
    }

    // The studio's own day and the one booking-window rule.
    const datePassed = hasDate && date < todayIsoIn(tz, now)
    if (datePassed) add(C.DATE_PASSED)
    const win = bookingWindow(e, { now, zone: tz })
    if (win.state === 'closed') {
      if (!win.closesIsDefault) add(C.BOOKING_CLOSED)
      else if (!datePassed) add(C.ALREADY_STARTED)
    }
    if (win.opensAtMs != null && win.closesAtMs != null && win.opensAtMs >= win.closesAtMs) add(C.BOOKING_NEVER_OPENS)
  }

  // Stripe: only a hosted event that charges something.
  if (e.host_id && eventTakesMoney(e)) {
    const ready = stripeReady === undefined ? hostStripeReady(host) : stripeReady
    const copy = STRIPE_MESSAGES[audience === 'staff' ? 'staff' : 'host']
    const item = (code) => ({ code, message: copy[code], fix: FIX_AT.PAYMENTS })
    if (ready === false) {
      blockers.push(item(host && !host.stripe_connected_account_id ? C.STRIPE_NOT_CONNECTED : C.STRIPE_NOT_READY))
    } else if (ready == null) {
      // Could not check: a host tries again; staff are told and not stopped.
      ;(audience === 'staff' ? warnings : blockers).push(item(C.STRIPE_UNCHECKED))
    }
  }

  return { blockers, warnings }
}

/** Just the blockers: [] means the event may go on sale. */
export function publishBlockers(event, opts = {}) {
  return publishChecks(event, opts).blockers
}

// ─── readers (service-role client) ──────────────────────────────────────────

/** Every column publishChecks reads, for a door that judges a stored event. */
export const PUBLISH_CHECK_COLS = `
  id, host_id, kind, status, active, submitted_at, reviewed_at, race_date, start_time,
  registration_opens_at, registration_closes_at, allowed_team_sizes,
  non_member_fee_cents, member_pricing_enabled, member_fee_cents, pricing_tiers,
  charity_enabled, charity,
  waves:race_waves ( start_time ),
  locations:location_id ( timezone, is_host_anchor )
`

const HOST_STRIPE_COLS = 'id, payment_provider, stripe_connected_account_id, charges_enabled'

/**
 * The host facts publishChecks needs, by id. Never throws.
 * @returns {Promise<object|null>} the row, or null when it could not be read
 *   (publishChecks then says "could not check")
 */
export async function readHostForPublish(db, hostId) {
  if (!hostId) return null
  try {
    // .maybeSingle(): id is the primary key.
    const { data, error } = await db.from('event_hosts').select(HOST_STRIPE_COLS).eq('id', hostId).maybeSingle()
    return error ? null : (data || null)
  } catch {
    return null
  }
}

/**
 * Judge an event (stored, or as a save would leave it) for a staff or host
 * door. Reads the host row only when the answer depends on it and the caller
 * did not hand one over.
 * @param {object} db
 * @param {object} event  as publishChecks takes it
 * @param {{ host?: object|null, audience?: 'host'|'staff', now?: number, zone?: string }} [opts]
 */
export async function runPublishChecks(db, event, { host, audience = 'host', now = Date.now(), zone, republish = false, only = null } = {}) {
  let hostRow = host ?? null
  if (!hostRow && event?.host_id && eventTakesMoney(event)) hostRow = await readHostForPublish(db, event.host_id)
  return publishChecks(event, { host: hostRow, audience, now, zone, republish, only })
}

/**
 * The host portal's checklist: what stops each of this host's events going on
 * sale, by event id. Display only (the publish route judges again), scoped to
 * the host, and a failed read answers an empty map: no checklist is shown
 * rather than a wrong one.
 * @param {object} db
 * @param {object} host  the session's host row (its Stripe facts are on it)
 * @param {string[]} eventIds
 * @param {{ now?: number }} [opts]
 * @returns {Promise<Map<string, Array<{ code: string, message: string, fix: string }>>>}
 */
export async function loadHostPublishBlockers(db, host, eventIds, { now = Date.now() } = {}) {
  const out = new Map()
  const ids = [...new Set((eventIds || []).filter(Boolean))]
  if (!host?.id || ids.length === 0) return out
  try {
    const { data, error } = await db
      .from('race_events')
      .select(PUBLISH_CHECK_COLS)
      .eq('host_id', host.id)
      .in('id', ids)
      .order('id')
    if (error) return out
    // As the publish route judges it: a re-publish is not stopped by the date.
    for (const event of data || []) out.set(event.id, publishBlockers(event, { host, audience: 'host', now, republish: everPublished(event) }))
  } catch {
    return out
  }
  return out
}
