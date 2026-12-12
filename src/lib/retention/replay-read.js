// @ts-check
// The three reads the replay needs: the ok days of one studio, its member_days rows
// on those days, and its 'left' changes written by the run of an ok day (a change left
// behind by a run that failed has no say, as a row of a day with no ok run has none). Read-only. Every query is scoped to the one
// location and paged with selectAll under a stable order; a read that fills the cap
// throws, because a short read must never be taken for the whole record.
// Plain-node safe (the script loads it): no '@/' alias, relative imports carry '.js'.

import { selectAll } from '../select-all.js'

const DAY_MS = 86400000
const DAY_COLUMNS = 'contact_id, day, standing, leaving_on, cancel_requested_on, cycle_months, period_end, member_since, member_since_exact, attended_30d, attended_prev_30d, noshow_30d, next_booking_on, unknown'

/** @param {string} day @param {number} n @returns {string} */
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

/**
 * @param {string} table
 * @param {(from: number, to: number) => PromiseLike<{ data: any[]|null, error: any }>} build
 * @param {number} rowCap
 */
async function readAll(table, build, rowCap) {
  let rows
  try {
    rows = await selectAll(build, { hardCap: rowCap })
  } catch (e) {
    throw new Error(`${table}: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (rows.length >= rowCap) throw new Error(`${table}: a read came back with ${rowCap} rows, the cap; the record is larger than one read`)
  return rows
}

/**
 * @param {any} db a supabase client
 * @param {string} locationId
 * @param {{ dayChunk?: number, rowCap?: number }} [limits]
 * @returns {Promise<{ rowsByDay: Map<string, any[]>, okDays: string[], leftOn: Map<string, string[]> }>}
 */
export async function readReplayInput(db, locationId, limits = {}) {
  const dayChunk = limits.dayChunk ?? 14
  const rowCap = limits.rowCap ?? 50000

  const runs = await readAll('member_day_runs', (from, to) => db
    .from('member_day_runs').select('day').eq('location_id', locationId).eq('status', 'ok')
    .order('day', { ascending: true }).range(from, to), rowCap)
  const okDays = [...new Set(runs.map((r) => r.day))].sort()
  /** @type {Map<string, any[]>} */
  const rowsByDay = new Map(okDays.map((d) => [d, []]))

  if (okDays.length) {
    const last = okDays[okDays.length - 1]
    for (let a = okDays[0]; a <= last; a = addDays(a, dayChunk)) {
      const b = addDays(a, dayChunk - 1)
      const rows = await readAll('member_days', (from, to) => db
        .from('member_days').select(DAY_COLUMNS).eq('location_id', locationId).gte('day', a).lte('day', b)
        .order('day', { ascending: true }).order('contact_id', { ascending: true }).range(from, to), rowCap)
      for (const r of rows) rowsByDay.get(r.day)?.push(r) // a day with no ok run has no say
    }
  }

  const changes = await readAll('member_changes', (from, to) => db
    .from('member_changes').select('contact_id, occurred_on, run_day').eq('location_id', locationId).eq('kind', 'left')
    .order('occurred_on', { ascending: true }).order('contact_id', { ascending: true }).range(from, to), rowCap)
  const okSet = new Set(okDays)
  /** @type {Map<string, string[]>} */
  const leftOn = new Map()
  for (const c of changes) {
    if (!okSet.has(c.run_day)) continue // written by a run that is not ok: no say
    const list = leftOn.get(c.contact_id)
    if (list) list.push(c.occurred_on)
    else leftOn.set(c.contact_id, [c.occurred_on])
  }

  return { rowsByDay, okDays, leftOn }
}
