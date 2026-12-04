// registration-move — move an event ENTRY (one race_registrations row: its
// people, its payment, its history) to another event. EVENT-MOVE.1.
//
// The unit is the entry, never the team: today every entry is a team (a solo
// is a team of one), and team-less single bookings are coming. Nothing here
// may assume `teams` is set.
//
// Split: the RULES are pure functions in this file (unit-tested with plain
// objects); the WRITES are one Postgres function, move_race_registration
// (mig 708), so a half-applied move cannot exist. Money is never touched: a
// price gap is computed, recorded and shown, nothing more.
//
// Spec: docs/superpowers/specs/2026-10-08-event-entry-move-design.md

import { wouldFit, spotsLeft } from './event-signups'
import { eventToday, earliestLocalToday } from './event-day'
import { logError, logWarn } from './log'
import { emitEvent, EVENT_TYPES } from './contact-events'
import { addEventAttendeesToHostList } from './host-contact-list'
import { sendRegistrationMovedEmail } from './race-confirmations'
import { moveLocationIds } from './move-locations'
import { holdingPlaces } from './entry-policy'
import { resolveEntryAmountSettings } from './charity-entry-amount'
import { bookingIsOpen } from './event-booking-window'
import { validateTeamRoster } from './member-validation'
import {
  MOVE_ERRORS, MOVE_ERROR_MESSAGES, membersOf,
  entryLabel, entryHeadcount, entryLeadEmail, perPersonFeeCents, computePriceGapCents,
} from './registration-entry'

// The pure, browser-safe helpers live in registration-entry.js (a client
// component imports them from there); re-exported so server callers and
// tests have one import path.
// EVENT-MOVE.6 — the organisation fence for a customer's move (Mia and the
// public entry routes); lives in move-locations.js, see its header.
export { moveLocationIds }

export {
  MOVE_ERRORS, MOVE_ERROR_MESSAGES,
  entryLabel, entryHeadcount, entryLeadEmail, perPersonFeeCents, computePriceGapCents,
}

const LIVE_STATUSES = new Set(['confirmed', 'pending_payment'])

/** Same payee when host_id matches, NULL (UN1T on Revolut) equal to NULL. */
export function samePayee(a, b) {
  return (a?.host_id || null) === (b?.host_id || null)
}

/**
 * Every rule in the spec's table, in order, on already-loaded rows. Pure.
 *
 * @param {object} args
 * @param {object} args.registration   race_registrations row with teams.team_members
 * @param {object} args.sourceEvent    race_events row
 * @param {object} args.targetEvent    race_events row with waves[]
 * @param {object|null} args.targetWave   race_waves row (null when none given)
 * @param {Array} args.targetWaveRegistrations  rows in that wave that HOLD a place
 *   ({status, team:{size}}; the caller filters with holdingPlaces, ENTRYPOLICY.1)
 * @param {number} args.checkinCount   race_checkins rows for the entry
 * @param {object|null} args.existingOnTarget  another entry of the same team on the target, any status
 * @param {boolean} [args.force]       true = skip wave_full
 * @param {string} [args.today]        YYYY-MM-DD; omitted, the TARGET event's
 *   studio day (TZ.9, event-day.js: needs targetEvent.locations.timezone)
 * @returns {{ ok: true } | { ok: false, error: string, spots_left?: number|null }}
 */
