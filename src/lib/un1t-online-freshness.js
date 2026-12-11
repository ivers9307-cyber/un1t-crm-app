// HATCHPIPE.2 / UN1TBOOK.19 — which un1t_* mirror rows the latest pull saw.
//
// The un1t.online sync stamps every row it pulled with the run's start time
// (`synced_at`), and never deletes: a row the API stopped returning keeps its
// last values for ever. So a subscription cancelled upstream stays 'active',
// and a class deleted upstream stays 'scheduled' (UN1TBOOK.19, live 19 Oct
// 2026: un1t.online answered a funnel booking for one 404 "Event not found").
//
// A row absent from the latest pull lags the studio's newest `synced_at` by at
// least one sync interval (15 min), so only rows within STALE_WINDOW_MS
// (10 min) of the newest are fresh. The freshness is RELATIVE, never against
// the clock: if the sync itself stops, every row is equally old and all stay
// fresh (a dead sync is the sync health check's job, and must never empty the
// timetable or the member counts).
//
// FRESHCLOCK.1 — un1t_clients is the one table here that the CRM also writes.
// The mirror row of an account the CRM creates (mirrorCreate) carries the
// CRM's own time as `synced_at`, later than every row the last pull returned.
// Read as the newest stamp, that one row put every other account at the studio
// behind the line whenever it was created more than ten minutes after the pull
// began, until the next pull wrote. So for that table the clock is the start
// of the latest COMPLETED pull (un1t_sync_runs, status 'ok'; a run stamps its
// rows with its own start) whenever the newest stamp is later than it: the
// earlier of the two. A row stamped ahead of the last completed pull (the
// CRM's own, or one that a pull still writing or failed part-way has reached)
// is fresh itself and moves nothing. The earlier of the two, never the run log
// alone: a completed pull that returned no client rows must not put every
// account behind the line. With no completed pull on record the newest stamp
// decides, as it does for the other tables, whose only writer is the sync.
//
// A light module on purpose: the public class list, the staff class list and
// Mia's timetable read it without importing the membership read seam.

export const STALE_WINDOW_MS = 10 * 60 * 1000

export const FRESH_TABLES = Object.freeze(['un1t_subscriptions', 'un1t_invoices', 'un1t_clients', 'un1t_events'])

// FRESHCLOCK.1 — the freshness tables the CRM itself writes a row into between
// pulls: their clock never runs ahead of the last completed pull.
const PULL_CLOCK_TABLES = Object.freeze(['un1t_clients'])

/**
 * The freshness cutoff for one studio's rows in `table`: its clock minus
 * STALE_WINDOW_MS, as an ISO string. A row below it was not in the latest pull.
 * The clock is the table's newest `synced_at`; for un1t_clients it is never
 * later than the start of the latest completed pull (FRESHCLOCK.1, above).
 * `null` when the studio has no rows in the table (or no readable `synced_at`).
 * Throws on a read error, the run log's included (unknown is never "the newest
 * stamp will do"); any table but the ones the sync stamps with a run time is
 * refused.
 */
export async function freshCutoff(db, table, locationId) {
  if (!FRESH_TABLES.includes(table)) {
    throw new Error(`freshCutoff: ${table} is not one of ${FRESH_TABLES.join(', ')}`)
  }
  const { data: newest, error } = await db
    .from(table)
    .select('synced_at')
    .eq('location_id', locationId)
    .order('synced_at', { ascending: false })
    .range(0, 0)
  if (error) throw new Error(error.message)
  const newestAt = Date.parse(newest?.[0]?.synced_at)
  if (!Number.isFinite(newestAt)) return null
  const clock = PULL_CLOCK_TABLES.includes(table) ? await pullClockMs(db, locationId, newestAt) : newestAt
  return new Date(clock - STALE_WINDOW_MS).toISOString()
}

/**
 * FRESHCLOCK.1 — the clock for a table the CRM also writes: the start of the
 * studio's latest completed pull when the table's newest stamp (`newestAt`, ms)
 * is later than it, else that newest stamp. A run still writing, or one that
 * failed, is not a completed pull and is never read. Throws on a read error.
 */
async function pullClockMs(db, locationId, newestAt) {
  const { data: runs, error } = await db
    .from('un1t_sync_runs')
    .select('started_at')
    .eq('location_id', locationId)
    .eq('status', 'ok')
    .order('started_at', { ascending: false })
    .range(0, 0)
  if (error) throw new Error(error.message)
  const pulledAt = Date.parse(runs?.[0]?.started_at)
  return Number.isFinite(pulledAt) && pulledAt < newestAt ? pulledAt : newestAt
}

/**
 * UN1TBOOK.19 — narrow a un1t_events query to the classes the latest pull
 * saw. `cutoffIso` is freshCutoff(db, 'un1t_events', locationId); null (the
 * studio has no events at all) leaves the query as it is.
 */
export function onlyFreshEvents(query, cutoffIso) {
  return cutoffIso ? query.gte('synced_at', cutoffIso) : query
}
