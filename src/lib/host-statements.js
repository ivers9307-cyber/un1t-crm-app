// Monthly host statements (HOST-PORTAL.13, HOSTEARN.1) — pure month list,
// month window and CSV builder.
//
// A statement is one month cut from the host's ledger (host-revenue.js): the
// lines and the totals both come from ONE summarizeHostLedger call, so the
// statement cannot disagree with the Earnings page. A month is a calendar
// month on the host's studio clock, and a line is in the month its money
// moved: a sale when the payment completed, a refund when it was refunded, a
// dispute when it was opened. So a payment completed in July for an entry made
// in June is a July sale, and its August refund is an August line.
//
// Cells go through csvCell (attendee-csv.js) — RFC-4180 quoting + the
// formula-injection guard, so a host or event name can never execute in Excel.

import { csvCell } from './attendee-csv.js'
import { PLATFORM_NAME } from './brand-name.js'
import { NET_BASIS } from './host-revenue.js'
import { dateKeyIn, dayStartMsIn, monthKeyIn } from '@shared/zoned-time'

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0 }
// Cents → euro decimals ("4700" → "47.00"; null/garbage → "0.00"). An amount
// is a number this module made, so it is written as it is: csvCell would put a
// quote in front of a negative one ("-10.00" starts like a formula) and the
// spreadsheet would read it as text.
const euro = (cents) => ({ amount: (num(cents) / 100).toFixed(2) })
const cell = (c) => (c && typeof c === 'object' ? c.amount : csvCell(c))
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/**
 * The months (YYYY-MM on the zone's calendar) in which any ledger line's money
 * moved, newest first. A line with no readable time is in no month.
 * @param {Array<{at?:string|null}>} lines
 * @param {string} zone
 */
export function statementMonths(lines, zone) {
  const months = new Set()
  for (const l of (lines || [])) {
    if (!l?.at || !Number.isFinite(Date.parse(l.at))) continue
    months.add(monthKeyIn(l.at, zone))
  }
  return [...months].sort().reverse()
}

/**
 * The instants a calendar month covers on the zone's clock: [startMs, endMs).
 * null for a malformed month.
 * @param {string} month  YYYY-MM
 * @param {string} zone
 */
export function monthWindow(month, zone) {
  if (!MONTH_RE.test(String(month || ''))) return null
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  const startMs = dayStartMsIn(`${month}-01`, zone)
  const endMs = dayStartMsIn(next, zone)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null
  return { startMs, endMs }
}

const TYPE_LABEL = { refund: 'Refund', dispute: 'Dispute' }

/** What the Net column means for these totals, in one sentence. */
export function netBasisNote(totals, { stripe = false } = {}) {
  if (totals?.net_basis === NET_BASIS.AFTER_FEES) {
    return 'Net is after refunds, disputes held and payment processing fees.'
  }
  const where = stripe ? ' Your Stripe dashboard has the exact fees and payouts.' : ''
  if (totals?.net_basis === NET_BASIS.PARTIAL_FEES) {
    return `Payment processing fees are recorded for ${totals.fee_known_count} of ${totals.fee_expected_count} payments. Net is before the fees on the rest.${where}`
  }
  return `Net is before payment processing fees: they are not recorded for these payments.${where}`
}

/** What a Stripe host's figures cannot see. The Earnings page says the same. */
export const STRIPE_LIMITS_NOTE = "These figures come from the bookings and refunds made here. A refund made directly in Stripe, and Stripe's own dispute fees, can differ. Your Stripe dashboard is the record of your payouts."

/**
 * Build one month's statement CSV (CRLF line endings) from a windowed summary:
 *
 *   Statement for <hostName>
 *   Month,<YYYY-MM>
 *   Time zone,<zone>
 *   <blank>
 *   Date,Event,Type,Gross ticket sales,Refunds,Disputes held,Payment processing fees,Net,Booking fee (paid by the buyer to <platform>)
 *   ...one row per ledger line, dated on the zone's calendar...
 *   <blank>
 *   Totals,,,...
 *   <blank>
 *   <what Net means>
 *   <what the figures cannot see, for a Stripe host>
 *
 * A processing fee that is not recorded is an EMPTY cell, never 0.00. The
 * booking fee column is information only: it is in no other column.
 *
 * @param {{hostName:string, month:string, zone:string, summary:{lines:object[], totals:object}, eventNameById:Record<string,string>, stripe?:boolean}} args
 * @returns {string} CSV text
 */
export function buildStatementCsv({ hostName, month, zone, summary, eventNameById, stripe = false }) {
  const names = eventNameById || {}
  const totals = summary?.totals || {}
  const rows = [
    [`Statement for ${hostName}`],
    ['Month', month],
    ['Time zone', zone],
    [],
    ['Date', 'Event', 'Type', 'Gross ticket sales', 'Refunds', 'Disputes held', 'Payment processing fees', 'Net', `Booking fee (paid by the buyer to ${PLATFORM_NAME})`],
  ]

  for (const l of (summary?.lines || [])) {
    const date = l.at && Number.isFinite(Date.parse(l.at)) ? dateKeyIn(l.at, zone) : ''
    const event = names[l.event_id] || 'Unknown event'
    if (l.type === 'sale') {
      const feeKnown = l.fee_cents !== null && l.fee_cents !== undefined
      rows.push([
        date, event, l.is_entry ? 'Sale' : 'Date change',
        euro(l.ticket_cents), '', '',
        feeKnown ? euro(l.fee_cents) : '',
        euro(l.ticket_cents - (feeKnown ? l.fee_cents : 0)),
        euro(l.booking_fee_cents),
      ])
    } else if (l.type === 'refund') {
      rows.push([date, event, TYPE_LABEL.refund, '', euro(l.refund_cents), '', '', euro(-l.refund_cents), ''])
    } else if (l.type === 'dispute') {
      rows.push([date, event, TYPE_LABEL.dispute, '', '', euro(l.dispute_cents), '', euro(-l.dispute_cents), ''])
    }
  }

  const noFeeKnown = num(totals.fee_expected_count) > 0 && num(totals.fee_known_count) === 0
  rows.push([])
  rows.push([
    'Totals', '', '',
    euro(totals.ticket_sales_cents), euro(totals.refunds_cents), euro(totals.disputes_cents),
    noFeeKnown ? '' : euro(totals.processing_fee_cents),
    euro(totals.net_cents),
    euro(totals.booking_fee_cents),
  ])
  rows.push([])
  rows.push([netBasisNote(totals, { stripe })])
  if (stripe) rows.push([STRIPE_LIMITS_NOTE])
  return rows.map((r) => r.map(cell).join(',')).join('\r\n')
}
