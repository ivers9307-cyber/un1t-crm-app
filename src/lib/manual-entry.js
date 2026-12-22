// HOSTTOOLS.1 — an entry added by hand, with no payment flow: the one core the
// staff "Add team" route (/api/events/[id]/teams POST) and the host "Add
// attendee" route (/api/host/events/[id]/attendees POST) both call.
//
// It was the body of the staff route, moved here unchanged: the size and
// roster checks, the wave check, the captain's contact, the team row
// (resolveEventTeam: a name never takes over another captain's team), the
// roster, and a registration that is CONFIRMED at once. It writes no payment
// row, sets no marketing consent and no attribution, takes no promo code and
// starts nothing (no sequence, no email): what follows the entry is the
// caller's, so the staff route keeps doing exactly what it did.
//
// The caller has already decided who may add to this event (staff: `races`
// and a manager role at the event's studio; host: the event is their own) and
// has put the capacity step in front of this (manualCapacityGate,
// manual-entry-capacity.js): nothing here counts places. `race` is the row
// the caller authorised on, with its `waves`.
//
// Three things a caller may vary, all defaulting to the staff route's
// behaviour:
//   waveId null            only at an event with NO start times (the staff
//                          route always sends one)
//   contactLocationId,     where a NEW contact is made (a host event's
//   contactInsertFields    contacts live at the organisation's master studio,
//                          as the public register route places them)
//   captainPhone           stamped on a NEW captain contact only; an existing
//                          contact is never changed
//   renameWhenTaken        (host door only) a name that cannot be used as typed
//                          never ends the add: the entry gets the next free
//                          suffixed name ("Name 2", resolveEventTeam's own
//                          rule) when the captain's team of that name already
//                          has an entry here that is cancelled, or one that
//                          stands for a different lead person. Only a repeat
//                          of a STANDING entry (same captain contact and same
//                          lead name) is refused. Off, the staff route's
//                          refusal is unchanged.

import { findOrCreateRaceContact } from '@/lib/race-contact-linking'
import { resolveEventTeam } from '@/lib/event-team'
import { LIVE_REGISTRATION_STATUSES } from '@/lib/audience-filter'
import { logError } from '@/lib/log'

