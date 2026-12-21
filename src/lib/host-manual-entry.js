// HOSTTOOLS.1 — a host adds an attendee to their OWN event by hand: a comp
// ticket, someone who paid cash, a sponsor's guest. The route
// (/api/host/events/[id]/attendees POST) has already signed the host in,
// refused an admin viewing as the host, and read the event as the host's own;
// everything after that is here.
//
// What an entry added by hand is:
//   - The same entry the staff "Add team" makes (createManualEntry), then the
//     same zero-amount payment row every free booking gets (createRacePayment's
//     free path, provider 'free'), so the attendee list, the check-in screen,
//     the CSV and the ticket email treat it like any other booking.
//   - Told apart by race_payments.metadata.manual_entry =
//     { by: 'host', host_id, reason, over_capacity } (over_capacity null =
//     confirmed by the host while the count could not be read).
//   - No money: no charge, no booking fee, no promo code, and no sale alert
//     (notifyNewSale is for a path that takes money; this one takes none).
//   - No marketing consent (nobody was shown the tick box: the registration's
//     marketing_consent stays NULL, which grants nothing, and no consent_log
//     row is written) and no attribution (it is not a conversion).
//
// Rules:
//   - It does not ask whether booking is open: a host adds people after
//     booking closed and on the day, and at an event they took off sale. An
//     event that is switched off (active = false) is refused, and so is one
//     that has never been on sale (everPublished, the slug freeze's own rule;
//     a row left 'rejected' was never on sale either).
//   - Capacity is respected unless the request says `confirm_over_capacity`.
//     A refusal carries the places left (it is the host's own event). A count
//     that could not be read is a refusal too, unless the host has confirmed.
//   - "Email them their ticket" (send_email, on by default) sends the event's
//     normal confirmation email and starts the sequences a free booking
//     starts. Off, no ticket email is sent and no sequence starts when they
//     are added; the event's later mail to everyone booked (reminders, the
//     rating request) still reaches them.
//   - A double press is one entry: the same host, event, email, lead name and
//     party size within DOUBLE_PRESS_WINDOW_MS gets the first entry back, with
//     the name the FIRST press stored. The same email under a different name
//     (a parent adding two children) is a new entry.
//   - A name that is taken never ends the add (createManualEntry's
//     renameWhenTaken); only a repeat of a standing entry is refused. An add
//     that fails gives its press lock back, so a corrected retry is not held.
//
// The host is answered only with what they typed, never with what the
// organisation holds on a matched contact.

import { createHash } from 'node:crypto'
import { createManualEntry, foldEntryName } from '@/lib/manual-entry'
import { everPublished } from '@/lib/event-slug'
import { createRacePayment } from '@/lib/race-payments'
import { sendRaceConfirmations } from '@/lib/race-confirmations'
import { triggerSequencesForRaceRegistered } from '@/lib/sequences'
import { claimWaitlistByEmail } from '@/lib/event-waitlist'
import { resolveMasterLocationId } from '@/lib/host-events'
import { judgeEntryPhone } from '@/lib/event-entry-phone'
import { allowedPartySizes, manualEntryRoster } from '@/lib/manual-entry-party'
import { wouldFit, spotsLeft } from '@/lib/event-signups'
import { holdingPlaces } from '@/lib/entry-policy'
import { LIVE_REGISTRATION_STATUSES } from '@/lib/audience-filter'
import { checkRateLimit } from '@/lib/rate-limit'
import { logError, logWarn } from '@/lib/log'

export { allowedPartySizes, manualEntryRoster }

export const DOUBLE_PRESS_WINDOW_MS = 2 * 60_000
export const MANUAL_ENTRY_REASON_MAX = 120
const PAGE = 1000
const refuse = (status, code, message, extra = {}) => ({ ok: false, status, code, message, ...extra })

const waveLabel = (w) => w?.label || String(w?.start_time || '').slice(0, 5)

/** Every live entry in one start time, paged; throws when a page cannot be read. */
async function readWaveEntries(db, raceId, waveId) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('race_registrations')
      .select('id, status, registered_at, looking_for_team, team:teams ( size )')
      .eq('race_event_id', raceId)
      .eq('wave_id', waveId)
      .in('status', LIVE_REGISTRATION_STATUSES)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`manual entry: wave entries read failed: ${error.message}`)
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

/**
 * Would a party of `partySize` fit the start time? The same count every other
 * gate uses (holdingPlaces + wouldFit, by the event's capacity mode).
 * @returns {Promise<{ known: true, fits: boolean, spotsLeft: number|null } | { known: false }>}
 */
export async function judgeManualCapacity(db, { race, wave, partySize, nowMs = Date.now() }) {
  if (!wave || wave.capacity === null || wave.capacity === undefined) return { known: true, fits: true, spotsLeft: null }
  const mode = race.capacity_mode === 'people' ? 'people' : 'teams'
  let rows
  try {
    rows = await readWaveEntries(db, race.id, wave.id)
  } catch (err) {
    logError('host-manual-entry', 'capacity could not be read', { err, eventId: race.id, waveId: wave.id })
    return { known: false }
  }
  const holding = holdingPlaces(rows, nowMs, race)
  return {
    known: true,
    fits: wouldFit(wave.capacity, holding, mode, partySize, { held: true }),
    spotsLeft: spotsLeft(wave.capacity, holding, mode, { held: true }),
  }
}