export function evaluateMove({
  registration, sourceEvent, targetEvent, targetWave, targetWaveRegistrations,
  checkinCount, existingOnTarget, force = false, today = null,
}) {
  const fail = (error, extra = {}) => ({ ok: false, error, ...extra })
  if (!registration) return fail(MOVE_ERRORS.NOT_FOUND)
  if (!LIVE_STATUSES.has(registration.status)) return fail(MOVE_ERRORS.NOT_ACTIVE)
  // EVENT-MOVE.4: an unpaid entry's payment link (Stripe session / Revolut order) is
  // priced for the SOURCE event; paid after a move, it would confirm the target at that price.
  if (registration.status === 'pending_payment') return fail(MOVE_ERRORS.PENDING_PAYMENT)
  if ((checkinCount || 0) > 0) return fail(MOVE_ERRORS.CHECKED_IN)
  if (registration.race_started_at || registration.race_finished_at) return fail(MOVE_ERRORS.CHECKED_IN)
  if (!targetEvent) return fail(MOVE_ERRORS.TARGET_UNAVAILABLE)
  // SAMETIME.1 — the entry's own event is a target only for a change of
  // TIME: another of its waves. No time, the entry's own time, or an event
  // with no times is same_event. Everything after this (published, upcoming,
  // wave belongs, capacity) still applies to the new time.
  if (targetEvent.id === registration.race_event_id) {
    const hasWaves = Array.isArray(targetEvent.waves) && targetEvent.waves.length > 0
    if (!hasWaves || !targetWave || targetWave.id === registration.wave_id) return fail(MOVE_ERRORS.SAME_EVENT)
  }
  if (targetEvent.active !== true || targetEvent.status !== 'published') return fail(MOVE_ERRORS.TARGET_UNAVAILABLE)
  if (!targetEvent.race_date || String(targetEvent.race_date).slice(0, 10) < (today || eventToday(targetEvent))) return fail(MOVE_ERRORS.TARGET_UNAVAILABLE)
  if (!samePayee(sourceEvent, targetEvent)) return fail(MOVE_ERRORS.DIFFERENT_PAYEE)

  // Any row of the same team on the target, cancelled included: UNIQUE
  // (race_event_id, team_id) is not partial, so the write would refuse it.
  // A cross-studio move clones the team, so it cannot collide.
  const crossesStudio = (sourceEvent?.location_id || null) !== (targetEvent.location_id || null)
  if (!crossesStudio && registration.team_id && existingOnTarget) {
    return fail(MOVE_ERRORS.ALREADY_ENTERED)
  }

  const headcount = entryHeadcount(registration)
  const sizes = targetEvent.allowed_team_sizes
  if (Array.isArray(sizes) && sizes.length > 0 && !sizes.includes(headcount)) return fail(MOVE_ERRORS.HEADCOUNT_NOT_ALLOWED)

  const targetHasWaves = Array.isArray(targetEvent.waves) && targetEvent.waves.length > 0
  if (targetHasWaves && !targetWave) return fail(MOVE_ERRORS.WAVE_REQUIRED)
  if (targetWave && targetWave.race_event_id !== targetEvent.id) return fail(MOVE_ERRORS.WRONG_EVENT)

  if (targetWave && !force) {
    const mode = targetEvent.capacity_mode === 'people' ? 'people' : 'teams'
    const regs = Array.isArray(targetWaveRegistrations) ? targetWaveRegistrations : []
    // ENTRYPOLICY.1 — the rows given hold a place (holdingPlaces); a fresh
    // unpaid entry among them counts.
    if (!wouldFit(targetWave.capacity, regs, mode, headcount, { held: true })) {
      return fail(MOVE_ERRORS.WAVE_FULL, { spots_left: spotsLeft(targetWave.capacity, regs, mode, { held: true }) })
    }
  }
  return { ok: true }
}

/**
 * CHARITYENTRY.1 — the price gap of a move, except that on an event where
 * entrants choose their own amount there is no fixed price to take a
 * difference from: what they paid stands, so the gap is 0.
 */
export function movePriceGapCents(args) {
  if (resolveEntryAmountSettings(args.sourceEvent).enabled || resolveEntryAmountSettings(args.targetEvent).enabled) return 0
  return computePriceGapCents(args)
}