/** A name as two presses of one form would both spell it: case, accents and spacing folded. */
export const foldEntryName = (name) => String(name || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Does this captain contact already hold a STANDING entry at this event whose
 * lead person carries this name? The host door's "genuine repeat" test.
 * @returns {Promise<{ ok: true, standing: boolean } | { ok: false }>}
 */
async function standingEntryFor(db, { raceId, captainContactId, leadName }) {
  const { data: regs, error } = await db
    .from('race_registrations')
    .select('id, team_id')
    .eq('race_event_id', raceId)
    .eq('contact_id', captainContactId)
    .in('status', LIVE_REGISTRATION_STATUSES)
    .order('id', { ascending: true })
    .limit(200)
  if (error) return { ok: false }
  const teamIds = [...new Set((regs || []).map((r) => r.team_id).filter(Boolean))]
  if (teamIds.length === 0) return { ok: true, standing: false }
  const { data: leads, error: leadErr } = await db
    .from('team_members')
    .select('team_id, name')
    .in('team_id', teamIds)
    .eq('role', 'captain')
    .order('id', { ascending: true })
    .limit(500)
  if (leadErr) return { ok: false }
  const wanted = foldEntryName(leadName)
  return { ok: true, standing: (leads || []).some((m) => foldEntryName(m.name) === wanted) }
}

const refuse = (status, error, code) => ({ ok: false, status, error, ...(code ? { code } : {}) })

/**
 * @param {object} db  service-role client
 * @param {{
 *   race: { id: string, location_id: string, allowed_team_sizes?: number[]|null, waves?: Array<{ id: string }> },
 *   teamName: string, teamSize: number, waveId: string|null,
 *   members: Array<{ name: string, email?: string|null, role?: 'captain'|'member' }>,
 *   contactLocationId?: string, contactInsertFields?: object, captainPhone?: string|null,
 *   renameWhenTaken?: boolean,
 * }} args
 * @returns {Promise<
 *   | { ok: true, registrationId: string, registeredAt: string, teamId: string, teamName: string,
 *       captainContactId: string|null, captain: { name: string, email: string|null } }
 *   | { ok: false, status: number, error: string, code?: string }
 * >}
 */
export async function createManualEntry(db, {
  race, teamName: typedName, teamSize, waveId, members,
  contactLocationId = race.location_id, contactInsertFields = null, captainPhone = null,
  renameWhenTaken = false,
}) {
  // Validate team size against allowed sizes.
  if (Array.isArray(race.allowed_team_sizes) && !race.allowed_team_sizes.includes(teamSize)) {
    return refuse(400, `Team size must be one of ${race.allowed_team_sizes.join(', ')}.`)
  }
  if (members.length !== teamSize) {
    return refuse(400, `Member count (${members.length}) doesn't match team size (${teamSize}).`)
  }
  // Validate wave belongs to this race.
  const waveIds = (race.waves || []).map((w) => w.id)
  const noWaveNeeded = waveId === null && waveIds.length === 0
  if (!noWaveNeeded && !waveIds.includes(waveId)) {
    return refuse(400, 'Selected wave does not belong to this race.')
  }

  const contactArgs = (email, name, extra = {}) => ({
    db, locationId: contactLocationId, email, name, ...extra,
    ...(contactInsertFields ? { insertFields: contactInsertFields } : {}),
  })

  // Find-or-create the team. Captain is the first member with role=captain
  // (or the first member if none specified). Captain's contact is
  // resolved via findOrCreateRaceContact (CLASSIFY.2: no stage set on
  // insert; deal trigger populates pipeline_stage_slug later).
  let teamName = typedName.trim()
  const captainIdx = members.findIndex((m) => m.role === 'captain')
  const captain = members[captainIdx >= 0 ? captainIdx : 0]
  let captainContactId = null
  if (captain.email) {
    captainContactId = await findOrCreateRaceContact(contactArgs(captain.email, captain.name, captainPhone ? { phone: captainPhone } : {}))
  }

  // EVENTTEAM.1 — the team row comes from resolveEventTeam: a name only
  // reuses a row that is already this captain's team with no entry at another
  // event; anything else gets a fresh row under the next free suffixed name.
  const alreadyRegistered = () => refuse(409, `Team "${teamName}" is already registered for this race.`, 'already_registered')
  if (renameWhenTaken && captainContactId) {
    const repeat = await standingEntryFor(db, { raceId: race.id, captainContactId, leadName: captain.name })
    if (!repeat.ok) return refuse(503, 'Could not check the existing entry. Please try again.')
    if (repeat.standing) return alreadyRegistered()
  }
  const teamArgs = { locationId: race.location_id, raceEventId: race.id, name: typedName, size: teamSize, captainContactId }
  const unresolved = (r) => (r.reason === 'read_failed'
    ? refuse(503, 'Could not check the team name. Please try again.')
    : refuse(500, 'Could not create team.'))
  let resolved = await resolveEventTeam(db, teamArgs)
  if (!resolved.ok) return unresolved(resolved)
  if (resolved.reused && renameWhenTaken) {
    // The captain's own team of this name. With an entry here already (a
    // cancelled one, or a standing one for a different lead person: a genuine
    // repeat was refused above) the row is left exactly as it is and the new
    // entry gets a row of its own under the next free name.
    const { data: here, error: hereErr } = await db
      .from('race_registrations')
      .select('id')
      .eq('race_event_id', race.id)
      .eq('team_id', resolved.teamId)
      .limit(1)
    if (hereErr) return refuse(503, 'Could not check the existing entry. Please try again.')
    if (here && here.length > 0) {
      resolved = await resolveEventTeam(db, { ...teamArgs, neverReuse: true })
      if (!resolved.ok) return unresolved(resolved)
    }
  }
  const teamId = resolved.teamId
  teamName = resolved.teamName
  if (resolved.reused) {
    // The captain's own team: refuse before touching its roster if it is
    // already entered here, then take the new size.
    const { data: here, error: hereErr } = await db
      .from('race_registrations')
      .select('id')
      .eq('race_event_id', race.id)
      .eq('team_id', teamId)
      .limit(1)
    if (hereErr) return refuse(503, 'Could not check the existing entry. Please try again.')
    if (here && here.length > 0) return alreadyRegistered()
    const { error: sizeErr } = await db.from('teams').update({ size: teamSize }).eq('id', teamId)
    if (sizeErr) return refuse(500, 'Could not update the team.')
  }

  // Reset members. Operator-added teams skip member-validation —
  // is_member stays false, member_validation_status='not_applicable'.
  // EVERY member with an email gets find-or-create contact linkage
  // (mig 086) so race results map back to contact profiles.
  // A roster write that fails ends the add HERE, before the registration is
  // written: a confirmed entry with nobody on it is never left behind.
  const { error: clearErr } = await db.from('team_members').delete().eq('team_id', teamId)
  if (clearErr) {
    logError('manual-entry', 'roster not cleared; no entry was made', { err: clearErr, eventId: race.id, teamId })
    return refuse(500, 'Could not save the team members. Please try again.')
  }
  const captainPos = captainIdx >= 0 ? captainIdx : 0
  const memberRows = []
  for (let i = 0; i < members.length; i++) {
    const m = members[i]
    const normalisedEmail = m.email ? m.email.toLowerCase().trim() : null
    let contactId = i === captainPos ? captainContactId : null
    if (!contactId && normalisedEmail) {
      contactId = await findOrCreateRaceContact(contactArgs(normalisedEmail, m.name))
    }
    memberRows.push({
      team_id: teamId,
      contact_id: contactId,
      name: m.name,
      email: normalisedEmail,
      role: i === captainPos ? 'captain' : 'member',
      is_member: false,
      member_validation_status: 'not_applicable',
    })
  }
  const { error: rosterErr } = await db.from('team_members').insert(memberRows)
  if (rosterErr) {
    logError('manual-entry', 'roster not written; no entry was made', { err: rosterErr, eventId: race.id, teamId })
    return refuse(500, 'Could not save the team members. Please try again.')
  }

  // Insert the registration. Manual ops-added teams are status=confirmed
  // immediately — no payment flow.
  const { data: registration, error: regErr } = await db
    .from('race_registrations')
    .insert({
      race_event_id: race.id,
      team_id: teamId,
      contact_id: captainContactId,
      wave_id: waveId,
      status: 'confirmed',
      team_composition: 'all_non_members',
    })
    .select('id, registered_at')
    .single()

  if (regErr) {
    if (regErr.code === '23505' || /duplicate|unique/i.test(regErr.message || '')) return alreadyRegistered()
    return refuse(500, regErr.message)
  }

  return {
    ok: true,
    registrationId: registration.id,
    registeredAt: registration.registered_at,
    teamId,
    teamName,
    captainContactId,
    captain: { name: captain.name, email: captain.email ? captain.email.toLowerCase().trim() : null },
  }
}
