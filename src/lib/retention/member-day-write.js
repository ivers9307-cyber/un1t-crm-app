// @ts-check
// RETAIN.2 — writes one studio's daily member record: a member_days row per person, the
// run row that says whether the day is whole, and the member_changes the day shows.
//
// writeMemberDay never throws. A read that fails writes a failed run row and nothing
// else (a day already marked ok is left alone). A write that fails replaces the run row
// with a failed one, because the day's rows may be half written. Nothing logged or
// stored names a person: ids, counts and fixed phrases only.
import { READS_BY_SOURCE } from '@/lib/membership/reads'
import { dayStartMsIn, dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { logError } from '@/lib/log'
import { selectAll } from '@/lib/select-all'
import { loadPersonGroups, rollUpPeople } from './person-rollup'
import { attendanceFacts, crossCheck, loadBookings } from './attendance-facts'
import { CHANGE_LOOKBACK_OK_DAYS, diffMemberDays, lookbackOf } from './member-changes'

/** @typedef {import('./person-rollup.js').MemberBase} MemberBase */
/** @typedef {import('./attendance-facts.js').BookingRow} BookingRow */
/** @typedef {MemberBase & { attendance_contact_ids?: string[] }} RolledBase */

const UPSERT_CHUNK = 500
const DELETE_CHUNK = 200
/** The columns of an earlier day's rows that the changes and the member_since carry read. */
export const PREV_COLUMNS = 'contact_id, day, standing, leaving_on, cancel_requested_on, unknown, member_since, member_since_exact'
/** A cancellation request in one of these statuses is open (see loadCancelRequests). */
export const OPEN_CANCEL_STATUSES = Object.freeze(['pending', 'approved'])
const UNKNOWN_ORDER = ['leaving_on', 'period_end', 'attended_7d', 'attended_30d', 'attended_prev_30d', 'attended_90d', 'noshow_30d', 'next_booking_on']

/** @template T @param {T[]} list @param {number} size @returns {T[][]} */
export function chunks(list, size) {
  /** @type {T[][]} */
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** Throws when a write answered an error. @param {{ error?: any }} result */
export function must(result) {
  if (result?.error) throw new Error(result.error.message || String(result.error))
}

/** @param {unknown} e */
const messageOf = (e) => (e instanceof Error ? e.message : String(e))

/**
 * The dates of open cancellation requests: kind 'cancellation', status 'pending' or 'approved'.
 * The latest date wins when a person has several. Throws on a failed read.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ zone: string }} when
 * @returns {Promise<Map<string, string>>}  contact_id → 'YYYY-MM-DD'
 */
export async function loadCancelRequests(db, locationId, { zone }) {
  const rows = await selectAll((from, to) =>
    db
      .from('agent_membership_requests')
      .select('id, contact_id, created_at')
      .eq('location_id', locationId)
      .eq('kind', 'cancellation')
      // With locations.glofox_auto_cancel_memberships on, an approved cancellation moves on to
      // 'actioned' or 'failed', and neither is counted here. The setting is off at every studio
      // (Dec 2026). Before it is switched on, count them, bounded to the membership the request
      // was made on: an old sent cancellation must not mark a later membership.
      .in('status', OPEN_CANCEL_STATUSES)
      .order('id')
      .range(from, to),
  )
  /** @type {Map<string, string>} */
  const out = new Map()
  for (const r of rows) {
    if (!r.contact_id) continue
    const ms = Date.parse(r.created_at)
    if (!Number.isFinite(ms)) continue
    const on = dayStrIn(ms, zone)
    const had = out.get(r.contact_id)
    if (!had || on > had) out.set(r.contact_id, on)
  }
  return out
}

/**
 * Pure. The row each person's inexact member_since carries from: their row on the last ok day,
 * else their row on the ok day before it. So a run of rows is unbroken across one missing ok
 * day (neither a leave nor a join) and broken by two.
 * @template {{ contact_id: string }} R
 * @param {R[] | null} prev
 * @param {R[] | null} prev2
 * @returns {Map<string, R>}
 */
export function sinceCarry(prev, prev2) {
  const out = new Map((prev2 ?? []).map((r) => [r.contact_id, r]))
  for (const r of prev ?? []) out.set(r.contact_id, r)
  return out
}

/** @param {string[]} names */
function orderUnknown(names) {
  const seen = [...new Set(names)]
  return [...UNKNOWN_ORDER.filter((n) => seen.includes(n)), ...seen.filter((n) => !UNKNOWN_ORDER.includes(n))]
}

/**
 * Pure. Turns rolled-up bases into member_days rows for `day`, ascending by contact_id.
 * With `backfilled` true next_booking_on is unknown and no cross-check runs.
 * @param {object} input
 * @param {RolledBase[]} input.bases
 * @param {Map<string, BookingRow[]>} input.bookingsByContact
 * @param {Map<string, string>} input.cancelRequests
 * @param {Map<string, { member_since: string | null, member_since_exact: boolean | null }>} input.prevRowsByContact
 * @param {string} input.locationId
 * @param {string} input.zone
 * @param {string} input.platform  'glofox' or 'un1t_online'
 * @param {string} input.day
 * @param {boolean} [input.backfilled]
 */
export function shapeMemberDayRows({ bases, bookingsByContact, cancelRequests, prevRowsByContact, locationId, zone, platform, day, backfilled = false }) {
  const dayStartMs = dayStartMsIn(day, zone)
  const facts = (/** @type {BookingRow[]} */ bookings) => attendanceFacts(bookings, { day, zone, platform, upcomingKnown: !backfilled })

  const rows = bases.map((base) => {
    const ids = base.attendance_contact_ids?.length ? base.attendance_contact_ids : [base.contact_id]
    const all = ids.flatMap((id) => bookingsByContact.get(id) ?? [])
    let f = facts(all)
    if (!backfilled) {
      f = crossCheck(f, {
        ownAttended30d: facts(bookingsByContact.get(base.contact_id) ?? []).attended_30d,
        platformAttended30d: base.platform_attended_30d,
        platformCounterAt: base.platform_counter_at,
        dayStartMs,
      })
    }

    let cancelRequestedOn = null
    for (const id of ids) {
      const on = cancelRequests.get(id)
      if (on && (!cancelRequestedOn || on > cancelRequestedOn)) cancelRequestedOn = on
    }

    const prev = prevRowsByContact.get(base.contact_id)
    const since = base.member_since
      ? { member_since: base.member_since, member_since_exact: true }
      : prev?.member_since
        ? { member_since: prev.member_since, member_since_exact: prev.member_since_exact === true }
        : { member_since: day, member_since_exact: false }

    return {
      location_id: locationId,
      contact_id: base.contact_id,
      day,
      platform,
      standing: base.standing,
      leaving_on: base.leaving_on ?? null,
      cancel_requested_on: cancelRequestedOn,
      plan_name: base.plan_name ?? null,
      monthly_value_cents: base.monthly_value_cents ?? null,
      cycle_months: base.cycle_months ?? null,
      period_end: base.period_end ?? null,
      ...since,
      last_attended_on: f.last_attended_on,
      attended_7d: f.attended_7d,
      attended_30d: f.attended_30d,
      attended_prev_30d: f.attended_prev_30d,
      attended_90d: f.attended_90d,
      noshow_30d: f.noshow_30d,
      next_booking_on: f.next_booking_on,
      unknown: orderUnknown([...base.unknown, ...f.unknown]),
      backfilled,
    }
  })
  return rows.sort((a, b) => (a.contact_id < b.contact_id ? -1 : a.contact_id > b.contact_id ? 1 : 0))
}

/**
 * Everything one day's write needs from the database and the platform. Throws on any failed read.
 * @param {import('@/lib/supabase').Db} db
 * @param {{ id: string, source: string }} location
 * @param {{ day: string, zone: string, nowMs: number }} when
 */
async function readDay(db, location, { day, zone, nowMs }) {
  const adapter = /** @type {any} */ (READS_BY_SOURCE)[location.source]
  const { rows: bases, unrecognised } = await adapter.memberDayRows(db, location.id, { zone, nowMs })
  const groups = await loadPersonGroups(db, bases.map((/** @type {MemberBase} */ b) => b.person_group_id))
  const people = rollUpPeople(bases, groups)
  const bookingIds = [...new Set(people.flatMap((p) => p.attendance_contact_ids))]
  const bookingsByContact = await loadBookings(db, location.id, bookingIds, { day, zone })
  const cancelRequests = await loadCancelRequests(db, location.id, { zone })

  const runs = await db
    .from('member_day_runs')
    .select('day')
    .eq('location_id', location.id)
    .eq('status', 'ok')
    .lt('day', day)
    .order('day', { ascending: false })
    .limit(CHANGE_LOOKBACK_OK_DAYS)
  must(runs)
  /** @type {string[]} */
  const okDays = (runs.data ?? []).map((/** @type {{ day: string }} */ r) => r.day)
  const prevRows = okDays.length === 0 ? [] : await selectAll((from, to) =>
    db
      .from('member_days')
      .select(PREV_COLUMNS)
      .eq('location_id', location.id)
      .in('day', okDays)
      .order('contact_id')
      .order('day')
      .range(from, to),
  )
  return { people, unrecognised, bookingsByContact, cancelRequests, okDays, prevRows }
}

/**
 * Writes one studio's day. Never throws. The rows are always the platform as it stands NOW
 * (at `nowMs`): `day` only names the day they are filed under, and exists for tests; the cron
 * never passes it.
 * @param {import('@/lib/supabase').Db} db
 * @param {{ id: string, timezone: string|null, source: string }} location  source: the membership source key, as READS_BY_SOURCE names it
 * @param {{ day?: string, nowMs?: number }} [opts]
 * @returns {Promise<{ status: 'ok'|'failed'|'skipped', members?: number, with_unknown?: number, unrecognised?: number, changes?: number }>}
 */
export async function writeMemberDay(db, location, { day, nowMs = Date.now() } = {}) {
  const adapter = Object.hasOwn(READS_BY_SOURCE, location.source) ? /** @type {any} */ (READS_BY_SOURCE)[location.source] : null
  if (typeof adapter?.memberDayRows !== 'function') return { status: 'skipped' }

  /** @type {string} */
  let zone
  /** @type {string} */
  let studioDay
  /** @type {string} */
  let ranAt
  try {
    zone = zoneOfLocation(location)
    studioDay = day ?? dayStrIn(nowMs, zone)
    ranAt = new Date(nowMs).toISOString()
  } catch (e) {
    // No day to write a run row for.
    logError('member-days', 'day not worked out', { location_id: location.id, error: messageOf(e) })
    return { status: 'failed' }
  }
  const failedRun = (/** @type {string} */ error) => ({ location_id: location.id, day: studioDay, status: 'failed', members: null, with_unknown: null, unrecognised: null, backfilled: false, error, ran_at: ranAt })

  /** @type {Awaited<ReturnType<typeof readDay>>} */
  let read
  /** @type {ReturnType<typeof shapeMemberDayRows>} */
  let rows
  /** @type {ReturnType<typeof diffMemberDays>} */
  let changes
  /** The last ok day before this one, or null. @type {string | null} */
  let prevDay = null
  try {
    read = await readDay(db, location, { day: studioDay, zone, nowMs })
    /** @type {Map<string, any[]>} */
    const rowsByDay = new Map(read.okDays.map((d) => [d, []]))
    for (const r of read.prevRows) rowsByDay.get(r.day)?.push(r)
    const lookback = lookbackOf(read.okDays, rowsByDay)
    const { prev, prev2, earlier } = lookback
    prevDay = lookback.prevDay
    rows = shapeMemberDayRows({
      bases: read.people,
      bookingsByContact: read.bookingsByContact,
      cancelRequests: read.cancelRequests,
      prevRowsByContact: sinceCarry(prev, prev2),
      locationId: location.id,
      zone,
      platform: location.source,
      day: studioDay,
    })
    changes = prevDay ? diffMemberDays({ day: studioDay, today: rows, prevDay, prev: prev ?? [], prev2, earlier }) : []
  } catch (e) {
    logError('member-days', 'read failed', { location_id: location.id, day: studioDay, error: messageOf(e) })
    try {
      // A run row the day already holds is left as it is: a failed read wrote nothing.
      must(await db.from('member_day_runs').upsert(failedRun('read failed'), { onConflict: 'location_id,day', ignoreDuplicates: true }))
    } catch (we) {
      logError('member-days', 'failed run not written', { location_id: location.id, day: studioDay, error: messageOf(we) })
    }
    return { status: 'failed' }
  }
  const withUnknown = rows.filter((r) => r.unknown.length > 0).length

  try {
    // The day is marked unfinished before anything is written, so a run cut off part way never leaves an ok day over partial rows.
    must(await db.from('member_day_runs').upsert(failedRun('write not finished'), { onConflict: 'location_id,day' }))
    for (const part of chunks(rows, UPSERT_CHUNK)) {
      must(await db.from('member_days').upsert(part, { onConflict: 'location_id,contact_id,day' }))
    }

    const stored = await selectAll((from, to) =>
      db.from('member_days').select('contact_id').eq('location_id', location.id).eq('day', studioDay).order('contact_id').range(from, to),
    )
    const keep = new Set(rows.map((r) => r.contact_id))
    const gone = stored.map((/** @type {{ contact_id: string }} */ r) => r.contact_id).filter((/** @type {string} */ id) => !keep.has(id))
    for (const part of chunks(gone, DELETE_CHUNK)) {
      must(await db.from('member_days').delete().eq('location_id', location.id).eq('day', studioDay).in('contact_id', part))
    }

    // Every run day after the last ok day is by definition not ok, so the changes a failed day
    // left behind go too, and this run's changes are not written a second time a day later.
    const stale = db.from('member_changes').delete().eq('location_id', location.id)
    must(await (prevDay ? stale.gt('run_day', prevDay) : stale).lte('run_day', studioDay))
    for (const part of chunks(changes, UPSERT_CHUNK)) {
      must(await db.from('member_changes').upsert(
        part.map((c) => ({ location_id: location.id, contact_id: c.contact_id, occurred_on: c.occurred_on, kind: c.kind, run_day: studioDay })),
        { onConflict: 'location_id,contact_id,occurred_on,kind', ignoreDuplicates: true },
      ))
    }

    must(await db.from('member_day_runs').upsert(
      { location_id: location.id, day: studioDay, status: 'ok', members: rows.length, with_unknown: withUnknown, unrecognised: read.unrecognised, backfilled: false, error: null, ran_at: ranAt },
      { onConflict: 'location_id,day' },
    ))
  } catch (e) {
    logError('member-days', 'write failed', { location_id: location.id, day: studioDay, error: messageOf(e) })
    try {
      must(await db.from('member_day_runs').upsert(failedRun('write failed'), { onConflict: 'location_id,day' }))
    } catch (we) {
      logError('member-days', 'failed run not written', { location_id: location.id, day: studioDay, error: messageOf(we) })
    }
    return { status: 'failed' }
  }

  return { status: 'ok', members: rows.length, with_unknown: withUnknown, unrecognised: read.unrecognised, changes: changes.length }
}
