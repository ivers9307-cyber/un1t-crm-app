// HATCHPIPE.2 — what un1t.online says a contact owes and has paid, per studio.
// Server component, display only: the data comes from loadUn1tBilling()
// (src/lib/contact-un1t-billing.js), which has already checked the viewer may
// see each studio. Renders nothing when there is no studio to show.

import { Card, Tag } from '@/components/ui'
import { formatDate, formatMoney } from './format'
import { Notice } from './profile-ui'
import { zoneForStudio } from '@/lib/record-time'
import { amountNote, overdueAmountKind } from '@/components/command-centre-arrears'

const MAX_TRANSACTIONS = 10

const INVOICE_CHIP = {
  paid: { tone: 'mint', text: 'Paid' },
  open: { tone: 'rose', text: 'Open' },
  void: { tone: 'neutral', text: 'Void' },
}

function invoiceChip(inv) {
  const known = INVOICE_CHIP[inv.status]
  if (known) return known
  // An unrecognised status is shown as un1t.online spelt it, never guessed at.
  return { tone: 'neutral', text: inv.rawStatus || 'Unknown' }
}

// One band per overdue subscription, each with its own amount.
function OverdueBand({ pastDue, zone }) {
  // formatMoney defaults a missing currency to €, so an amount with no currency
  // is as unreported as one with no amount. A known foreign-currency amount is
  // shown as it is, flagged as outside the EUR figures.
  const kind = overdueAmountKind(pastDue)
  const amount = kind === 'unreported'
    ? null
    : `${formatMoney(pastDue.amountCents, pastDue.currency)}${kind === 'not_eur' ? ` (${amountNote(true)})` : ''}`
  const since = formatDate(pastDue.since, zone)
  return (
    <Notice data-overdue="">
      <div className="font-medium">{since ? `Payment overdue since ${since}` : 'Payment overdue'}</div>
      <div>{amount || 'amount not reported by un1t.online'}</div>
    </Notice>
  )
}

// CONTACTDATES.1 — `zone` is the studio's zone: every day here is on its clock.
export function StudioBlock({ studio, zone = null }) {
  const { locationName, subscriptions = [], transactions = [], invoices = [], pastDues = [] } = studio
  const shownTransactions = transactions.slice(0, MAX_TRANSACTIONS)
  return (
    <div className="space-y-3">
      <div className="text-sm font-semibold text-un1t-text">{locationName}</div>

      {pastDues.map((p, i) => <OverdueBand key={`due-${i}`} pastDue={p} zone={zone} />)}

      {subscriptions.length > 0 && (
        <ul className="space-y-2">
          {subscriptions.map((s, i) => (
            <li key={`sub-${i}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm">
              <span className="min-w-0 truncate text-un1t-text">{s.productTitle || 'Subscription'}</span>
              <span className="text-un1t-subtle">
                {[s.status, formatMoney(s.priceCents, s.currency), s.interval].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}

      {shownTransactions.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No payments recorded</p>
      ) : (
        <ul className="space-y-2">
          {shownTransactions.map((t, i) => (
            <li key={`tx-${i}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm">
              <div className="min-w-0">
                <span className="text-un1t-text">{t.productTitle || 'Payment'}</span>
                <span className="ml-1.5 text-un1t-subtle">{formatDate(t.at, zone)}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {t.refunded && <Tag tone="apricot">Refunded</Tag>}
                <span className="font-medium tabular-nums text-un1t-text">{formatMoney(t.amountCents, t.currency) || '—'}</span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {invoices.length > 0 && (
        <ul className="space-y-2 border-t border-un1t-border pt-3">
          {invoices.map((inv, i) => {
            const chip = invoiceChip(inv)
            return (
              <li key={`inv-${i}`} className="flex items-center justify-between gap-2 text-sm text-un1t-subtle">
                <span>Invoice {formatDate(inv.at, zone) || ''}</span>
                <div className="flex items-center gap-1.5">
                  <span>{formatMoney(inv.amountCents, inv.currency) || '—'}</span>
                  <Tag tone={chip.tone}>{chip.text}</Tag>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// `zones` is location id → zone; `timezone` the contact's home studio zone.
export default function Un1tPaymentsCard({ studios, zones = null, timezone = null }) {
  if (!Array.isArray(studios) || studios.length === 0) return null
  return (
    <Card title="Payments on un1t.online">
      <div className="space-y-4">
      {studios.map((s) => <StudioBlock key={s.locationId} studio={s} zone={zoneForStudio(zones, s.locationId, timezone)} />)}
      </div>
    </Card>
  )
}