const EVENT_COLUMNS = `
  id, name, slug, race_date, location_id, host_id, active, status, kind,
  capacity_mode, allowed_team_sizes, members_only, registration_opens_at, registration_closes_at,
  member_pricing_enabled, member_fee_cents, non_member_fee_cents, payment_currency,
  venue_name, accent_hex, hero_image_url, sending_location_id,
  moved_email_subject, moved_email_intro, entry_policy, pricing_tiers, charity_enabled, charity,
  waves:race_waves ( id, race_event_id, start_time, label, capacity, display_order ),
  locations:location_id ( id, name, is_host_anchor, organization_id, timezone )
`

/**
 * The entry with its lead contact, team, roster and source event.
 * { registration, error }: error is set only when the read FAILED, so the
 * caller can tell "no such entry" (not_found) from "could not read it"
 * (load_failed). Exported for the move routes' own access lookup, so a
 * failed read answers 500 there rather than a 404 that hides an outage.
 */
export async function readRegistrationForMove(db, registrationId) {
  const { data, error } = await db
    .from('race_registrations')
    .select(`
      id, status, race_event_id, wave_id, team_id, contact_id, registered_at,
      race_started_at, race_finished_at,
      contact:contact_id ( id, first_name, last_name, email, location_id ),
      teams:team_id ( id, name, size, location_id,
        team_members ( id, name, email, role, is_member, contact_id ) ),
      wave:wave_id ( id, start_time, label ),
      race:race_event_id ( ${EVENT_COLUMNS} )
    `)
    .eq('id', registrationId)
    .maybeSingle()
  if (error) {
    logError('registration-move', 'entry load failed', { err: error, registrationId })
    return { registration: null, error }
  }
  return { registration: data || null, error: null }
}

/** The not_found / load_failed refusal for a read that produced no entry. */
function entryReadRefusal(error) {
  return { ok: false, error: error ? MOVE_ERRORS.LOAD_FAILED : MOVE_ERRORS.NOT_FOUND }
}

async function loadEvent(db, eventId) {
  const { data, error } = await db.from('race_events').select(EVENT_COLUMNS).eq('id', eventId).maybeSingle()
  if (error) {
    logError('registration-move', 'target load failed', { err: error, eventId })
    return null
  }
  return data || null
}

/**
 * A CUSTOMER's own move is a new sign-up to the target event in the two
 * respects the public form enforces, so it obeys both on the TARGET:
 *   - its booking window (event-booking-window.js, the one place that decides
 *     it): not before it opens, not after it closes;
 *   - its members-only gate: everyone on the entry is a member, looked up now
 *     by the form's own check (validateTeamRoster) at the target's studio. A
 *     person with no email cannot be verified.
 * The entry's own event (a change of time) is not a new sign-up and is not
 * judged. A staff or host move is an operator's decision: callers that do not
 * pass `customer` never reach this.
 *
 * `memberChecks` (a Map) keeps one lookup per studio across a list of targets.
 * @returns {Promise<boolean>}
 */
async function customerMayEnter(db, { registration, targetEvent, nowMs = Date.now(), memberChecks = new Map() }) {
  if (targetEvent.id === registration.race_event_id) return true
  if (!bookingIsOpen(targetEvent, { now: nowMs })) return false
  if (targetEvent.members_only !== true) return true
  const studio = targetEvent.location_id || null
  if (!memberChecks.has(studio)) {
    const people = membersOf(registration).map((m) => ({ name: m?.name || '', email: m?.email || null }))
    if (people.length === 0 && registration.contact?.email) people.push({ name: '', email: registration.contact.email })
    const roster = people.length > 0 ? await validateTeamRoster({ db, members: people, locationId: studio }) : []
    memberChecks.set(studio, roster.length > 0 && roster.every((m) => m?.is_member === true))
  }
  return memberChecks.get(studio)
}

const WAVE_PAGE = 1000

/**
 * Live rows in the given waves, shaped for event-signups' counters, in ONE
 * query paged past the 1,000-row cap. { rows, error }: on a failed read the
 * caller refuses (load_failed); an empty-looking wave would pass a full one.
 * ENTRYPOLICY.1: `registered_at` rides along so the caller can keep only the
 * rows that still hold a place (holdingPlaces, per target event's policy).
 */
