// GET /api/cron/stripe-reconcile — STRIPERECON.1, every 15 minutes.
//
// The backstop for a lost Stripe Checkout webhook: finds the Stripe-backed
// rows (a host's event entries and price differences in race_payments, and
// donations) still waiting on the provider 10 minutes to 3 days after
// checkout, asks Stripe for each session's state on the row's connected
// account and applies it through the Stripe webhook's own helpers
// (src/lib/stripe-checkout-settle.js). At most 50 provider calls a tick.
// Design, window, budget and backoff: src/lib/stripe-reconcile.js.
//
// Heartbeat 'stripe-reconcile' (mig 918, 900 + 1200). Stamped when the run was
// healthy, with counts only (no ids, no PII); a run with nothing due is
// healthy, and per-row failures are counts, never a missed stamp. A candidate
// list that could not be read, or a tick on which every provider call failed,
// answers 500 with the counts and leaves the row to go stale, so a fault
// lasting past one missed tick pages.
//
// defineCron owns the CRON_SECRET check, the error boundary and the heartbeat.
import { defineCron } from '@/lib/define-cron'
import { runStripeReconcile } from '@/lib/stripe-reconcile'
import { logError, logInfo } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export const GET = defineCron({ heartbeat: 'stripe-reconcile' }, async ({ db }) => {
  let result
  try {
    result = await runStripeReconcile({ db })
  } catch (e) {
    // runStripeReconcile isolates every list and row; this is belt-and-braces.
    logError('stripe-reconcile', 'run threw', { err: e })
    return { ok: false, body: { error: 'Reconcile run failed' } }
  }
  const { healthy, counts } = result
  logInfo('stripe-reconcile', 'run complete', counts)
  if (!healthy) return { ok: false, body: { error: 'Reconcile run incomplete', data: counts } }
  return { outcome: counts, body: { data: counts } }
})
