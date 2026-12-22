// W19b — a walk-up at the door: someone turns up without a ticket, a manager
// types their name, email, time and party size on the phone, and the customer
// pays on their own phone from a link shown as a QR code. The route
// (/api/events/[id]/walk-up POST) has signed the manager in and judged them at
// the event's studio; everything after that is here.
//
// What a walk-up is:
//   - The SAME unpaid entry the public event page makes: priced by
//     validateEntryRoster + priceEntryRoster, written by createEntryWithPayment
//     (src/lib/event-entry-create.js, the public register route's own core), so
//     the rail (Revolut for a studio event, Stripe for a host's), the booking
//     fee, the race_payments row, the order and the settle path are the online
//     booking's. What follows payment (the ticket email, the sale alert, host
//     earnings, a refund from Orders) therefore needs no special case.
//   - Told apart only by race_payments.metadata:
//     { walk_up: true, created_by: <staff profile id>, over_capacity }.
//
// Where it differs from the public form, and only here:
//   - The booking window and the members-only gate are not applied: a manager
//     at the door decides. An event that is not on sale (switched off, not
//     published, cancelled) or whose day is over is refused.
//   - Capacity is manualCapacityGate, the hand-add gate: over the limit needs
//     the manager's own `confirm_over_capacity: true`.
//   - No promo code, no attribution, no registration answers, no IP log.
//   - Marketing consent is not touched: nobody was shown the tick box, so the
//     registration's marketing_consent stays NULL, no consent_log row is
//     written and an opt-out is never overturned.
//   - This call sends nothing: no email, no WhatsApp, no sequence. (The public
//     path sends nothing before payment either; what payment starts is
//     unchanged.)
//   - A free event is refused (`free_event`), and so is a person whose own
//     price at a paid event is nothing (`nothing_to_pay`): a place with
//     nothing to pay is added from Teams on the web.
//   - Someone who already has an unpaid entry here in that name gets THAT
//     entry's link back, whoever made it and whenever, while its hold and its
//     checkout are live: the public form's own resume rule
//     (resolveRebookState, src/lib/event-rebook.js). A checkout that has died
//     is cleared and made again, as the public form does on a rebook.
//   - On an event where entrants choose their amount (CHARITYENTRY.1) the
//     walk-up pays the suggested amount, as a form with no amount does.
//
// A double press, or a retry after a lost answer, is one entry: the same staff
// member, event, email, lead name, time and party size inside
// WALK_UP_REPEAT_WINDOW_MS gets the first entry and its link back.

import { createHash } from 'node:crypto'
import QRCode from 'qrcode'
import { dayStartMsIn, addDaysISO, resolveZone } from '@shared/zoned-time'
import { eventIsPublic, resolveMasterLocationId } from '@/lib/host-events'
import { resolveCharitySettings } from '@/lib/charity-donations'
import { resolveEntryAmountSettings } from '@/lib/charity-entry-amount'
import { judgeEntryPhone } from '@/lib/event-entry-phone'
import { allowedPartySizes, manualEntryRoster } from '@/lib/manual-entry-party'
import { manualCapacityGate, placesLeftLine } from '@/lib/manual-entry-capacity'
import { foldEntryName } from '@/lib/manual-entry'
import { validateEntryRoster, priceEntryRoster } from '@/lib/event-entry-pricing'
import { createEntryWithPayment } from '@/lib/event-entry-create'
import { resolveEventTeam } from '@/lib/event-team'
import { resolveRebookState, clearStaleEntry, entryHasPlacedSolos } from '@/lib/event-rebook'
import { findOrCreateRaceContact, findContactInOrg } from '@/lib/race-contact-linking'
import { claimWaitlistByEmail } from '@/lib/event-waitlist'
import { resolveEntryPolicy, holdsPlace } from '@/lib/entry-policy'
import { isoDurationFromHours } from '@/lib/revolut-order-fields'
import { checkoutLifeSeconds } from '@/lib/payments/stripe-connect'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { formatMoneyMinor } from '@/lib/money-format'
import { LIVE_REGISTRATION_STATUSES } from '@/lib/audience-filter'
import { checkRateLimit } from '@/lib/rate-limit'
import { logError, logWarn } from '@/lib/log'