export async function loadWaveRegistrations(db, waveIds) {
  const ids = [...new Set((waveIds || []).filter(Boolean))]
  if (ids.length === 0) return { rows: [], error: null }
  const rows = []
  for (let from = 0; ; from += WAVE_PAGE) {
    const { data, error } = await db
      .from('race_registrations')
      .select('id, status, wave_id, registered_at, looking_for_team, team:teams!team_id ( size )') // FINDTEAM.2, ENTRYPOLICY.1
      .in('wave_id', ids)
      .in('status', ['confirmed', 'pending_payment'])
      .order('id')
      .range(from, from + WAVE_PAGE - 1)
    if (error) {
      logError('registration-move', 'wave load failed', { err: error, waveCount: ids.length })
      return { rows: null, error }
    }
    rows.push(...(data || []))
    if (!data || data.length < WAVE_PAGE) break
  }
  return { rows, error: null }
}

export function groupByWave(rows) {
  const byWave = new Map()
  for (const r of rows || []) {
    if (!byWave.has(r.wave_id)) byWave.set(r.wave_id, [])
    byWave.get(r.wave_id).push(r)
  }
  return byWave
}

/**
 * Check-ins on the entry. { count, error }: a failed count is load_failed.
 * Exported (EVENT-MOVE.6) for the public entry routes' "can this move" answer.
 */
export async function countEntryCheckins(db, registrationId) {
  return countCheckins(db, registrationId)
}

async function countCheckins(db, registrationId) {
  const { count, error } = await db
    .from('race_checkins')
    .select('id', { count: 'exact', head: true })
    .eq('race_registration_id', registrationId)
  if (error) {
    logError('registration-move', 'check-in count failed', { err: error, registrationId })
    return { count: null, error }
  }
  return { count: count || 0, error: null }
}

/**
 * Another row of the same team on the target, any status.
 * { existing, error }: a failed lookup is load_failed, never a guess.
 */
async function findExistingOnTarget(db, { teamId, targetEventId, registrationId }) {
  if (!teamId) return { existing: null, error: null }
  const { data, error } = await db
    .from('race_registrations')
    .select('id, status')
    .eq('team_id', teamId)
    .eq('race_event_id', targetEventId)
    .neq('id', registrationId)
    .limit(1)
    .maybeSingle()
  if (error) {
    logError('registration-move', 'existing-entry check failed', { err: error, teamId, targetEventId })
    return { existing: null, error }
  }
  return { existing: data || null, error: null }
}

function sortWaves(waves) {
  return (waves || []).slice().sort((a, b) =>
    (a.display_order ?? 0) - (b.display_order ?? 0) || String(a.start_time || '').localeCompare(String(b.start_time || '')))
}

/**
 * The first name of the person the moved email is written to, for the
 * dialog's "Email <name>" box. The SAME order as entryLeadEmail: the lead
 * contact if it has an email, else the captain if they have one, else the
 * first member with one. Whoever holds the address is the person named, so a
 * contact with an email but no first name answers null, never someone else.
 * null (the dialog says "the customer") when no one on the entry has an email.
 */
function entryLeadFirstName(registration) {
  const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const first = (name) => clean(name)?.split(/\s+/)[0] || null
  const contact = registration?.contact
  if (clean(contact?.email)) return first(contact.first_name)
  const members = membersOf(registration)
  const captain = members.find((m) => m?.role === 'captain')
  if (clean(captain?.email)) return first(captain.name)
  const withEmail = members.find((m) => clean(m?.email))
  return withEmail ? first(withEmail.name) : null
}

