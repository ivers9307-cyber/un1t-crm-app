// RETAIN.4 — what `npm run backfill:member-days` prints for one studio: the database host,
// the mode, the days used, a line a week with each day's member count and the week's changes
// by kind, then the totals and the history checks. Ids, dates and counts only, never a name.
// Plain module (no `@/` alias) so the runner and a test can both import it.

/** @param {Record<string, number>} byKind */
const kinds = (byKind) => {
  const entries = Object.entries(byKind).filter(([, n]) => n > 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return entries.length ? entries.map(([k, n]) => `${k} ${n}`).join(', ') : 'none'
}
/** @param {number | null | undefined} n */
const countOrNotRead = (n) => (n == null ? 'not read' : String(n))

/**
 * @param {{ from: string, to: string, days: number, rows: number, changesByKind: Record<string, number>, unrecognised: number,
 *   rowsPerDay: { min: number | null, max: number | null }, checks: { chain_breaks: number | null, cut_at_creation: number | null },
 *   skipped: number, byDay: Array<{ day: string, rows: number, changesByKind: Record<string, number> }> }} out  backfillMemberDays's result
 * @param {{ host: string, apply: boolean, locationId: string, source: string }} run
 * @returns {string}
 */
export function formatBackfillReport(out, { host, apply, locationId, source }) {
  const lines = [
    `database ${host}`,
    `${apply ? 'APPLIED' : 'DRY RUN'} studio ${locationId} (${source})`,
    `days ${out.from}..${out.to}`,
  ]
  for (let i = 0; i < out.byDay.length; i += 7) {
    const week = out.byDay.slice(i, i + 7)
    /** @type {Record<string, number>} */
    const changes = {}
    for (const d of week) for (const [k, n] of Object.entries(d.changesByKind)) changes[k] = (changes[k] ?? 0) + n
    const members = week.map((d) => `${d.day.slice(5)}:${d.rows}`).join(' ')
    lines.push(`week ${week[0].day}..${week[week.length - 1].day}  members ${members}  changes ${kinds(changes)}`)
  }
  const perDay = out.rowsPerDay.min == null ? 'none' : `${out.rowsPerDay.min}..${out.rowsPerDay.max}`
  lines.push(
    `total days ${out.days}  rows ${out.rows}  rows a day ${perDay}`,
    `changes ${kinds(out.changesByKind)} (the live days worked out again included)`,
    `unrecognised ${out.unrecognised}`,
    `checks history that does not chain ${countOrNotRead(out.checks.chain_breaks)}, cut at their creation day ${countOrNotRead(out.checks.cut_at_creation)}`,
    `skipped ${out.skipped}`,
  )
  return lines.join('\n')
}
