// MCPAGENT.3 — the morning sales brief's one loader: a studio's classes today,
// and under each the booked people worth a sales conversation, with the
// reasons and the fact lines. Roster (./roster.js) + snapshots (./snapshots.js)
// + the pure classifier (./classify.js); nothing here decides a reason.
//
// Every class of the day is in the answer, in timetable order, whether or not
// anybody in it is flagged. A person booked into two classes is under both,
// with the same reasons. Current members (of this studio or of a sister studio
// of the organisation) and aggregator visitors are never in `people` (the
// classifier answers null for them); they ARE in `booked`, which counts every
// place held in the class.
//
// `today` must be the studio's date NOW: the snapshots are read as of now, so
// another day's roster would carry today's facts. The one caller
// (list_conversion_targets) passes its own `ctx.today` and takes no date.

import { addDaysISO, dayStrIn, zonedWallClockToInstant } from '@/lib/location-time'
import { logWarn } from '@/lib/log'
import { classifyTarget, classifyChase, compareTargets } from './classify.js'
import { MAX_PEOPLE_PER_CLASS, CHASE_LOOKBACK_DAYS, MAX_CHASE_PEOPLE, OUTCOME_NAMES_MAX } from './constants.js'
import { readTodaysRoster, readRecentRoster, readClassesById } from './roster.js'
import { loadSnapshots, readRecentTrialBuyerIds, READS } from './snapshots.js'
import { memberHighlights, hasLifetimeCount } from './highlights.js'

const SCOPE = 'sales-brief'

/** One optional read of this file: a throw names it and answers `{ ok: false }`. */
async function attempt(name, unknown, studioId, read) {
  try {
    return { ok: true, value: await read() }
  } catch (err) {
    unknown.add(name)
    logWarn(SCOPE, 'a brief read failed; its section is left out', {
      read: name, locationId: studioId, err: String(err?.message || err).slice(0, 200),
    })
    return { ok: false, value: null }
  }
}

/**
 * Each person's most recent class in `recent` (start order), with what the
 * register says: 'came', 'missed' (the class has attendance recorded and they
 * are not marked), or null (nobody in the class is marked: not recorded).
 */
function lastClassByContact(recent, zone) {
  const out = new Map()
  for (const cls of recent) {
    for (const b of cls.bookings) {
      out.set(b.contact_id, {
        date: dayStrIn(new Date(cls.starts_at), zone),
        time_label: cls.time_label,
        name: cls.name,
        outcome: b.attended ? 'came' : cls.recorded ? 'missed' : null,
      })
    }
  }
  return out
}

/**
 * What happened to the people on the last brief. Each person once, however
 * many classes they were flagged in: came to any of them, else missed one
 * whose attendance was recorded, else not recorded (a booking cancelled since
 * counts there too: nobody was absent from a class they left).
 */
function outcomesOf({ previous, classes, byContact, notesKnown, held }) {
  const classById = new Map(classes.map((cls) => [cls.id, cls]))
  const people = new Map()
  for (const pair of previous.people) {
    if (!people.has(pair.contact_id)) people.set(pair.contact_id, { came: false, missed: false })
    const cls = classById.get(pair.class_id)
    const booking = cls?.bookings.find((b) => b.contact_id === pair.contact_id)
    if (!booking) continue
    const seen = people.get(pair.contact_id)
    if (booking.attended) seen.came = true
    else if (cls.recorded) seen.missed = true
  }

  const nameOf = (contactId) => byContact.get(contactId)?.name ?? null
  const byName = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'en', { sensitivity: 'base' })
  const missed = []
  const unnoted = []
  let came = 0
  let unrecorded = 0
  let joined = 0
  let noted = 0
  for (const [contactId, seen] of people) {
    // Somebody with no place in the class named (cancelled since, or never in it): counted, never read or named.
    if (!held.has(contactId)) { unrecorded += 1; continue }
    const snapshot = byContact.get(contactId)
    if (seen.came) came += 1
    else if (seen.missed) missed.push(nameOf(contactId))
    else unrecorded += 1
    if (snapshot?.is_member === true) joined += 1
    // A note written on or after the day of that brief. The snapshot's note date is the studio's local day.
    const hasNote = typeof snapshot?.last_note?.at === 'string' && snapshot.last_note.at >= previous.date
    if (hasNote) noted += 1
    // A member since needs no chasing note.
    else if (snapshot && snapshot.is_member !== true) unnoted.push(nameOf(contactId))
  }
  const names = (list) => list.filter(Boolean).sort(byName).slice(0, OUTCOME_NAMES_MAX)
  return {
    date: previous.date,
    flagged: people.size,
    came,
    missed: missed.length,
    unrecorded,
    joined,
    noted: notesKnown ? noted : null,
    missed_names: names(missed),
    no_note_names: notesKnown ? names(unnoted) : null,
  }
}