export const WALK_UP_REPEAT_WINDOW_MS = 2 * 60_000
/** Walk-ups one staff member may start: each one opens an order with the payment provider. */
export const WALK_UP_STAFF_LIMIT = Object.freeze({ max: 30, windowMs: 10 * 60_000 })

export const FREE_EVENT_MESSAGE = 'This event is free. Add them from Teams on the web.'
export const NOTHING_TO_PAY_MESSAGE = 'There is nothing to pay for this person. Add them from Teams on the web.'
export const HAS_PLACEMENTS_MESSAGE = 'That entry has people placed into it and cannot be replaced here. Use Teams on the web.'
export const STANDING_UNKNOWN_MESSAGE = 'Could not check their existing entry. Try again.'
export const ALREADY_PLACED_MESSAGE = 'They already have a place under that name. To add another party, use a different name.'

/** The event columns a walk-up reads: the public register route's own, plus the event's start time. */
export const WALK_UP_EVENT_COLUMNS = `
  id, location_id, name, slug, race_date, start_time, kind, capacity_mode, allowed_team_sizes,
  registration_opens_at, registration_closes_at, active, status,
  member_pricing_enabled, member_fee_cents, non_member_fee_cents,
  members_only, payment_currency, create_in_glofox, host_id, find_team, entry_policy, pricing_tiers, registration_questions,
  charity_enabled, charity, phone_required,
  waves:race_waves ( id, start_time, capacity, label ),
  locations:location_id ( timezone )
`

const refuse = (status, code, message, extra = {}) => ({ ok: false, status, code, message, ...extra })
const waveLabel = (w) => w?.label || String(w?.start_time || '').slice(0, 5)
const NOT_ADDED = 'The entry could not be made. Nobody was added. Try again.'

/** Has the event's day ended on its studio's clock? An event with no date never has. Pure. */
export function eventDayOver(race, nowMs = Date.now()) {
  const date = race?.race_date ? String(race.race_date).slice(0, 10) : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const endMs = dayStartMsIn(addDaysISO(date, 1), resolveZone(race?.locations?.timezone))
  return Number.isFinite(endMs) && nowMs >= endMs
}

/**
 * Why nobody can be added to this event as a paying walk-up, or null. Pure.
 * (A party with nothing to pay at a paid event is found by pricing it, in
 * addWalkUpEntry.)
 */
export function walkUpEventRefusal(race, nowMs = Date.now()) {
  if (!eventIsPublic(race)) return refuse(409, 'event_not_live', 'This event is not on sale, so a walk-up cannot be added.')
  if (eventDayOver(race, nowMs)) return refuse(409, 'event_over', 'This event is over, so a walk-up cannot be added.')
  if (race.kind === 'lead_gen') return refuse(409, 'free_event', FREE_EVENT_MESSAGE)
  if (!eventChargesSomeone(race)) return refuse(409, 'free_event', FREE_EVENT_MESSAGE)
  const charity = resolveCharitySettings(race)
  if (charity.enabled && charity.signup_off === true) {
    return refuse(409, 'signup_off', 'This event takes donations and raffle sales only. It has no entries to add.')
  }
  return null
}

const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000
const positive = (n) => Number.isFinite(Number(n)) && Number(n) > 0

/**
 * Does the event charge anybody anything? False only for an event with no
 * price at all: no ticket price, no member price, no tier with a price and no
 * choose-your-amount entry. Pure.
 */
export function eventChargesSomeone(race) {
  if (positive(race?.non_member_fee_cents)) return true
  if (race?.member_pricing_enabled && positive(race?.member_fee_cents)) return true
  if (Array.isArray(race?.pricing_tiers) && race.pricing_tiers.some((t) => positive(t?.price_cents))) return true
  return resolveEntryAmountSettings(race).enabled === true
}