/**
 * The entry this host already added for this email, lead name and party size
 * at this event inside the double-press window, or null. A failed read is null
 * (and logged): a second entry is the lesser harm than refusing the host at
 * the door. `name` in the answer is the one the FIRST press stored.
 */
export async function findRecentManualEntry(db, { raceId, hostId, email, name, partySize, nowMs = Date.now() }) {
  const wanted = foldEntryName(name)
  const { data, error } = await db
    .from('race_payments')
    .select('id, race_registration_id, contact_name, non_member_count, metadata, created_at')
    .eq('race_event_id', raceId)
    .eq('payment_provider', 'free')
    .eq('contact_email', email)
    .gte('created_at', new Date(nowMs - DOUBLE_PRESS_WINDOW_MS).toISOString())
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(20)
  if (error) {
    logWarn('host-manual-entry', 'double-press check could not be read', { err: error, eventId: raceId })
    return null
  }
  const first = (data || []).find((p) => p.race_registration_id
    && p.metadata?.manual_entry?.host_id === hostId
    && foldEntryName(p.contact_name) === wanted
    && p.non_member_count === partySize)
  if (!first) return null
  const { data: reg, error: regErr } = await db
    .from('race_registrations')
    .select('id, status, registered_at')
    .eq('id', first.race_registration_id)
    .maybeSingle()
  if (regErr || !reg || reg.status === 'cancelled') return null
  return {
    registrationId: reg.id, registeredAt: reg.registered_at, paymentId: first.id,
    name: first.contact_name, partySize: first.non_member_count,
    overCapacity: first.metadata.manual_entry.over_capacity === true,
  }
}

export const pressKey = (raceId, hostId, email, name, partySize) =>
  `host-manual-entry-once:${raceId}:${createHash('sha256').update(`${hostId}:${email}:${foldEntryName(name)}:${partySize}`).digest('hex').slice(0, 32)}`

/** Give a press lock back after an add that made nothing, so a corrected retry is not held. */
async function releasePress(db, key) {
  const { error } = await db.from('rate_limit_buckets').delete().eq('bucket_key', key)
  if (error) logWarn('host-manual-entry', 'press lock not released; a retry waits out the window', { err: error })
}

/**
 * @param {object} db  service-role client
 * @param {{
 *   host: { id: string, organization_id?: string|null },
 *   race: object,   the host's OWN event, with its `waves` (the route's EVENT_COLUMNS)
 *   input: { name: string, email: string, phone?: string|null, party_size?: number, team_name?: string|null,
 *     wave_id?: string|null, guests?: Array<{ name?: string, email?: string|null }>, reason: string,
 *     send_email?: boolean, confirm_over_capacity?: boolean },
 *   nowMs?: number,
 * }} args
 * @returns {Promise<
 *   | { ok: true, data: { registration_id: string, registered_at: string, name: string, email: string,
 *       party_size: number|null, emailed: boolean, over_capacity: boolean, duplicate: boolean } }
 *   | { ok: false, status: number, code: string, message: string, spots_left?: number|null }
 * >}
 */
export async function addHostManualEntry(db, { host, race, input, nowMs = Date.now() }) {
  if (race.active !== true) return refuse(409, 'event_inactive', 'This event is switched off, so nobody can be added to it.')
  if (race.status !== 'published' && (race.status === 'rejected' || !everPublished(race))) {
    return refuse(409, 'never_published', 'Publish this event before adding attendees.')
  }

  const name = input.name.trim()
  const email = input.email.trim().toLowerCase()
  const sendEmail = input.send_email !== false
  const reason = input.reason.trim()

  // A phone is never demanded for a hand-added attendee (a host adding a
  // guest at the door may not have one); one that IS given is held to the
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

  const asDuplicate = (first) => ({
    ok: true,
    data: { registration_id: first.registrationId, registered_at: first.registeredAt, name: first.name || name, email, party_size: first.partySize ?? null, emailed: false, over_capacity: first.overCapacity, duplicate: true },
  })
  const same = { raceId: race.id, hostId: host.id, email, name, partySize, nowMs }
  const pressed = await findRecentManualEntry(db, same)
  if (pressed) return asDuplicate(pressed)

  // Capacity. Never passed silently: over the limit needs the host's own yes.
  const capacity = await judgeManualCapacity(db, { race, wave, partySize, nowMs })
  const confirmed = input.confirm_over_capacity === true
  if (!confirmed) {
    if (!capacity.known) return refuse(503, 'capacity_unknown', 'The places left could not be checked. Try again.')
    if (!capacity.fits) {
      const left = capacity.spotsLeft
      const where = wave && waves.length > 1 ? waveLabel(wave) : 'This event'
      const who = partySize === 1 ? 'this person' : `these ${partySize}`
      return refuse(409, 'over_capacity',
        left > 0
          ? `${where} has ${left} ${left === 1 ? 'place' : 'places'} left. Adding ${who} puts it over its limit.`
          : `${where} is full. Adding ${who} puts it over its limit.`,
        { spots_left: left })
    }
  }
  // null = the count could not be read and the host had already said yes.
  const overCapacity = capacity.known ? !capacity.fits : null

  // Two presses that arrive together: only the first goes on to write.
  const lockKey = pressKey(race.id, host.id, email, name, partySize)
  const press = await checkRateLimit(db, lockKey, { max: 1, windowMs: DOUBLE_PRESS_WINDOW_MS })
  if (!press.allowed) {
    const first = await findRecentManualEntry(db, same)
    if (first) return asDuplicate(first)
    return refuse(409, 'in_progress', 'This person is already being added. Check the list, then try again in a couple of minutes if they are not on it.')
  }

  // The lock is this press's from here: an add that makes nothing gives it back.
  let result
  try {
    result = await writeEntry(db, { host, race, input, name, email, reason, sendEmail, partySize, wave, phone: judgedPhone.phone, overCapacity })
  } catch (err) {
    await releasePress(db, lockKey)
    throw err
  }
  if (!result.ok) await releasePress(db, lockKey)
  return result
}