function entrySummary(registration) {
  const members = membersOf(registration)
  return {
    id: registration.id,
    status: registration.status,
    label: entryLabel(registration),
    headcount: entryHeadcount(registration),
    lead_first_name: entryLeadFirstName(registration),
    member_count: members.filter((m) => m?.is_member === true).length,
    non_member_count: members.filter((m) => m?.is_member !== true).length,
    team_id: registration.team_id || null,
  }
}

/**
 * The events an entry may move to, for the dialog's picker: same payee,
 * published, upcoming, not the source, at an allowed studio, with each wave's
 * spots_left and this entry's price gap. Staff-only output (shows capacity).
 *
 * @param {object} db  service-role client
 * @param {object} args
 * @param {string} args.registrationId
 * @param {Set<string>|null} [args.allowedEventIds]   host caller: its own events
 * @param {string[]|null} [args.allowedLocationIds]   staff caller: getUserLocationIds (null = master)
 * @param {string} [args.today]  one YYYY-MM-DD for every target; omitted, each
 *   target is upcoming by its own studio's day (TZ.9: the list crosses studios)
 * @param {boolean} [args.sameEventTimes]  SAMETIME.1: also offer the entry's OWN
 *   event, first, when it has another time (`same_event: true`, the entry's
 *   wave flagged `current`). Off by default: the customer page and Mia list
 *   dates, and only the staff and host dialogs ask for it.
 * @param {boolean} [args.customer]  the customer's own page: leave out every
 *   target a customer move would refuse (customerMayEnter)
 */
export async function listMoveTargets(db, { registrationId, allowedEventIds = null, allowedLocationIds = null, today = null, sameEventTimes = false, customer = false }) {
  const { registration, error: readErr } = await readRegistrationForMove(db, registrationId)
  if (!registration) return entryReadRefusal(readErr)
  const source = registration.race

  // Payee and studio are filtered in the query so the row cap applies to
  // eligible events only; the JS checks below stay as a belt.
  let query = db
    .from('race_events')
    .select(EVENT_COLUMNS)
    .eq('active', true)
    .eq('status', 'published')
    .gte('race_date', today || earliestLocalToday())
  query = source?.host_id ? query.eq('host_id', source.host_id) : query.is('host_id', null)
  if (Array.isArray(allowedLocationIds)) query = query.in('location_id', allowedLocationIds)
  const { data: events, error } = await query
    .order('race_date', { ascending: true })
    .limit(200)
  if (error) {
    logError('registration-move', 'targets load failed', { err: error, registrationId })
    return { ok: false, error: MOVE_ERRORS.LOAD_FAILED }
  }

  const members = membersOf(registration)
  const headcount = entryHeadcount(registration)
  let eligible = (events || []).filter((ev) => {
    // SAMETIME.1 — the source is a target only for a change of time.
    if (ev.id === source?.id && (!sameEventTimes || (ev.waves || []).length < 2)) return false
    if (!samePayee(source, ev)) return false
    if (allowedEventIds && !allowedEventIds.has(ev.id)) return false
    if (Array.isArray(allowedLocationIds) && !allowedLocationIds.includes(ev.location_id)) return false
    // TZ.9: the query floor is the earliest studio day; each target is
    // upcoming by its OWN studio's day (evaluateMove's rule).
    if (!today && String(ev.race_date).slice(0, 10) < eventToday(ev)) return false
    // The same rule as evaluateMove's headcount_not_allowed: never offer it.
    const sizes = ev.allowed_team_sizes
    if (Array.isArray(sizes) && sizes.length > 0 && !sizes.includes(headcount)) return false
    return true
  })
  if (customer) {
    // Never offer a customer a date their own move would refuse.
    const open = []
    const memberChecks = new Map()
    for (const ev of eligible) {
      if (await customerMayEnter(db, { registration, targetEvent: ev, memberChecks })) open.push(ev)
    }
    eligible = open
  }

  const { rows: waveRows, error: waveErr } = await loadWaveRegistrations(db, eligible.flatMap((ev) => (ev.waves || []).map((w) => w.id)))
  if (waveErr) return { ok: false, error: MOVE_ERRORS.LOAD_FAILED }
  const byWave = groupByWave(waveRows)
  const nowMs = Date.now()

  const targets = []
  for (const ev of eligible) {
    const mode = ev.capacity_mode === 'people' ? 'people' : 'teams'
    const sameEvent = ev.id === source?.id
    const waves = sortWaves(ev.waves).map((w) => ({
      id: w.id, start_time: w.start_time, label: w.label, capacity: w.capacity,
      // ENTRYPOLICY.1 — a lapsed unpaid entry no longer holds its place.
      spots_left: spotsLeft(w.capacity, holdingPlaces(byWave.get(w.id) || [], nowMs, ev), mode, { held: true }),
      // SAMETIME.1 — the time the entry already has (the dialog disables it).
      current: sameEvent && w.id === (registration.wave_id || null),
    }))
    const target = {
      id: ev.id, name: ev.name, race_date: ev.race_date, kind: ev.kind,
      location_id: ev.location_id, location_name: ev.locations?.name || '',
      crosses_studio: (ev.location_id || null) !== (source?.location_id || null),
      capacity_mode: mode,
      same_event: sameEvent,
      // TIERS.1 — the gap is the base fees; the dialog says tiers are not in it.
      has_tiers: Array.isArray(ev.pricing_tiers) && ev.pricing_tiers.length > 0,
      // A change of time costs nothing: same event, same fees.
      price_gap_cents: sameEvent ? 0 : movePriceGapCents({ sourceEvent: source, targetEvent: ev, members, headcount }),
      currency: ev.payment_currency || source?.payment_currency || 'EUR',
      waves,
    }
    // The entry's own event leads the list: a change of time is the common ask.
    if (sameEvent) targets.unshift(target)
    else targets.push(target)
  }
  return {
    ok: true,
    entry: entrySummary(registration),
    source: { event_id: source?.id || null, event_name: source?.name || '', race_date: source?.race_date || null, wave_id: registration.wave_id || null, location_id: source?.location_id || null, has_tiers: Array.isArray(source?.pricing_tiers) && source.pricing_tiers.length > 0 },
    targets,
  }
}

