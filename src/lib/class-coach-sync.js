// src/lib/class-coach-sync.js
//
// CLASSCOACH.2 — one studio's class coaches in un1t.online, set from the
// published roster. Run by /api/cron/class-coach-sync every 15 minutes, and
// only while the studio's switch is on (classCoachesEnabled, default off).
//
// Every class is read live just before it is written, and
// class-coach-sync-rules.js decides from that read whether it is the CRM's to
// touch: a coach a person set is never changed.
//
// The un1t.online request budget is shared with members' bookings, so a run
// looks at MAX_CLASSES_PER_RUN classes, soonest first, and stops the moment the
// budget is spent. The rest wait for the next run.

import { addDaysISO, getLocationZone } from './location-time'
import { dateKeyIn } from '@shared/zoned-time'
import { loadClassCoachRows } from './class-coach-preview-data'
import { listUn1tCoaches, matchCoachesByName } from './class-coach-links'
import { desiredCoachIds, needsLook, decideClassCoach } from './class-coach-sync-rules'
import { readUn1tWriteSettings } from './un1t-online-settings'
import { createUn1tWriter, Un1tWriteRefused, UN1T_WRITE_CODES as C } from './un1t-online-write'
import { readClassCoaches, setClassCoaches } from './un1t-online-write-ops'
import { logWarn } from './log'

const LOG_MODULE = 'class-coach-sync'
const ORIGIN = 'roster_sync'
// Up to three requests each: the read, the change, and a second read when the
// change's answer does not say who is on the class.
export const MAX_CLASSES_PER_RUN = 6
const DAYS_AHEAD = 28

/**
 * @param {object} db service-role client
 * @param {string} locationId
 * @param {{ writerFactory?: Function, loadRows?: Function, now?: () => Date, deadlineMs?: number }} [deps]
 * @returns {Promise<{ ok: boolean, off?: boolean, reason?: string, matched: number, set: number, manual: number,
 *   failed: number, deferred: number }>}  counts only. ok false: the studio's run failed.
 * Rejects only when the studio's settings, zone or ledger could not be read;
 * nothing is in doubt then.
 */