async function writeEntry(db, { host, race, input, name, email, reason, sendEmail, partySize, wave, phone, overCapacity }) {
  // HOST-MASTER.4 — a host event's contacts live at the organisation's master
  // studio, exempt from automations when new: the public register route's rule.
  const contactLocationId = (await resolveMasterLocationId(db, host)) || race.location_id

  const typedTeamName = (input.team_name || '').trim() || name
  const entry = await createManualEntry(db, {
    race,
    teamName: typedTeamName,
    teamSize: partySize,
    waveId: wave ? wave.id : null,
    members: manualEntryRoster({ name, email, partySize, guests: input.guests }),
    contactLocationId,
    contactInsertFields: { automations_exempt: true },
    captainPhone: phone,
    renameWhenTaken: true,
  })
  if (!entry.ok) {
    if (entry.code === 'already_registered') return refuse(409, 'already_registered', `${name} is already on this event's list with this email. Nobody was added.`)
    return refuse(entry.status, 'not_added', entry.status === 400 ? entry.error : 'They could not be added. Try again.')
  }

  // The same zero-amount payment row a free booking gets, flagged as added by hand.
  let payment
  try {
    const paid = await createRacePayment({
      db,
      race,
      registration: { id: entry.registrationId, contact_id: entry.captainContactId },
      captain: { name, email, phone },
      pricing: { total_cents: 0, member_count: 0, non_member_count: partySize, member_fee_cents: null, non_member_fee_cents: 0 },
      freeEntry: {
        metadata: { manual_entry: { by: 'host', host_id: host.id, reason, over_capacity: overCapacity } },
        startSequences: sendEmail,
      },
    })
    payment = paid.payment
  } catch (err) {
    // No payment row, so no ticket and no flag: take the entry back out, as
    // the public register route does when its payment cannot start.
    logError('host-manual-entry', 'payment row not written; removing the entry', { err, eventId: race.id, registrationId: entry.registrationId })
    const { error: undoErr } = await db.from('race_registrations').delete().eq('id', entry.registrationId)
    if (undoErr) logError('host-manual-entry', 'entry not removed after a failed payment row; remove it by hand', { err: undoErr, registrationId: entry.registrationId })
    return refuse(500, 'not_added', 'They could not be added. Try again.')
  }

  // On the waitlist with this email: they have a place now, so they are never offered one.
  const claim = await claimWaitlistByEmail(db, { raceEventId: race.id, email, registrationId: entry.registrationId })
  if (!claim.claimed && claim.reason !== 'not_on_list') {
    logWarn('host-manual-entry', 'waitlist claim by email not recorded', { reason: claim.reason, registrationId: entry.registrationId })
  }

  let emailed = false
  if (sendEmail) {
    try {
      await triggerSequencesForRaceRegistered(entry.registrationId)
    } catch (err) {
      logWarn('host-manual-entry', 'race_registered trigger failed', { err, registrationId: entry.registrationId })
    }
    try {
      const sent = await sendRaceConfirmations({ db, paymentId: payment.id })
      emailed = Array.isArray(sent?.sent) && sent.sent.includes('email')
      if (!emailed) logWarn('host-manual-entry', 'ticket email not sent', { registrationId: entry.registrationId, skipped: sent?.skipped, failed: sent?.failed })
    } catch (err) {
      logWarn('host-manual-entry', 'ticket email failed', { err, registrationId: entry.registrationId })
    }
  }

  return {
    ok: true,
    data: {
      registration_id: entry.registrationId,
      registered_at: entry.registeredAt,
      name,
      email,
      party_size: partySize,
      emailed,
      over_capacity: overCapacity === true,
      duplicate: false,
    },
  }
}