/**
 * move_race_registration's re-check under the row lock (mig 708) raises
 * SQLSTATE P0003, which PostgREST passes through in `code`. The code alone
 * decides: a message that happens to say "conflict" is not this.
 */
function isConflict(err) {
  return err?.code === 'P0003'
}

/**
 * EVENT-MOVE.6 — every rule of a move, on fresh reads, with NOTHING written:
 * the dry run moveRegistration itself runs first, and the customer route runs
 * before it takes money for a dearer target (so nobody pays for a move the
 * rules would refuse). Same refusals as moveRegistration.
 *
 * `customer`: the move is the customer's own, so the target's booking window
 * and members-only gate apply (customerMayEnter). Staff and host callers omit it.
 *
 * @returns {Promise<{ ok: true, registration: object, targetEvent: object, targetWave: object|null, headcount: number, priceGapCents: number }
 *         | { ok: false, error: string, spots_left?: number|null }>}
 */
export async function checkMove(db, {
  registrationId, targetEventId, targetWaveId = null,
  force = false, allowedEventIds = null, allowedLocationIds = null, expectedSourceEventId = null,
  today = null, customer = false,
}) {
  const { registration, error: readErr } = await readRegistrationForMove(db, registrationId)
  if (!registration) return entryReadRefusal(readErr)
  if (expectedSourceEventId && registration.race_event_id !== expectedSourceEventId) {
    logWarn('registration-move', 'entry left the event the caller authorised; refused as conflict', { registrationId, expectedSourceEventId, actualEventId: registration.race_event_id })
    return { ok: false, error: MOVE_ERRORS.CONFLICT }
  }
  // Outside the host's own events: 404, the host fence.
  if (allowedEventIds && !allowedEventIds.has(targetEventId)) return { ok: false, error: MOVE_ERRORS.NOT_FOUND }

  // A missing or unreadable target is the target's problem, not the entry's.
  const targetEvent = await loadEvent(db, targetEventId)
  if (!targetEvent) return { ok: false, error: MOVE_ERRORS.TARGET_UNAVAILABLE }
  // EVENT-MOVE.6 — the customer's fence (moveLocationIds): a studio outside
  // the entry's organisation is not a place this entry can go.
  if (Array.isArray(allowedLocationIds) && !allowedLocationIds.includes(targetEvent.location_id)) {
    return { ok: false, error: MOVE_ERRORS.TARGET_UNAVAILABLE }
  }
  // A customer's own move: the target's booking window and members-only gate.
  if (customer && !(await customerMayEnter(db, { registration, targetEvent }))) {
    return { ok: false, error: MOVE_ERRORS.TARGET_UNAVAILABLE }
  }
  const targetWave = targetWaveId ? (targetEvent.waves || []).find((w) => w.id === targetWaveId) || { id: targetWaveId, race_event_id: null } : null

  const [waveRead, checkinRead, existingRead] = await Promise.all([
    targetWave?.race_event_id ? loadWaveRegistrations(db, [targetWave.id]) : Promise.resolve({ rows: [], error: null }),
    countCheckins(db, registrationId),
    findExistingOnTarget(db, { teamId: registration.team_id, targetEventId, registrationId }),
  ])
  // A read that failed refuses the move as load_failed (fail closed, and
  // honestly: "try again", not a rule the entry did not break).
  if (waveRead.error || checkinRead.error || existingRead.error) return { ok: false, error: MOVE_ERRORS.LOAD_FAILED }

  const verdict = evaluateMove({
    registration, sourceEvent: registration.race, targetEvent, targetWave,
    // One wave was asked for, so every row is that wave's. ENTRYPOLICY.1: only
    // the rows that still hold a place under the TARGET event's policy.
    targetWaveRegistrations: holdingPlaces(waveRead.rows, Date.now(), targetEvent), checkinCount: checkinRead.count, existingOnTarget: existingRead.existing,
    force, today,
  })
  if (!verdict.ok) return verdict

  const headcount = entryHeadcount(registration)
  const priceGapCents = movePriceGapCents({ sourceEvent: registration.race, targetEvent, members: membersOf(registration), headcount })
  return { ok: true, registration, targetEvent, targetWave, headcount, priceGapCents }
}

