// HIREFEE.1 — the hourly venue hire fee run. Keeps one host_hire_fees row per
// fee-bearing host event (ensureHireFeeRows), then charges each fee that is
// due on the host's saved card: 09:00 in the venue studio's zone two days
// before the event, three retries an hour apart, stuck charges reconciled with
// Stripe, and the Pay now backstop (chargeDueHireFees, host-hire-fee-run.js).
//
// defineCron owns the CRON_SECRET check, the error boundary and the stamp. The
// outcome holds counts only: no names, no amounts, no ids. A failure keeping
// the rows still runs the charges, then answers 500 unstamped; a failed read
// of the due fees is a failed run (500, not stamped); one fee failing is
// counted in `failed` and the run still stamps. A run where fees were due and
// every one ended in doubt is a failed run too (500, not stamped).
// Heartbeat row: migration 894, applied right after this code deploys.

import { defineCron } from '@/lib/define-cron'
import { ensureHireFeeRows, chargeDueHireFees } from '@/lib/host-hire-fee-run'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const CRON_NAME = 'host-hire-fees'
const BUDGET_MS = 240_000

export const GET = defineCron({ heartbeat: 'host-hire-fees' }, async ({ db }) => {
  const started = Date.now()
  // A failure keeping the rows must not stop the charges already due, nor the
  // in-doubt and Pay now reconciliation: log it, charge, and fail at the end.
  let rows = null
  try {
    rows = await ensureHireFeeRows(db, { nowMs: started })
  } catch (err) {
    logError(CRON_NAME, 'could not keep the fee rows', { code: err?.code ?? err?.name ?? 'threw' })
  }

  let charges
  try {
    charges = await chargeDueHireFees(db, { nowMs: Date.now(), budgetMs: BUDGET_MS - (Date.now() - started) })
  } catch (err) {
    logError(CRON_NAME, 'could not read the due fees', { code: err?.code ?? err?.name ?? 'threw' })
    return { ok: false, body: { error: 'Could not read due fees' } }
  }

  if (!rows) return { ok: false, body: { ...charges, error: 'Could not keep the fee rows' } }
  // Every due fee in doubt is an outage (Stripe unreachable, a broken key), not
  // a quiet hour: answer failure so the heartbeat goes stale and someone looks.
  if (charges.due > 0 && charges.in_doubt === charges.due) {
    logError(CRON_NAME, 'every due fee ended in doubt', { due: charges.due })
    return { ok: false, body: { ...rows, ...charges, error: 'Every due fee ended in doubt' } }
  }
  const outcome = { ...rows, ...charges }
  return { outcome, body: outcome }
})