export async function syncClassCoaches(db, locationId, deps = {}) {
  const { writerFactory = createUn1tWriter, loadRows = loadClassCoachRows, now = () => new Date(), deadlineMs = Infinity } = deps
  const out = { ok: true, matched: 0, set: 0, manual: 0, failed: 0, deferred: 0 }

  const { settings } = await readUn1tWriteSettings(db, locationId)
  if (!settings.classCoachesEnabled) return { ...out, off: true }

  const nowMs = now().getTime()
  const today = dateKeyIn(nowMs, await getLocationZone(db, locationId))
  const { rows, error } = await loadRows(db, { locationId, startDate: today, endDate: addDaysISO(today, DAYS_AHEAD) })
  if (error) return { ...out, ok: false, reason: 'read_failed' }
  const upcoming = rows.filter((r) => r.event_id && Date.parse(r.starts_at) > nowMs)
  if (upcoming.length === 0) return out

  const [linkRead, stateRead] = await Promise.all([
    db.from('un1t_coach_links').select('profile_id, un1t_user_id').eq('location_id', locationId),
    db.from('un1t_class_coaches')
      .select('un1t_event_id, coach_ids, pending_ids, manual, last_code, checked_at')
      .eq('location_id', locationId)
      .in('un1t_event_id', upcoming.map((r) => r.event_id)),
  ])
  if (linkRead.error || stateRead.error) return { ...out, ok: false, reason: 'read_failed' }
  const links = new Map(linkRead.data.map((l) => [l.profile_id, l.un1t_user_id]))

  let writer = null
  const getWriter = async () => (writer ??= await writerFactory(db, locationId))

  // A rostered coach nobody has matched yet (no row; a null one is a person's
  // "Not a coach there") is matched to the un1t.online coach of the same name.
  // Never in the way of the rest: a failure leaves them off, as before.
  const unmatched = [...new Map(upcoming
    .filter((r) => r.status === 'filled')
    .flatMap((r) => r.coaches)
    .filter((c) => !links.has(c.profile_id))
    .map((c) => [c.profile_id, c])).values()]
  if (unmatched.length > 0) {
    try {
      const coaches = await listUn1tCoaches(await getWriter())
      for (const m of matchCoachesByName(unmatched, coaches, new Set(links.values()))) {
        // Never over a choice made since the links were read.
        const { data, error: linkError } = await db.from('un1t_coach_links')
          .upsert({ location_id: locationId, ...m, updated_by: null }, { onConflict: 'location_id,profile_id', ignoreDuplicates: true })
          .select('profile_id')
        if (linkError) logWarn(LOG_MODULE, 'name match not saved', { locationId, code: linkError.code ?? null })
        if (linkError || !data?.length) continue
        links.set(m.profile_id, m.un1t_user_id)
        out.matched++
      }
    } catch (err) {
      logWarn(LOG_MODULE, 'coaches could not be matched by name', { locationId, code: err?.code ?? err?.name ?? null })
    }
  }

  const states = new Map(stateRead.data.map((s) => [s.un1t_event_id, s]))

  const due = upcoming
    .map((r) => ({ row: r, state: states.get(r.event_id) ?? null, desired: desiredCoachIds(r, links) }))
    .filter((d) => needsLook(d.state, d.desired, nowMs))
    .sort((a, b) => Date.parse(a.row.starts_at) - Date.parse(b.row.starts_at))
  if (due.length === 0) return out

  const save = async (eventId, patch) => {
    const { error: saveError } = await db.from('un1t_class_coaches').upsert(
      { location_id: locationId, un1t_event_id: eventId, checked_at: now().toISOString(), ...patch },
      { onConflict: 'location_id,un1t_event_id' },
    )
    if (saveError) logWarn(LOG_MODULE, 'class coach state not saved', { locationId, code: saveError.code ?? null })
    return !saveError
  }

  await getWriter()
  // A spent budget or a slow permission check is not a fault: try next run.
  const stopFor = (code, retryable) => (retryable ? out : { ...out, ok: false, reason: code })
  try {
    await writer.ensureOp('set_coaches')
  } catch (err) {
    if (!(err instanceof Un1tWriteRefused)) throw err
    return stopFor(err.code, err.result?.retryable)
  }

  for (const [i, { row, state, desired }] of due.entries()) {
    if (i >= MAX_CLASSES_PER_RUN || Date.now() >= deadlineMs) {
      out.deferred = due.length - i
      break
    }
    let live
    let why = 'unreadable'
    try {
      live = await readClassCoaches(writer, row.event_id)
    } catch (err) {
      if (err instanceof Un1tWriteRefused) return stopFor(err.code, err.result?.retryable)
      // The reason, never the message: it is all that says what to fix.
      why = String(err?.code ?? (err?.status ? `http_${err.status}` : err?.name ?? why))
      logWarn(LOG_MODULE, 'class could not be read', { locationId, eventId: row.event_id, code: why, status: err?.status ?? null })
    }
    if (!live) {
      out.failed++
      await save(row.event_id, { last_code: why })
      continue
    }
    // Moved or cancelled since the CRM last read the timetable: the roster was
    // matched to a class that is no longer this one.
    if (live.status !== 'scheduled' || Date.parse(live.startsAt) !== Date.parse(row.starts_at)) {
      await save(row.event_id, { last_code: 'class_changed' })
      continue
    }

    const action = decideClassCoach({ live: live.coachIds, state, desired })
    if (action === 'manual') {
      out.manual++
      await save(row.event_id, { manual: true, pending_ids: null, last_code: null })
      continue
    }
    if (action === 'match') {
      await save(row.event_id, { coach_ids: desired, pending_ids: null, manual: false, last_code: null })
      continue
    }

    // Noted before the send, so a crash after it never makes this look like a
    // person's choice. The coaches just read are the CRM's own (or nobody), so
    // they are noted too: an earlier unclear write may be all that says so.
    // No note, no send.
    if (!(await save(row.event_id, { coach_ids: live.coachIds, pending_ids: desired, manual: false }))) {
      out.failed++
      continue
    }
    const r = await setClassCoaches(db, { locationId, eventId: row.event_id, coachIds: desired, origin: ORIGIN }, { writerFactory: async () => writer })
    if (r.verdict === 'done') {
      out.set++
      await save(row.event_id, { coach_ids: desired, pending_ids: null, last_code: null })
      continue
    }
    if (r.verdict === 'refused' && (r.retryable || r.code === C.AUTH)) return stopFor(r.code, r.retryable)
    out.failed++
    // Unknown keeps the note: the next read settles whether it landed.
    await save(row.event_id, r.verdict === 'refused'
      ? { pending_ids: null, last_code: r.code ?? 'refused' }
      : { last_code: 'unknown' })
  }
  return out
}
