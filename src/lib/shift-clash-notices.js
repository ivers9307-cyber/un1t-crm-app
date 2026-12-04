// src/lib/shift-clash-notices.js
//
// CROSSGAP.1 — telling a studio's managers that one of their coaches was
// double-booked from the OTHER studio.
//
// WHAT: a manager who confirms a clash ("assign anyway") has seen it; the
// managers of the studio holding the coach's other shift have not. Every write
// path that saves a confirmed clash (src/lib/shift-overlaps.js lists them)
// calls recordAndSendClashNotices: one shift_clash_notices row (mig 904) per
// clash with a shift at ANOTHER studio, owed to that studio.
//
// WHO: the roster builders there (RUNWAY_NOTIFY_ROLES: owner, manager, head
// coach, and masters linked to the studio; readRoleRecipientIds), active only,
// never the coach and never the person who made the change.
//
// WHEN: staff quiet hours (src/lib/staff-push-hours.js) gate the NOTICE, never
// the save. The save's own attempt runs in after(); in band it sends,
// otherwise the row stays owed and the checklist-sweep cron (every 15 min)
// sends it on the first tick at or after 07:00 at that studio. Before it sends
// it re-reads both shifts: a clash fixed in the meantime is settled 'resolved'
// and nobody is pushed. Older than 24h: 'stale'.
//
// ONCE: the save's attempt sends under 'shift_clash:<id>'; the sweep leaves a
// row alone for NOTICE_LEASE_MS (that attempt may still be running), then
// sends under a key fresh for each tick slot, so a claim left behind by a dead
// attempt cannot swallow the notice. The price is a possible duplicate, never
// a loss; MAX_SWEEP_ATTEMPTS caps it ('gave_up').
//
// Category 'schedule' (the roster-runway alert's precedent: the people who
// build a studio's roster get its roster alerts there), with its own email
// subject for a manager without the app. Names and times only: no pay.

import { after } from 'next/server'
import { notifyUsersOnce } from './push-dedup'
import { readRoleRecipientIds } from './push'
import { inStaffPushHours, resolveStaffTimeZone } from './staff-push-hours'
import { RUNWAY_NOTIFY_ROLES } from './roster-runway-notify'
import { formatShiftDate } from './roster-change-notify'
import { formatTimeRange12h } from './schedule-overlap'
import { shiftPairClash, travelGapLabel } from '@shared/studio-travel'
import { logWarn, logError } from './log'

export const CLASH_NOTICE_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const CLASH_NOTICE_LEASE_MS = 10 * 60 * 1000
export const CLASH_NOTICE_SLOT_MS = 15 * 60 * 1000
export const MAX_SWEEP_ATTEMPTS = 4
export const CLASH_SWEEP_BATCH = 200
export const CLASH_NOTICE_EMAIL_SUBJECT = 'A coach is double-booked at your studio'

const ASSIGNMENT_READ = 'id, profile_id, status, start_time_override, end_time_override, shift_blocks!inner(id, location_id, block_date, start_time, end_time, shift_templates(name, kind), locations(name)), profiles:profile_id(full_name)'

const eventKey = (id) => `shift_clash:${id}`
const retryKey = (id, nowMs) => `shift_clash:${id}:r${Math.floor(nowMs / CLASH_NOTICE_SLOT_MS)}`

/** An assignment row as the window the clash rule and the sentence read. */
function windowOf(a) {
  const b = a?.shift_blocks
  if (!a || a.status === 'cancelled' || !b) return null
  return {
    location_id: b.location_id,
    location_name: b.locations?.name || 'the other studio',
    date: b.block_date,
    name: b.shift_templates?.name || 'a shift',
    kind: b.shift_templates?.kind ?? null,
    start: a.start_time_override || b.start_time,
    end: a.end_time_override || b.end_time,
  }
}

/**
 * The push, from the managers' side: the shift just written at the other
 * studio, and theirs it clashes with. Pure.
 */
export function clashNoticeText({ coachName, written, other, type, gapMinutes }) {
  const who = coachName || 'A coach'
  const put = `${who} was put on ${written.name} ${formatTimeRange12h(written.start, written.end)} at ${written.location_name}, ${formatShiftDate(written.date)}`
  const theirs = `${other.name} ${formatTimeRange12h(other.start, other.end)} at ${other.location_name}`
  if (type === 'travel') {
    return {
      title: `Tight turnaround: ${who}`,
      body: `${put}, ${travelGapLabel(gapMinutes)} from ${theirs}. That is not enough time to get between studios.`,
    }
  }
  return { title: `Double booking: ${who}`, body: `${put}. It overlaps ${theirs}.` }
}