/** A stretch of time in whole hours (whole minutes under an hour), rounded DOWN: never longer than it is. */
function spanWords(ms) {
  if (ms >= HOUR_MS) {
    const h = Math.floor(ms / HOUR_MS)
    return `${h} ${h === 1 ? 'hour' : 'hours'}`
  }
  const m = Math.max(1, Math.floor(ms / MINUTE_MS))
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`
}

/**
 * How long the payment link takes payment, in ms from when the payment was
 * made. A Revolut order lives as long as the hold (createRacePayment hands it
 * the hold as its expiry); a Stripe Checkout Session is clamped by Stripe
 * (checkoutLifeSeconds: the provider module's own limits).
 */
function linkLifeMs(race, provider) {
  const hours = resolveEntryPolicy(race).unpaid_hold_hours
  if (provider === 'stripe_connect') return checkoutLifeSeconds(isoDurationFromHours(hours)) * 1000
  return hours * HOUR_MS
}

/**
 * How long the place is held and how long the link works, in words, from the
 * event's own entry policy and the payment provider's own limits. It never
 * promises longer than either: both are counted from when the entry and its
 * payment were made (an entry found again has less left than a new one), and
 * when the link dies before the hold the sentence says so. Pure.
 * @param {object} race
 * @param {{ provider?: string|null, registeredAtMs?: number, paymentAtMs?: number, nowMs?: number }} [at]
 */
export function holdNote(race, { provider = null, registeredAtMs, paymentAtMs, nowMs = Date.now() } = {}) {
  const from = (ms) => (Number.isFinite(ms) ? ms : nowMs)
  const holdLeft = from(registeredAtMs) + resolveEntryPolicy(race).unpaid_hold_hours * HOUR_MS - nowMs
  const linkLeft = from(paymentAtMs) + linkLifeMs(race, provider) - nowMs
  if (holdLeft <= 0) return 'Their hold has run out. The place is no longer kept for them.'
  const held = `Their place is held for ${spanWords(holdLeft)}.`
  if (linkLeft <= 0) return `${held} The link may no longer work; make a new one here if it does not.`
  // A minute's difference (Stripe's own margin) is not worth a second sentence
  // unless it changes the number shown.
  if (linkLeft < holdLeft && spanWords(linkLeft) !== spanWords(holdLeft)) {
    return `${held} The link works for ${spanWords(linkLeft)}; make a new one here if it runs out.`
  }
  return `${held} If it is not paid by then, the place is released.`
}

/**
 * What the door form needs to ask: the event's times and the party sizes it
 * takes. No money, no counts, no names.
 */
export function walkUpFormOptions(race) {
  const waves = Array.isArray(race?.waves) ? race.waves : []
  return {
    event: { id: race.id, name: race.name },
    times: [...waves]
      .sort((a, b) => String(a.start_time || '').localeCompare(String(b.start_time || '')) || String(a.id).localeCompare(String(b.id)))
      .map((w) => ({ id: w.id, label: w.label || null, start_time: w.start_time || null })),
    party_sizes: allowedPartySizes(race),
  }
}

/** The customer's pay page for a payment, on the event studio's own customer host. */
async function payUrlFor(db, race, paymentId) {
  const baseUrl = await resolveCustomerBaseUrl(db, race.location_id)
  return `${baseUrl}/event-pay/${paymentId}`
}

/** The link as a QR picture (a PNG data URL), or null when it could not be drawn. */
async function qrDataUrl(url) {
  try {
    return await QRCode.toDataURL(url, { width: 480, margin: 2, errorCorrectionLevel: 'M' })
  } catch (err) {
    logWarn('walk-up', 'QR code not drawn; the link is still answered', { err })
    return null
  }
}

/** The time an entry is in, as the door says it: the time's own label, else HH:MM; null for an event with no times. */
function timeLabelOf(race, waveId) {
  const wave = waveId ? (Array.isArray(race?.waves) ? race.waves : []).find((w) => w.id === waveId) : null
  return wave ? waveLabel(wave) : null
}

async function answerFor(db, race, { registrationId, registeredAt = null, payment, overCapacity, duplicate, nowMs, partySize = null, waveId = null }) {
  const payUrl = await payUrlFor(db, race, payment.id)
  return {
    ok: true,
    data: {
      registration_id: registrationId,
      payment_id: payment.id,
      pay_url: payUrl,
      qr_data_url: await qrDataUrl(payUrl),
      amount_label: formatMoneyMinor(payment.amount_cents, payment.currency || 'EUR'),
      hold_note: holdNote(race, {
        provider: payment.payment_provider || null,
        registeredAtMs: registeredAt ? Date.parse(registeredAt) : NaN,
        paymentAtMs: payment.created_at ? Date.parse(payment.created_at) : NaN,
        nowMs,
      }),
      over_capacity: overCapacity === true,
      duplicate,
      // What the entry itself holds. For an entry found again these can differ
      // from what was typed just now, and the phone says so.
      party_size: Number.isInteger(partySize) && partySize > 0 ? partySize : null,
      wave_id: waveId || null,
      time_label: timeLabelOf(race, waveId),
    },
  }
}

/**
 * The walk-up this staff member already made for this email, lead name, time
 * and party size inside the repeat window, or null. A failed read is null (and
 * logged): a second unpaid entry is the lesser harm than refusing at the door.
 */
export async function findRecentWalkUp(db, { raceId, staffId, email, name, partySize, waveId, nowMs = Date.now() }) {
  const wanted = foldEntryName(name)
  const { data, error } = await db
    .from('race_payments')
    .select('id, race_registration_id, contact_name, member_count, non_member_count, amount_cents, currency, status, payment_provider, metadata, created_at')
    .eq('race_event_id', raceId)
    .eq('kind', 'entry')
    .eq('contact_email', email)
    .gte('created_at', new Date(nowMs - WALK_UP_REPEAT_WINDOW_MS).toISOString())
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(20)
  if (error) {
    logWarn('walk-up', 'repeat check could not be read', { err: error, eventId: raceId })
    return null
  }
  const mine = (data || []).filter((p) => p.race_registration_id
    && p.metadata?.walk_up === true
    && p.metadata?.created_by === staffId
    && foldEntryName(p.contact_name) === wanted
    && (Number(p.member_count) || 0) + (Number(p.non_member_count) || 0) === partySize
    && (p.status === 'pending' || p.status === 'completed'))
  for (const payment of mine) {
    const { data: reg, error: regErr } = await db
      .from('race_registrations')
      .select('id, status, wave_id, active_payment_id, registered_at')
      .eq('id', payment.race_registration_id)
      .maybeSingle()
    if (regErr || !reg) continue
    if (reg.status !== 'pending_payment' && reg.status !== 'confirmed') continue
    if ((reg.wave_id || null) !== (waveId || null)) continue
    return { registrationId: reg.id, registeredAt: reg.registered_at || null, payment, overCapacity: payment.metadata.over_capacity === true }
  }
  return null
}

export const walkUpPressKey = (raceId, staffId, email, name, partySize, waveId) =>
  `walk-up-once:${raceId}:${createHash('sha256').update(`${staffId}:${email}:${foldEntryName(name)}:${partySize}:${waveId || ''}`).digest('hex').slice(0, 32)}`

/** Give a press lock back after a walk-up that made nothing, so a corrected retry is not held. */
async function releasePress(db, key) {
  const { error } = await db.from('rate_limit_buckets').delete().eq('bucket_key', key)
  if (error) logWarn('walk-up', 'press lock not released; a retry waits out the window', { err: error })
}

/**
 * This contact's entries at this event in this lead name that stand: a paid
 * place, an unpaid one still inside its hold, or a solo entry that was placed
 * in a team. A lapsed or cancelled entry is not one.
 * @returns {Promise<{ ok: true, rows: object[] } | { ok: false }>}
 */
async function standingEntriesFor(db, { race, captainContactId, leadName, nowMs }) {
  const { data: regs, error } = await db
    .from('race_registrations')
    .select('id, status, registered_at, team_id, wave_id, active_payment_id, promo_code_id, team:teams ( size )')
    .eq('race_event_id', race.id)
    .eq('contact_id', captainContactId)
    .in('status', [...LIVE_REGISTRATION_STATUSES, 'placed'])
    .order('id', { ascending: true })
    .limit(200)
  if (error) return { ok: false }
  // A placed solo holds no place of its own (it is counted in its team), but
  // it is that person's entry here all the same.
  const holding = (regs || []).filter((r) => r.team_id && (r.status === 'placed' || holdsPlace(r, nowMs, race)))
  if (holding.length === 0) return { ok: true, rows: [] }
  const { data: leads, error: leadErr } = await db
    .from('team_members')
    .select('team_id, name')
    .in('team_id', [...new Set(holding.map((r) => r.team_id))])
    .eq('role', 'captain')
    .order('id', { ascending: true })
    .limit(500)
  if (leadErr) return { ok: false }
  const wanted = foldEntryName(leadName)
  const teams = new Set((leads || []).filter((m) => foldEntryName(m.name) === wanted).map((m) => m.team_id))
  return { ok: true, rows: holding.filter((r) => teams.has(r.team_id)) }
}

const STANDING_UNREAD = 'The existing entries could not be checked. Nobody was added. Try again.'
const final = (s) => s.regStatus === 'confirmed' || s.regStatus === 'placed'

/**
 * What this person's standing entries here mean for a walk-up, by the public
 * form's own rebook rule (resolveRebookState: the provider is asked, so a dead
 * checkout is never handed back and a payment that has just landed counts):
 *   { done: <refusal> }   a paid or placed entry in that name; or something
 *                         could not be read (nothing is ever cleared on a guess)
 *   { done: <answer> }    an unpaid entry whose checkout is live: its own link
 *   { stale: rows }       unpaid entries whose checkout is KNOWN to have died
 *                         (cleared before a new one is made), or none at all
 */
async function judgeStanding(db, { race, captainContactId, leadName, nowMs }) {
  const standing = await standingEntriesFor(db, { race, captainContactId, leadName, nowMs })
  if (!standing.ok) return { done: refuse(503, 'not_added', STANDING_UNREAD) }
  const states = []
  for (const row of standing.rows) {
    states.push({ row, ...(await resolveRebookState(db, row, race, { nowMs })) })
  }
  if (states.some(final)) return { done: refuse(409, 'already_registered', ALREADY_PLACED_MESSAGE) }
  // A payment that could not be read: its checkout may be open. Not resumed,
  // not cleared.
  if (states.some((s) => s.unknown)) return { done: refuse(503, 'standing_unknown', STANDING_UNKNOWN_MESSAGE) }
  const live = states.find((s) => s.livePaymentId)
  if (live) {
    const { data: payment, error } = await db
      .from('race_payments')
      .select('id, amount_cents, currency, payment_provider, metadata, created_at')
      .eq('id', live.livePaymentId)
      .maybeSingle()
    if (error || !payment) return { done: refuse(503, 'standing_unknown', STANDING_UNKNOWN_MESSAGE) }
    return {
      done: await answerFor(db, race, {
        registrationId: live.row.id,
        registeredAt: live.row.registered_at,
        payment,
        overCapacity: payment.metadata?.over_capacity === true,
        duplicate: true,
        nowMs,
        partySize: Number(live.row.team?.size) || null,
        waveId: live.row.wave_id || null,
      }),
    }
  }
  // Still pending by our rows, but the provider says the checkout is gone: the
  // public form clears these.
  return { stale: states.map((s) => s.row) }
}

/**
 * Clear this person's own dead unpaid entries, as the public form does on a
 * rebook, so the new entry neither sits beside one nor is counted against it.
 * Returns null to go on, or the answer to give instead:
 *   - an entry solos were placed into is never cleared (FINDTEAM.9, the public
 *     form's own guard), and an unreadable count refuses;
 *   - the delete is held to this contact's row while it is STILL unpaid. If it
 *     matched nothing the entry changed in the gap (paid, most likely): it is
 *     judged once more, and a paid one answers 409.
 */
async function clearStaleEntries(db, { race, captainContactId, leadName, rows, nowMs }) {
  for (const row of rows) {
    const placedInto = await entryHasPlacedSolos(db, row.id)
    if (placedInto.error) return refuse(503, 'standing_unknown', STANDING_UNKNOWN_MESSAGE)
    if (placedInto.placed) return refuse(409, 'entry_has_placements', HAS_PLACEMENTS_MESSAGE)
    const { error, cleared } = await clearStaleEntry(db, row, (q) => q.eq('contact_id', captainContactId).eq('status', 'pending_payment'))
    if (error) return refuse(500, 'not_added', 'Their earlier unfinished entry could not be cleared. Nobody was added. Try again.')
    if (!cleared) {
      const again = await judgeStanding(db, { race, captainContactId, leadName, nowMs })
      if (again.done) return again.done
      // Still there, still dead, and still not deleted: nothing is certain.
      if (again.stale.some((r) => r.id === row.id)) return refuse(503, 'standing_unknown', STANDING_UNKNOWN_MESSAGE)
    }
  }
  return null
}

/** Where this event's contacts live: a host event's at the organisation's master studio (HOST-MASTER.4). */
async function contactHomeFor(db, race) {
  let hostRow = null
  if (race.host_id) {
    const { data } = await db
      .from('event_hosts')
      .select('id, organization_id, anchor_location_id')
      .eq('id', race.host_id)
      .maybeSingle()
    hostRow = data || null
  }
  return {
    contactLocationId: hostRow ? ((await resolveMasterLocationId(db, hostRow)) || race.location_id) : race.location_id,
    contactInsertFields: hostRow ? { automations_exempt: true } : {},
  }
}

/**
 * @param {object} db  service-role client
 * @param {{
 *   staffId: string,
 *   race: object,   the event the route authorised on, read with WALK_UP_EVENT_COLUMNS
 *   input: { name: string, email: string, phone?: string|null, party_size?: number, wave_id?: string|null, confirm_over_capacity?: boolean },
 *   nowMs?: number,
 * }} args
 * @returns {Promise<
 *   | { ok: true, data: { registration_id: string, payment_id: string, pay_url: string, qr_data_url: string|null,
 *       amount_label: string, hold_note: string, over_capacity: boolean, duplicate: boolean } }
 *   | { ok: false, status: number, code: string, message: string, spots_left?: number|null }
 * >}
 */
export async function addWalkUpEntry(db, { staffId, race, input, nowMs = Date.now() }) {
  const eventRefusal = walkUpEventRefusal(race, nowMs)
  if (eventRefusal) return eventRefusal

  const name = input.name.trim()
  const email = input.email.trim().toLowerCase()

  // A phone is never demanded at the door; one that IS given is held to the
  // event form's own rule.
  const judgedPhone = judgeEntryPhone(input.phone, { required: false })
  if (!judgedPhone.ok) return refuse(400, 'invalid_phone', judgedPhone.error)

  const sizes = allowedPartySizes(race)
  const partySize = input.party_size ?? sizes[0]
  if (!sizes.includes(partySize)) {
    return refuse(400, 'invalid_party_size', sizes.length === 1 ? `This event takes parties of ${sizes[0]} only.` : `Party size must be one of ${sizes.join(', ')}.`)
  }

  const waves = Array.isArray(race.waves) ? race.waves : []
  let wave = null
  if (waves.length > 0) {
    if (input.wave_id) wave = waves.find((w) => w.id === input.wave_id) || null
    else if (waves.length === 1) wave = waves[0]
    if (!wave) return refuse(400, input.wave_id ? 'invalid_wave' : 'wave_required', input.wave_id ? 'That time is not one of this event\'s.' : 'Choose a time.')
  }
  const waveId = wave ? wave.id : null

  // The price, exactly as the event page works it out for this party: member
  // rates, tiers and group prices included. Nothing is written yet.
  const entryAmount = resolveEntryAmountSettings(race)
  const chosenEntryCents = entryAmount.enabled ? entryAmount.suggested_cents : null
  const roster = manualEntryRoster({ name, email, partySize }).map((m) => ({ name: m.name, email: m.email }))
  let validatedRoster
  let priced
  try {
    validatedRoster = await validateEntryRoster(db, { race, roster, chosenEntryCents })
    priced = await priceEntryRoster(db, { race, validatedRoster, chosenEntryCents })
  } catch (err) {
    logError('walk-up', 'price could not be worked out', { err, eventId: race.id })
    priced = { ok: false }
  }
  if (!priced.ok) return refuse(503, 'pricing_unavailable', 'The price could not be worked out just now. Nobody was added. Try again.')
  if (!(Number(priced.pricing?.total_cents) > 0)) {
    // A truly free event, or a paid one where THIS party has nothing to pay
    // (a member price of nothing, a members-only event with no other price).
    return eventChargesSomeone(race)
      ? refuse(409, 'nothing_to_pay', NOTHING_TO_PAY_MESSAGE)
      : refuse(409, 'free_event', FREE_EVENT_MESSAGE)
  }

  const same = { raceId: race.id, staffId, email, name, partySize, waveId, nowMs }
  const asRepeat = (first) => answerFor(db, race, { registrationId: first.registrationId, registeredAt: first.registeredAt, payment: first.payment, overCapacity: first.overCapacity, duplicate: true, nowMs, partySize, waveId })
  const pressed = await findRecentWalkUp(db, same)
  if (pressed) return asRepeat(pressed)

  // Already here in this name? Asked BEFORE the capacity count, which would
  // count their own held place against them. Only someone the CRM already
  // knows can have an entry, so nobody is created to ask.
  const home = await contactHomeFor(db, race)
  const knownContactId = await findContactInOrg(db, home.contactLocationId, email)
  if (knownContactId) {
    const judged = await judgeStanding(db, { race, captainContactId: knownContactId, leadName: name, nowMs })
    if (judged.done) return judged.done
    // Their own dead entry goes BEFORE the count too, or it would be counted
    // against them (a false "over the limit", or an over-capacity stamp on an
    // entry that fits). Everything above this line only reads; this delete is
    // the first write, and it removes only what the public form would remove
    // the moment the same person booked again.
    const stop = await clearStaleEntries(db, { race, captainContactId: knownContactId, leadName: name, rows: judged.stale, nowMs })
    if (stop) return stop
  }

  // Capacity. Never passed silently: over the limit needs the manager's own yes.
  const gate = await manualCapacityGate(db, { race, wave, partySize, confirmed: input.confirm_over_capacity === true, nowMs })
  if (!gate.ok) {
    if (gate.code === 'capacity_unknown') return refuse(503, 'capacity_unknown', 'The places left could not be checked. Try again.')
    const left = gate.spotsLeft
    const where = wave && waves.length > 1 ? waveLabel(wave) : 'This event'
    const who = partySize === 1 ? 'this person' : `these ${partySize}`
    return refuse(409, 'over_capacity',
      left > 0 ? placesLeftLine(where, left, partySize) : `${where} is full. Adding ${who} puts it over its limit.`,
      { spots_left: left })
  }
  // null = the count could not be read and the manager had already said yes.
  const overCapacity = gate.overCapacity

  // Two presses that arrive together: only the first goes on to write.
  const lockKey = walkUpPressKey(race.id, staffId, email, name, partySize, waveId)
  const press = await checkRateLimit(db, lockKey, { max: 1, windowMs: WALK_UP_REPEAT_WINDOW_MS })
  if (!press.allowed) {
    const first = await findRecentWalkUp(db, same)
    if (first) return asRepeat(first)
    return refuse(409, 'in_progress', 'This person is already being added. Check Entries, then try again in a couple of minutes if they are not there.')
  }

  // The lock is this press's from here: a walk-up that makes nothing gives it back.
  let result
  try {
    result = await writeWalkUp(db, { staffId, race, name, email, phone: judgedPhone.phone, partySize, waveId, validatedRoster, priced, overCapacity, nowMs, home, judgedFor: knownContactId })
  } catch (err) {
    await releasePress(db, lockKey)
    throw err
  }
  // Nothing new was made (a refusal, or an entry found again): the lock goes back.
  if (!result.ok || result.releaseLock) await releasePress(db, lockKey)
  if (result.releaseLock) return { ok: true, data: result.data }
  return result
}

async function writeWalkUp(db, { staffId, race, name, email, phone, partySize, waveId, validatedRoster, priced, overCapacity, nowMs, home, judgedFor }) {
  const { contactLocationId, contactInsertFields } = home

  const captainContactId = await findOrCreateRaceContact({
    db, locationId: contactLocationId, email, name, phone, insertFields: contactInsertFields,
  })
  if (!captainContactId) return refuse(500, 'not_added', NOT_ADDED)

  // The standing entries were judged (and any dead one cleared) for the
  // contact the lookup found. If the entry is being made for another row (two
  // contacts on one address, or a contact made a moment ago), that one is
  // judged here: never a second place in the same name.
  if (captainContactId !== judgedFor) {
    const found = (r) => (r.ok ? { ...r, releaseLock: true } : r)
    const judged = await judgeStanding(db, { race, captainContactId, leadName: name, nowMs })
    if (judged.done) return found(judged.done)
    const stop = await clearStaleEntries(db, { race, captainContactId, leadName: name, rows: judged.stale, nowMs })
    if (stop) return found(stop)
  }

  // EVENTTEAM.1 — the team row, by the one rule every signup uses. The lead's
  // own team of this name that still has an entry here (a lapsed or cancelled
  // one: a standing one was answered above) is left exactly as it is, and this
  // entry gets a row of its own under the next free name.
  const teamArgs = { locationId: race.location_id, raceEventId: race.id, name, size: partySize, captainContactId }
  const unresolved = (r) => (r.reason === 'read_failed'
    ? refuse(503, 'not_added', 'The entry name could not be checked. Nobody was added. Try again.')
    : refuse(500, 'not_added', NOT_ADDED))
  let resolved = await resolveEventTeam(db, teamArgs)
  if (!resolved.ok) return unresolved(resolved)
  if (resolved.reused) {
    const { data: here, error: hereErr } = await db
      .from('race_registrations')
      .select('id')
      .eq('race_event_id', race.id)
      .eq('team_id', resolved.teamId)
      .limit(1)
    if (hereErr) return refuse(503, 'not_added', 'The existing entries could not be checked. Nobody was added. Try again.')
    if (here && here.length > 0) {
      resolved = await resolveEventTeam(db, { ...teamArgs, neverReuse: true })
      if (!resolved.ok) return unresolved(resolved)
    } else {
      const { error: sizeErr } = await db.from('teams').update({ size: partySize }).eq('id', resolved.teamId)
      if (sizeErr) return refuse(500, 'not_added', NOT_ADDED)
    }
  }

  // The entry and its payment: the public register route's own core. No promo,
  // no answers, no attribution and no marketing tick (registrationFields is
  // absent, so marketing_consent stays NULL).
  const created = await createEntryWithPayment(db, {
    race,
    waveId,
    teamId: resolved.teamId,
    captain: { contactId: captainContactId, name, email, phone },
    validatedRoster,
    answers: { entry: null, people: [] },
    pricing: priced.pricing,
    tier: priced.tier,
    contactLocationId,
    contactInsertFields,
    paymentMetadata: { walk_up: true, created_by: staffId, over_capacity: overCapacity },
  })
  if (!created.ok) {
    logWarn('walk-up', 'entry not made', { reason: created.reason, eventId: race.id })
    if (created.reason === 'duplicate') {
      return refuse(409, 'already_registered', `${name} already has an entry at this event under this name. Nobody was added.`)
    }
    if (created.reason === 'payment_init') {
      return refuse(502, 'payment_init_failed', 'The payment link could not be made. Nobody was added. Try again.')
    }
    return refuse(500, 'not_added', NOT_ADDED)
  }

  // On the waitlist with this email: they hold a place now, so they are never
  // offered one (the public register route's own step).
  const claim = await claimWaitlistByEmail(db, { raceEventId: race.id, email, registrationId: created.registration.id })
  if (!claim.claimed && claim.reason !== 'not_on_list') {
    logWarn('walk-up', 'waitlist claim by email not recorded', { reason: claim.reason, registrationId: created.registration.id })
  }

  return answerFor(db, race, { registrationId: created.registration.id, registeredAt: created.registration.registered_at || null, payment: created.paymentResult.payment, overCapacity, duplicate: false, nowMs, partySize, waveId })
}