/**
 * Move one entry. Rules first (checkMove: fresh reads, pure rules), then the
 * SQL function, then best-effort after-effects that never fail the move.
 *
 * `expectedSourceEventId`: the event the CALLER judged the entry on (a
 * route authorises on its own read, then this function reads again). When
 * given and the entry is no longer there, the answer is `conflict` before
 * any further read or write, so a move is never authorised at one studio
 * and carried out from another.
 *
 * `notified` is true only when the moved email was sent ('email' in the
 * sender's `sent`); false when notify was off or the sender skipped,
 * failed or threw.
 *
 * @returns {{ ok: true, move: object, registration: object, notified: boolean }
 *         | { ok: false, error: string, spots_left?: number|null }}
 */
export async function moveRegistration(db, {
  registrationId, targetEventId, targetWaveId = null,
  actor, note = null, notify = true, force = false, allowedEventIds = null, allowedLocationIds = null,
  expectedSourceEventId = null,
  today = null, customer = false,
}) {
  // Who moved it is recorded on every move (registration_moves.actor_type
  // is NOT NULL, checked to staff/host/agent/customer, mig 712): a caller
  // that omits it is a bug, not a refusal to show the operator.
  if (!actor?.type) throw new TypeError('actor.type is required')
  const checked = await checkMove(db, { registrationId, targetEventId, targetWaveId, force, allowedEventIds, allowedLocationIds, expectedSourceEventId, today, customer })
  if (!checked.ok) return checked
  const { registration, targetEvent, targetWave, headcount, priceGapCents } = checked
  const { data: move, error: rpcErr } = await db.rpc('move_race_registration', {
    p_registration_id: registrationId,
    // The event the rules were judged against: the function re-checks it
    // under the row lock and raises 'conflict' if the entry moved meanwhile.
    p_from_event_id: registration.race_event_id,
    p_to_event_id: targetEventId,
    p_to_wave_id: targetWave?.id || null,
    p_headcount: headcount,
    p_price_gap_cents: priceGapCents,
    p_forced: force === true,
    p_actor_type: actor.type,
    p_actor_id: actor?.id || null,
    p_actor_name: actor?.name || '',
    p_note: note || null,
  })
  if (rpcErr || !move) {
    if (isConflict(rpcErr)) {
      logWarn('registration-move', 'entry changed under the move; refused as conflict', { err: rpcErr, registrationId, targetEventId })
      return { ok: false, error: MOVE_ERRORS.CONFLICT }
    }
    logError('registration-move', 'move_race_registration failed', { err: rpcErr, registrationId, targetEventId })
    return { ok: false, error: MOVE_ERRORS.WRITE_FAILED }
  }

  // After-effects: each in its own try, none may fail the move.
  // The lead's email by the one rule (entryLeadEmail): the lead contact,
  // then the captain, then the first member with one. A team is never
  // assumed. No payment is loaded here, so its address is not a fallback.
  const leadEmail = entryLeadEmail({ registration, payment: null })
  if (!leadEmail) {
    logWarn('registration-move', 'no email on the entry; race.moved contact event skipped', { registrationId, moveId: move.id })
  } else {
    try {
      await emitEvent({
        db, eventType: EVENT_TYPES.RACE_MOVED, contactEmail: leadEmail,
        contactId: registration.contact_id || null, locationId: targetEvent.location_id || null,
        sourceType: 'race_registration', sourceId: registrationId,
        metadata: { from_event_id: registration.race_event_id, to_event_id: targetEventId, move_id: move.id, forced: force === true, price_gap_cents: priceGapCents },
      })
    } catch (e) { logWarn('registration-move', 'contact event failed', { err: e, registrationId }) }
  }
  try {
    // The timeline line sits at the contact's home studio (where staff read
    // their timeline), else the studio the entry was booked at.
    const timelineLocationId = registration.contact?.location_id || registration.race?.location_id || null
    if (registration.contact_id && timelineLocationId) {
      const { error: actErr } = await db.from('activities').insert({
        contact_id: registration.contact_id, location_id: timelineLocationId, kind: 'event', type: 'event',
        subject: `Entry moved from ${registration.race?.name || 'event'} to ${targetEvent.name} by ${actor?.name || 'staff'}`,
        note: `From ${registration.race?.name || 'event'} (${registration.race?.race_date || ''}) to ${targetEvent.name} (${targetEvent.race_date || ''}).${note ? ` Note: ${note}` : ''}`,
        done: true,
      })
      if (actErr) logWarn('registration-move', 'timeline row failed', { err: actErr, registrationId })
    }
  } catch (e) { logWarn('registration-move', 'timeline row threw', { err: e, registrationId }) }
  try {
    if (targetEvent.host_id) await addEventAttendeesToHostList(db, targetEventId)
  } catch (e) { logWarn('registration-move', 'host contact list sync failed', { err: e, targetEventId }) }
  let notified = false
  if (notify) {
    try {
      const sent = await sendRegistrationMovedEmail(db, { registrationId, moveId: move.id })
      notified = Array.isArray(sent?.sent) && sent.sent.includes('email')
    } catch (e) { logError('registration-move', 'moved email threw; the move stands', { err: e, registrationId, moveId: move.id }) }
  }
  return { ok: true, move, registration: { id: registrationId, race_event_id: targetEventId, wave_id: targetWave?.id || null }, notified }
}
