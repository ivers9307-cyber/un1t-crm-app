// The clock-driven backoff the payment reconcile crons share
// (src/lib/revolut-reconcile.js, src/lib/stripe-reconcile.js).
//
// An abandoned checkout stays pending at the provider, so a list ordered
// oldest-first would let the same stuck rows fill every tick. There is no
// attempted-at column to advance, so the cursor is the clock: a row is DUE on
// a tick by an age-based backoff spread by a hash of its id. Every tick while
// under 2 hours old, one tick in 4 (hourly) until a day old, one in 24
// (six-hourly) after that, to the end of the caller's window.

/** The crons' period: the unit of the backoff. */
export const RECONCILE_TICK_MS = 15 * 60_000
const HOURLY_FROM_MS = 2 * 60 * 60_000
const SIX_HOURLY_FROM_MS = 24 * 60 * 60_000
/** Rows per page of a candidate list (under the 1,000-row select cap). */
const PAGE = 500

/** FNV-1a over a string: a stable small hash to spread rows across ticks. */
export function stableHash(str) {
  let h = 0x811c9dc5
  const s = String(str || '')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/**
 * Pure: is this row due a provider check on the tick that contains `nowMs`?
 * Outside [minAgeMs, maxAgeMs] never; under 2 h every tick; under a day one
 * tick in 4; else one tick in 24 (offset by the id's hash, so the stuck rows
 * of one age band spread over the ticks instead of arriving together).
 */
export function isDueInWindow({ id, createdAtMs, nowMs, minAgeMs, maxAgeMs }) {
  const age = nowMs - createdAtMs
  if (!Number.isFinite(age) || age < minAgeMs || age > maxAgeMs) return false
  const period = age < HOURLY_FROM_MS ? 1 : age < SIX_HOURLY_FROM_MS ? 4 : 24
  const tick = Math.floor(nowMs / RECONCILE_TICK_MS)
  return (tick + stableHash(id)) % period === 0
}

/** Page a list query to the end; `page(from, to)` returns the query for one page. */
export async function paginate(page) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) throw error
    const rows = Array.isArray(data) ? data : []
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}
