// INCPLAN.1 — member counts for the staff incentive plans, read from the daily member
// record (RETAIN.2: member_days, member_day_runs, member_changes). Reads only; writes nothing.
//
// A day counts only when its member_day_runs row is 'ok'. A count that could not be worked
// out is null, never zero. Day keys are the studio's own calendar days, so every sum here
// is plain date-string maths (UTC arithmetic on the key), never local-time maths.
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { dayStartMsIn, dayStrIn } from '@/lib/location-time'

export const QUALIFYING_DAYS = 60
/** The day the Glofox membership_transitions log began; a start before it was never logged. */
export const GLOFOX_TRANSITIONS_LOG_START = '2026-07-29'
const DAY_MS = 86_400_000
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
/** Longest range cancellationsIn will walk (a quarter plus slack). */
const MAX_RANGE_DAYS = 400

/** @param {string} key @param {number} n @returns {string} */
function addDays(key, n) {
  if (!DAY_KEY.test(key)) throw new Error(`incentive-members: bad day key '${key}'`)
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** The last calendar day of a month. @param {string} month 'YYYY-MM-01' @returns {string} */
export function monthEndDay(month) {
  if (!DAY_KEY.test(month)) throw new Error(`incentive-members: bad month '${month}'`)
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/**
 * Whether every day in [fromDay, toDay] has an ok run.
 * @param {import('@/lib/supabase').Db} db
 */
async function allDaysOk(db, locationId, fromDay, toDay) {
  const runs = await selectAll((from, to) =>
    db.from('member_day_runs').select('day, status').eq('location_id', locationId)
      .gte('day', fromDay).lte('day', toDay).eq('status', 'ok').order('day').range(from, to))
  const ok = new Set(runs.map((r) => r.day))
  for (let d = fromDay; d <= toDay; d = addDays(d, 1)) if (!ok.has(d)) return false
  return true
}

/** An exact, readable member_since. @param {{ member_since: string|null, member_since_exact: boolean|null, unknown: string[]|null }} r */
const isExactSince = (r) => !!r.member_since && r.member_since_exact === true && !(r.unknown ?? []).includes('member_since')

/**
 * Run start for inexact Glofox members: the latest recurring_start by the end of `day`, else the
 * contact's created date when the transitions log was already running, else just before the log.
 * @returns {Promise<Map<string, string>>} contact_id -> 'YYYY-MM-DD'
 */
async function glofoxStarts(db, locationId, day, zone, contactIds) {
  if (!zone) throw new Error('incentive-members: memberCountsOn needs { zone } to place an inexact Glofox member')
  const ids = [...new Set(contactIds)]
  const endIso = new Date(dayStartMsIn(addDays(day, 1), zone)).toISOString()
  const starts = await selectAllByKeys(ids, (keys, from, to) =>
    db.from('membership_transitions').select('id, contact_id, occurred_at')
      .eq('location_id', locationId).eq('kind', 'recurring_start').lt('occurred_at', endIso)
      .in('contact_id', keys).order('id').range(from, to))
  /** @type {Map<string, string>} */
  const latest = new Map()
  for (const t of starts) {
    const had = latest.get(t.contact_id)
    if (!had || t.occurred_at > had) latest.set(t.contact_id, t.occurred_at)
  }
  const out = new Map()
  for (const [id, at] of latest) out.set(id, dayStrIn(Date.parse(at), zone))
  const rest = ids.filter((id) => !out.has(id))
  const created = await selectAllByKeys(rest, (keys, from, to) =>
    db.from('contacts').select('id, created_at').in('id', keys).order('id').range(from, to))
  const createdOn = new Map(created.map((c) => [c.id, c.created_at ? dayStrIn(Date.parse(c.created_at), zone) : null]))
  const beforeLog = addDays(GLOFOX_TRANSITIONS_LOG_START, -1)
  for (const id of rest) {
    const c = createdOn.get(id)
    // A contact not found is unknown; one created before the log began has been a member since before it.
    if (c === undefined || c === null) continue
    out.set(id, c >= GLOFOX_TRANSITIONS_LOG_START ? c : beforeLog)
  }
  return out
}

/**
 * Active, behind and qualifying member counts at one studio on one day.
 * `ok` is false, and every count null, when the day has no ok run.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string} day 'YYYY-MM-DD'
 * @param {{ zone?: string }} [opts]  the studio's zone; required when an inexact Glofox start needs the fallback
 * @returns {Promise<{ ok: boolean, active: number|null, behind: number|null, qualifying: number|null }>}
 */
export async function memberCountsOn(db, locationId, day, { zone } = {}) {
  const none = { ok: false, active: null, behind: null, qualifying: null }
  if (!(await allDaysOk(db, locationId, day, day))) return none

  const rows = await selectAll((from, to) =>
    db.from('member_days').select('contact_id, standing, platform, member_since, member_since_exact, unknown')
      .eq('location_id', locationId).eq('day', day).order('contact_id').range(from, to))

  const activeRows = rows.filter((r) => r.standing === 'active')
  const behind = rows.filter((r) => r.standing === 'behind').length

  // The latest join on or before the day, at this studio, is where the run starts.
  const joins = await selectAllByKeys(
    [...new Set(activeRows.map((r) => r.contact_id))],
    (keys, from, to) =>
      db.from('member_changes').select('id, contact_id, occurred_on')
        .eq('location_id', locationId).eq('kind', 'joined').lte('occurred_on', day)
        .in('contact_id', keys).order('id').range(from, to),
  )
  /** @type {Map<string, string>} */
  const joinedOn = new Map()
  for (const j of joins) {
    const had = joinedOn.get(j.contact_id)
    if (!had || j.occurred_on > had) joinedOn.set(j.contact_id, j.occurred_on)
  }

  // An inexact member_since is only the first day the record saw the person. For a Glofox
  // member without a join change, fall back to the platform's own log (see glofoxStarts).
  const needsFallback = activeRows.filter((r) => {
    if (joinedOn.has(r.contact_id)) return false
    return !(isExactSince(r)) && r.platform === 'glofox'
  })
  const fallback = needsFallback.length ? await glofoxStarts(db, locationId, day, zone, needsFallback.map((r) => r.contact_id)) : new Map()

  const cutoff = addDays(day, -QUALIFYING_DAYS)
  let qualifying = 0
  let unknownStart = 0
  for (const r of activeRows) {
    const start = joinedOn.get(r.contact_id) ?? (isExactSince(r) ? r.member_since : (fallback.get(r.contact_id) ?? null))
    if (!start) unknownStart += 1
    else if (start <= cutoff) qualifying += 1
  }
  return { ok: true, active: activeRows.length, behind, qualifying: unknownStart > 0 ? null : qualifying }
}

/**
 * Members who left in [fromDay, toDay], or null when any day in the range has no ok run.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ fromDay: string, toDay: string }} range
 * @returns {Promise<number|null>}
 */
export async function cancellationsIn(db, locationId, { fromDay, toDay }) {
  if (toDay < fromDay) return 0
  if (addDays(fromDay, MAX_RANGE_DAYS) < toDay) return null
  if (!(await allDaysOk(db, locationId, fromDay, toDay))) return null
  const left = await selectAll((from, to) =>
    db.from('member_changes').select('id').eq('location_id', locationId).eq('kind', 'left')
      .gte('occurred_on', fromDay).lte('occurred_on', toDay).order('id').range(from, to))
  return left.length
}
