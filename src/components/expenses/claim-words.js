import { expenseClaimLifecycle } from '@shared/accountant-queue-lifecycle'

// EXPENSELIFE.1 — the badge is the server's honest `lifecycle`
// (shared/accountant-queue-lifecycle.js): approval parks the claim at
// awaiting_accountant_review forever, so the label is derived from the
// per-item invoices_queue rows ("Approved, queued for accountant" →
// "Sent to Xero" → "Paid", or "Approved, rejected by accountant").
// A payload without one (stale server) falls back to the status-only
// derivation, which never over-claims.
export function resolveLifecycle(claim) {
  return claim?.lifecycle?.label
    ? claim.lifecycle
    : expenseClaimLifecycle({ status: claim?.status, xero_synced_at: claim?.xero_synced_at })
}

/** '2026-11-01' → 'November 2026'. A calendar date, so read as UTC and never moved. */
export function formatPeriod(periodStart) {
  try {
    return new Date(`${periodStart}T00:00:00Z`).toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  } catch { return periodStart }
}

/** '2026-11-04' → '4 Nov 2026', the same way. */
export function formatItemDate(date) {
  const d = new Date(`${date}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export const euro = (n) => `€${Number(n).toFixed(2)}`