/**
 * @param {object} db a service-role client
 * @param {{ studio: { id: string, name: string, organization_id?: string | null }, today: string, zone: string, nowMs?: number,
 *   previous?: { date: string, people: Array<{ class_id: string, contact_id: string }> } | null }} args
 *   `today` is today on the studio's calendar, 'YYYY-MM-DD'. `previous` (SALESBRIEF.2) is the people on the
 *   last brief, each with the class they were flagged in, and that brief's date.
 * @returns {Promise<{ date: string, studio: { id: string, name: string },
 *   classes: Array<{ id: string, name: string | null, starts_at: string, time_label: string, booked: number,
 *     people: Array<{ contact_id: string, name: string | null, reasons: Array<{ key: string, label: string }>, alerts: string[], facts: string[] }>,
 *     more: number }>,
 *   chase: null | { people: Array<{ contact_id: string, name: string | null, reasons: Array<{ key: string, label: string }>, alerts: string[], facts: string[] }>, more: number },
 *   previous: null | { date: string, flagged: number, came: number, missed: number, unrecorded: number, joined: number,
 *     noted: number | null, missed_names: string[], no_note_names: string[] | null },
 *   highlights: null | { people: Array<{ contact_id: string, name: string | null, milestone: number, class_id: string,
 *     class_name: string | null, time_label: string }>, more: number },
 *   unknown_reads: string[] }>}
 *   `people` is at most MAX_PEOPLE_PER_CLASS, best reason first; `more` counts the flagged people left off.
 *   `chase` is the people NOT booked in today who are worth a message (./classify.js classifyChase); null when
 *   it could not be worked out (the recent bookings or the later bookings were not read).
 *   `previous` is null when none was asked for or its classes could not be read.
 *   `highlights` (SALESBRIEF.4) is the current MEMBERS whose class today is a milestone number of classes
 *   attended at this studio (./highlights.js); null where the studio's platform keeps no lifetime count
 *   (Glofox) or the count could not be read. Members are still never in `classes[].people` or `chase`.
 *   `unknown_reads` names each read that failed: the facts it supplies are unknown for everyone on this answer.
 * @throws when the classes, the bookings, the studio's platform, its current members or the contact rows cannot be read
 * @throws {NoMembershipPlatformError} (./snapshots.js) when the studio is on neither Glofox nor un1t.online
 */
