// MCPWRITES.2 — a sequence's performance numbers, in one place:
// GET /api/sequences/[id]/stats and the staff MCP tool `get_email_sequence`
// both call it. Moved here from the route. COUNTS ONLY: it reads email_sends
// and sequence_enrollments to add them up and returns no row and no person.
// The CALLER has already resolved the sequence at a studio the person may see
// its numbers at (manager tier and the builder rule there).
//
// Per step (keyed by sequence_steps.id): sent, opened, clicked, bounced,
// complained, failed. Enrolments: total, active, completed, exited, paused,
// with exits by reason.

import { selectAll } from '@/lib/select-all'
import { logError } from '@/lib/log'

/**
 * @param {object} db service-role client
 * @param {string} sequenceId
 * @returns {Promise<
 *   { ok: true, per_step: Record<string, object>, enrolments: object|null, exit_reasons: object|null, warning?: string }
 *   | { ok: false, error: string }>}
 *   `ok: false` when the sends cannot be read. Unreadable enrolments are
 *   `null` (unknown) with a warning, never zero: the per-step figures came
 *   from a read that worked.
 */
export async function loadSequenceStats(db, sequenceId) {
  // Per-step email_sends rows. Pull the lot, aggregate client-side
  // — Supabase JS doesn't expose GROUP BY directly. Paginates via
  // selectAll (the old .limit(1000) PostgREST cap silently truncated a
  // busy sequence's stats); if this ever gets heavy, add a SQL view.
  let sends
  try {
    sends = await selectAll((from, to) => db
      .from('email_sends')
      .select('sequence_step_id, status, opened_at, clicked_at, bounced_at, complained_at')
      .eq('sequence_id', sequenceId)
      .order('id', { ascending: true })
      .range(from, to))
  } catch (sendsErr) {
    return { ok: false, error: sendsErr.message }
  }

  const byStep = new Map()
  for (const s of (sends || [])) {
    const k = s.sequence_step_id
    if (!k) continue
    if (!byStep.has(k)) {
      byStep.set(k, { sent: 0, opened: 0, clicked: 0, bounced: 0, complained: 0, failed: 0 })
    }
    const agg = byStep.get(k)
    agg.sent += 1
    if (s.opened_at) agg.opened += 1
    if (s.clicked_at) agg.clicked += 1
    if (s.bounced_at) agg.bounced += 1
    if (s.complained_at) agg.complained += 1
    if (s.status === 'failed') agg.failed += 1
  }

  // Enrolment-level totals. Paginated via selectAll (the old
  // .limit(10_000) was silently capped at the 1000-row PostgREST
  // ceiling). This is the panel's only source for enrolment counts
  // (the email_sequences.total_* counters were never maintained; mig 663).
  let enrolments
  try {
    enrolments = await selectAll((from, to) => db
      .from('sequence_enrollments')
      .select('status, exit_reason')
      .eq('sequence_id', sequenceId)
      .order('id', { ascending: true })
      .range(from, to))
  } catch {
    // SEQCOUNTERS.1 — a failed read is never "0 enrolled", and it does not
    // throw away the per-step results, which came from a read that worked.
    // The counts are null (unknown) and the panel says so. selectAll
    // rethrows new Error(message), so there is no PostgREST code to log.
    logError('sequences', 'stats: enrolments read failed', { sequenceId: sequenceId })
    return { ok: true, warning: 'Enrolment counts could not be loaded', enrolments: null, exit_reasons: null, per_step: Object.fromEntries(byStep) }
  }
  const enrolmentStats = { total: 0, active: 0, completed: 0, exited: 0, paused: 0 }
  const exitReasons = {}
  for (const e of (enrolments || [])) {
    enrolmentStats.total += 1
    if (e.status === 'active') enrolmentStats.active += 1
    else if (e.status === 'completed') enrolmentStats.completed += 1
    else if (e.status === 'exited') {
      enrolmentStats.exited += 1
      const r = e.exit_reason || 'unspecified'
      exitReasons[r] = (exitReasons[r] || 0) + 1
    } else if (e.status === 'paused') enrolmentStats.paused += 1
  }

  return { ok: true, enrolments: enrolmentStats, exit_reasons: exitReasons, per_step: Object.fromEntries(byStep) }
}