/**
 * Queue one notice per confirmed clash with ANOTHER studio's shift. `clashes`
 * are findShiftClashes entries carrying `assignmentId` (the coach's row just
 * written or moved); a peer written in the same request needs its own new
 * assignment id in `other.assignment_id`. Never throws; returns the new ids.
 */
export async function recordClashNotices(db, { clashes = [], fromLocationId, blockDate, actorId = null } = {}) {
  const seen = new Set()
  const rows = []
  for (const c of clashes || []) {
    const otherId = c?.other?.assignment_id
    const otherStudio = c?.other?.location_id
    if (!c?.assignmentId || !otherId || !otherStudio || otherStudio === fromLocationId || !c.profileId) continue
    const pair = `${c.assignmentId}|${otherId}`
    if (seen.has(pair)) continue
    seen.add(pair)
    rows.push({
      location_id: otherStudio,
      from_location_id: fromLocationId,
      coach_id: c.profileId,
      actor_id: actorId,
      assignment_id: c.assignmentId,
      other_assignment_id: otherId,
      block_date: c.blockDate || blockDate,
      clash: c.type === 'travel' ? 'travel' : 'overlap',
      message: c.text || 'Clash confirmed.',
    })
  }
  if (rows.length === 0) return []
  try {
    const { data, error } = await db
      .from('shift_clash_notices')
      .upsert(rows, { onConflict: 'assignment_id,other_assignment_id', ignoreDuplicates: true })
      .select('id')
    if (error) {
      logError('shift-clash-notices', 'could not queue the other studio\'s notice', { count: rows.length, err: error.message })
      return []
    }
    return (data || []).map((r) => r.id).filter(Boolean)
  } catch (e) {
    logError('shift-clash-notices', 'queueing the notice threw', { err: e?.message })
    return []
  }
}

/**
 * The write path's call: queue, then try to send once the response is out.
 * Outside a request (a script, a test) there is no after(): the sweep sends.
 */
export async function recordAndSendClashNotices(db, args) {
  const ids = await recordClashNotices(db, args)
  if (ids.length === 0) return ids
  try {
    after(() => deliverClashNotices(db, ids))
  } catch {
    // No request scope: the checklist-sweep arm delivers it.
  }
  return ids
}

async function settle(db, id, outcome, nowMs) {
  const { error } = await db
    .from('shift_clash_notices')
    .update({ notified_at: new Date(nowMs).toISOString(), outcome })
    .eq('id', id)
    .is('notified_at', null)
  if (error) logWarn('shift-clash-notices', 'could not stamp a notice; a later tick may send it again', { id, outcome, err: error.message })
  return { status: outcome }
}

/**
 * One owed notice. Never throws.
 * status: sent | nobody | resolved | stale | gave_up | deferred | error
 */