export async function loadConversionTargets(db, { studio, today, zone, nowMs = Date.now(), previous = null }) {
  if (!studio?.id) throw new TypeError('loadConversionTargets: a studio is required')
  const roster = await readTodaysRoster(db, { studio, today, zone })
  const todayIds = [...new Set(roster.flatMap((c) => c.bookings.map((b) => b.contact_id)))]

  // SALESBRIEF.2 — the optional reads of this file. None of them can fail the brief.
  const own = new Set()
  const run = (name, read) => attempt(name, own, studio.id, read)
  const sinceMs = zonedWallClockToInstant(addDaysISO(today, -CHASE_LOOKBACK_DAYS), '00:00', zone)
  const asked = previous && Array.isArray(previous.people) && previous.people.length > 0 ? previous : null
  const [recent, buyers, lastClasses] = await Promise.all([
    run(READS.RECENT_BOOKINGS, () => readRecentRoster(db, { studio, today, zone, days: CHASE_LOOKBACK_DAYS })),
    run(READS.RECENT_TRIAL_PURCHASES, () => readRecentTrialBuyerIds(db, studio.id, sinceMs)),
    asked
      ? run(READS.PREVIOUS_ATTENDANCE, () => readClassesById(db, {
        studio, classIds: asked.people.map((p) => p.class_id), zone, nowMs,
      }))
      : { ok: true, value: null },
  ])

  const booked = new Set(todayIds)
  const candidates = [...new Set([
    ...(recent.ok ? recent.value.flatMap((c) => c.bookings.map((b) => b.contact_id)) : []),
    ...(buyers.ok ? buyers.value : []),
  ])].filter((contactId) => !booked.has(contactId))
  // The earlier brief's people are the CALLER's word. Facts are read only about
  // those who really hold a place in the class named, at this studio (the
  // classes were read by studio): an id from anywhere else is counted as "not
  // recorded" and nothing about it is read or named.
  const heldPlace = new Set()
  if (asked && lastClasses.ok) {
    const classById = new Map(lastClasses.value.map((cls) => [cls.id, cls]))
    for (const pair of asked.people) {
      if (classById.get(pair.class_id)?.bookings.some((b) => b.contact_id === pair.contact_id)) heldPlace.add(pair.contact_id)
    }
  }
  const previousIds = [...heldPlace]

  const { byContact, unknownReads, aggregatorBookings, platform } = await loadSnapshots(db, {
    studio,
    contactIds: [...todayIds, ...previousIds],
    optionalIds: candidates,
    today,
    // The recent classes too: at a un1t.online studio a booking's own source says "aggregator".
    roster: recent.ok ? [...roster, ...recent.value] : roster,
    zone,
    nowMs,
  })

  const classes = roster.map((cls) => {
    const flagged = []
    for (const booking of cls.bookings) {
      const snapshot = byContact.get(booking.contact_id)
      if (!snapshot) continue
      // At a un1t.online studio the aggregator is a fact about the BOOKING.
      const forBooking = snapshot.platform === 'un1t_online'
        ? { ...snapshot, is_aggregator: aggregatorBookings.has(`${cls.id}:${booking.contact_id}`) }
        : snapshot
      const classified = classifyTarget(forBooking, { today })
      if (!classified) continue
      flagged.push({ contact_id: snapshot.contact_id, name: snapshot.name, ...classified })
    }
    flagged.sort(compareTargets)
    return {
      id: cls.id,
      name: cls.name,
      starts_at: cls.starts_at,
      time_label: cls.time_label,
      booked: cls.booked,
      people: flagged.slice(0, MAX_PEOPLE_PER_CLASS).map(shown),
      more: Math.max(0, flagged.length - MAX_PEOPLE_PER_CLASS),
    }
  })

  // Chase today. Needs the recent classes (who was here, and whether they came)
  // and the later bookings (a known "nothing booked"): without either, no list.
  let chase = null
  if (recent.ok && !unknownReads.includes(READS.LATER_BOOKINGS)) {
    const lastClass = lastClassByContact(recent.value, zone)
    // At a un1t.online studio the aggregator is a fact about a booking. Here it
    // is about the person: any class of theirs in the window that came through
    // an aggregator means they are that platform's customer, not one to chase.
    const viaAggregator = new Set()
    for (const cls of recent.value) {
      for (const b of cls.bookings) if (aggregatorBookings.has(`${cls.id}:${b.contact_id}`)) viaAggregator.add(b.contact_id)
    }
    const found = []
    for (const contactId of candidates) {
      const snapshot = byContact.get(contactId)
      if (!snapshot) continue
      const judged = snapshot.platform === 'un1t_online' ? { ...snapshot, is_aggregator: viaAggregator.has(contactId) } : snapshot
      const classified = classifyChase(judged, { today, last: lastClass.get(contactId) ?? null })
      if (classified) found.push({ contact_id: snapshot.contact_id, name: snapshot.name, ...classified })
    }
    found.sort(compareTargets)
    chase = { people: found.slice(0, MAX_CHASE_PEOPLE).map(shown), more: Math.max(0, found.length - MAX_CHASE_PEOPLE) }
  }

  const outcomes = asked && lastClasses.ok
    ? outcomesOf({ previous: asked, classes: lastClasses.value, byContact, notesKnown: !unknownReads.includes(READS.LAST_NOTE), held: heldPlace })
    : null

  // SALESBRIEF.4 — member highlights. Only where the platform gives a lifetime
  // count, and only when that count was read: otherwise null (not known),
  // never an empty list (nobody today).
  const highlights = hasLifetimeCount(platform) && !unknownReads.includes(READS.UN1T_SIGNALS)
    ? memberHighlights({ roster, byContact, aggregatorBookings })
    : null

  return {
    date: today,
    studio: { id: studio.id, name: studio.name },
    classes,
    chase,
    previous: outcomes,
    highlights,
    unknown_reads: [...new Set([...unknownReads, ...own])].sort(),
  }
}

const shown = ({ contact_id, name, reasons, alerts, facts }) => ({ contact_id, name, reasons, alerts, facts })
