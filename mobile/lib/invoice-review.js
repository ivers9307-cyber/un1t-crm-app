// INVOICEREVIEW.2 — pure display decisions for the contractor-invoice
// screens (invoice list, invoice detail, Approvals inbox card). No React:
// there is no RN component test runner, so every decision lives here and
// is covered by invoice-review.test.js.
//
// The server does the real work — GET /api/invoices and
// /api/invoices/[id] ship `lifecycle` (honest status from the
// invoices_queue row) and, for reviewers, `review_comparison` (the
// approval snapshot vs the live roster). These helpers only turn those
// payloads into strings and colours.

import { contractorInvoiceLifecycle } from 'shared/contractor-invoice-review'
import { DEFAULT_TZ } from 'shared/zoned-time'
import { studioDateLabel } from './studio-zone'
import { colors } from './colors.js'

// `tag` is the tone for the Tag part (components/ui/Tag).
const TONE_STYLE = {
  green: { tint: colors.accent, bg: 'bg-tone-mint', tag: 'mint', text: 'text-tone-mint-ink' },
  amber: { tint: colors.tone.apricot.ink, bg: 'bg-tone-apricot', tag: 'apricot', text: 'text-tone-apricot-ink' },
  red:   { tint: colors.danger, bg: 'bg-tone-rose', tag: 'rose',   text: 'text-tone-rose-ink' },
  slate: { tint: colors.subtle, bg: 'bg-tone-neutral', tag: 'neutral', text: 'text-un1t-subtle' },
}

const KEY_ICON = {
  submitted: 'time-outline',
  declined: 'close-circle-outline',
  revoked: 'arrow-undo-outline',
  approved_not_queued: 'alert-circle-outline',
  rejected_by_accountant: 'close-circle-outline',
  voided_in_xero: 'remove-circle-outline',
  sent_to_xero: 'paper-plane-outline',
  paid: 'cash-outline',
}

/**
 * Badge for an invoice row: { label, icon, tint, bg, text }.
 * Uses the server's `lifecycle`; a payload without one (older server)
 * falls back to the invoice-only derivation, which never over-claims.
 */
export function invoiceStatusBadge(inv) {
  const lc = inv?.lifecycle && inv.lifecycle.label
    ? inv.lifecycle
    : contractorInvoiceLifecycle({ status: inv?.status, xero_synced_at: inv?.xero_synced_at })
  const style = TONE_STYLE[lc.tone] || TONE_STYLE.slate
  return {
    label: lc.label,
    icon: KEY_ICON[lc.key] || 'checkmark-circle-outline',
    ...style,
  }
}

function euro(n) {
  return `€${Number(n).toFixed(2)}`
}

// TZ.14 (D3 = A) — the approval day on the INVOICE's studio calendar. A bare
// date carries no zone suffix.
function formatDay(iso, zone) {
  return studioDateLabel(iso, zone) || 'an unknown date'
}

function figureRows(f) {
  return [
    {
      label: 'Rostered hours',
      value: f.scheduled_hours != null ? `${f.scheduled_hours} h` : '—',
      sub: f.shift_count != null ? `${f.shift_count} shifts` : null,
    },
    {
      label: 'Hourly rate',
      value: f.hourly_rate != null ? `${euro(f.hourly_rate)}/h` : 'Not set on profile',
      warn: f.hourly_rate == null,
    },
    {
      label: 'Rostered amount',
      value: f.estimated_cost != null ? euro(f.estimated_cost) : '—',
      emphasize: true,
    },
  ]
}

function verdictTone(cmp) {
  if (!cmp || cmp.verdict === 'unknown') return 'slate'
  if (cmp.verdict === 'matches') return 'green'
  return cmp.significant ? 'red' : 'amber'
}

/**
 * Turn `data.review_comparison` into a render model, or null when the
 * viewer isn't a reviewer / nothing is computable.
 *
 * {
 *   heading,                 // "Roster vs invoice" | "... as approved on 2 Sep 2026"
 *   rows: [{label, value, sub?, warn?, emphasize?}],
 *   invoiced,                // "€800.00"
 *   verdict: { summary, tone, tint, bg, text },
 *   note,                    // legacy approval with no snapshot, else null
 *   current: null | { heading, rows, summary },
 * }
 *
 * `zone` (TZ.14): the invoice studio's timezone, from the staff session's
 * locations (useLocationZone(data.location_id)); Europe/Dublin when absent.
 */
export function reviewComparisonView(data, zone = DEFAULT_TZ) {
  const rc = data?.review_comparison
  if (!rc || !rc.primary) return null
  const { primary, current } = rc
  const tone = verdictTone(primary.comparison)
  return {
    heading: primary.source === 'snapshot'
      ? `Roster vs invoice, as approved on ${formatDay(primary.as_of, zone)}`
      : 'Roster vs invoice',
    rows: figureRows(primary),
    invoiced: euro(data.invoice_amount),
    verdict: { summary: primary.summary, tone, ...TONE_STYLE[tone] },
    note: rc.snapshot_missing
      ? 'Approved before snapshots were saved, so this is the current roster.'
      : null,
    current: current
      ? { heading: 'Current roster (changed since approval)', rows: figureRows(current), summary: current.summary }
      : null,
  }
}

/**
 * D4 UINITS.1 (found planning A3) — what to say when the roster comparison
 * could not be read. GET /api/invoices/[id] sets `roster_unavailable` when
 * the live roster read failed; with no approval snapshot there is then no
 * `review_comparison` at all, and the phone showed nothing. Same rule and
 * words as the web's RosterCheckNotes (InvoicesManager.jsx): only a
 * 'submitted' invoice can be approved, so only it is told to refresh first
 * (the approve route also refuses until the read works).
 *
 * @returns {string|null}
 */
export function rosterUnreadableNotice(data) {
  if (!data?.roster_unavailable || data.review_comparison) return null
  return data.status === 'submitted'
    ? 'Could not read the roster for this period, so there is no schedule comparison. Refresh before approving.'
    : "Couldn't read the roster for this period."
}