export async function deliverClashNotice(db, row, { nowMs = Date.now(), key = null } = {}) {
  try {
    const createdMs = Date.parse(row.created_at)
    if (Number.isFinite(createdMs) && nowMs - createdMs > CLASH_NOTICE_MAX_AGE_MS) return settle(db, row.id, 'stale', nowMs)

    const tz = resolveStaffTimeZone(row.locations?.timezone ?? null).timeZone
    if (!inStaffPushHours(nowMs, tz)) return { status: 'deferred' }

    const { data: pair, error: pairErr } = await db
      .from('shift_assignments')
      .select(ASSIGNMENT_READ)
      .in('id', [row.assignment_id, row.other_assignment_id])
    if (pairErr) {
      logWarn('shift-clash-notices', 'could not re-read the two shifts; left owed', { id: row.id, err: pairErr.message })
      return { status: 'error' }
    }
    const written = windowOf((pair || []).find((a) => a.id === row.assignment_id))
    const theirs = windowOf((pair || []).find((a) => a.id === row.other_assignment_id))
    // Fixed since: a shift removed, moved to another day, or apart.
    const hit = written && theirs && written.date === theirs.date ? shiftPairClash(written, theirs) : null
    if (!hit) return settle(db, row.id, 'resolved', nowMs)

    const { ids, error: recErr } = await readRoleRecipientIds(db, row.location_id, RUNWAY_NOTIFY_ROLES)
    if (recErr) {
      logError('shift-clash-notices', 'could not read the managers; left owed', { id: row.id, err: recErr.message })
      return { status: 'error' }
    }
    const exclude = new Set([row.coach_id, row.actor_id].filter(Boolean))
    const recipients = [...new Set(ids)].filter((id) => !exclude.has(id))
    if (recipients.length === 0) return settle(db, row.id, 'nobody', nowMs)

    if (key && key !== eventKey(row.id)) {
      // A sweep retry: count it, and give up past the cap.
      if ((row.attempts || 0) >= MAX_SWEEP_ATTEMPTS) {
        logWarn('shift-clash-notices', 'notice gave up after its retries', { id: row.id })
        return settle(db, row.id, 'gave_up', nowMs)
      }
      const { error: bumpErr } = await db.from('shift_clash_notices').update({ attempts: (row.attempts || 0) + 1 }).eq('id', row.id)
      if (bumpErr) logWarn('shift-clash-notices', 'could not count a retry', { id: row.id, err: bumpErr.message })
    }

    const coachName = (pair || []).find((a) => a.id === row.assignment_id)?.profiles?.full_name
    const { title, body } = clashNoticeText({ coachName, written, other: theirs, type: hit.type, gapMinutes: hit.gap_minutes })
    const r = await notifyUsersOnce(db, key || eventKey(row.id), recipients, {
      title,
      body,
      category: 'schedule',
      emailSubject: CLASH_NOTICE_EMAIL_SUBJECT,
      data: { type: 'shift_clash', block_date: theirs.date, location_id: row.location_id },
    })
    const sent = r?.sent || 0
    if ((r?.failed || 0) > 0 && sent === 0) return { status: 'deferred' }
    // Every recipient already claimed by ANOTHER attempt that may still fail:
    // that attempt stamps, or the next slot's key sends it again.
    if (sent === 0 && (r?.failed || 0) === 0 && (r?.deduped || 0) >= recipients.length) return { status: 'deferred' }
    return settle(db, row.id, 'sent', nowMs)
  } catch (e) {
    logError('shift-clash-notices', 'deliver threw', { id: row?.id, err: e?.message })
    return { status: 'error' }
  }
}

const OWED_SELECT = 'id, location_id, coach_id, actor_id, assignment_id, other_assignment_id, attempts, created_at, locations:location_id(timezone)'

/** The save's own attempt, under the plain key. Never throws. */
export async function deliverClashNotices(db, ids, { nowMs = Date.now() } = {}) {
  const out = []
  try {
    const { data, error } = await db.from('shift_clash_notices').select(OWED_SELECT).in('id', ids).is('notified_at', null)
    if (error) {
      logWarn('shift-clash-notices', 'could not read the new notices; the sweep sends them', { err: error.message })
      return out
    }
    for (const row of data || []) out.push(await deliverClashNotice(db, row, { nowMs }))
  } catch (e) {
    logWarn('shift-clash-notices', 'save-time delivery threw; the sweep sends them', { err: e?.message })
  }
  return out
}

/**
 * The checklist-sweep arm: every owed notice past its lease, in band, under a
 * per-slot retry key. Never throws.
 */
export async function runClashNoticeSweep(db, { nowMs = Date.now() } = {}) {
  const counts = { owed: 0, sent: 0, nobody: 0, resolved: 0, stale: 0, gave_up: 0, deferred: 0, leased: 0, errors: 0 }
  try {
    const { data, error } = await db
      .from('shift_clash_notices')
      .select(OWED_SELECT)
      .is('notified_at', null)
      .order('created_at', { ascending: true })
      .limit(CLASH_SWEEP_BATCH)
    if (error) {
      logError('shift-clash-notices', 'could not read owed notices', { err: error.message })
      return { ...counts, errors: 1 }
    }
    counts.owed = (data || []).length
    for (const row of data || []) {
      const createdMs = Date.parse(row.created_at)
      if (Number.isFinite(createdMs) && nowMs - createdMs < CLASH_NOTICE_LEASE_MS) { counts.leased += 1; continue }
      const r = await deliverClashNotice(db, row, { nowMs, key: retryKey(row.id, nowMs) })
      if (r.status === 'error') counts.errors += 1
      else if (r.status in counts) counts[r.status] += 1
    }
  } catch (e) {
    logError('shift-clash-notices', 'sweep threw', { err: e?.message })
    counts.errors += 1
  }
  return counts
}
