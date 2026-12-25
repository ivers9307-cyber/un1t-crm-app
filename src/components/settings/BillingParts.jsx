// The tables and figures of Billing & usage. Every list or count that could not
// be read says so in words, never 0 or "none yet".
import { Card, Stat, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import { METERS } from '@shared/plans'

const LEDGER_KINDS = {
  topup: { label: 'Top-up', tone: 'mint' },
  draw: { label: 'Draw', tone: 'neutral' },
  adjustment: { label: 'Adjustment', tone: 'apricot' },
  expiry_reset: { label: 'Expiry', tone: 'neutral' },
}
const INVOICE_STATES = {
  pending: { label: 'Pending', tone: 'apricot' },
  paid: { label: 'Paid', tone: 'mint' },
  expired: { label: 'Expired', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'rose' },
}
const StateTag = ({ of, value }) => <Tag tone={of[value]?.tone || 'neutral'}>{of[value]?.label || value}</Tag>

/** What one studio pays for: its plan, since when, and any add-ons. */
export function PlanCard({ plan, euro, dateLabel }) {
  return (
    <FormSection title="Plan">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <Stat label={`${euro(plan.price_cents)}/month`} value={plan.tier_name} />
        <p className="text-sm text-un1t-subtle">Since {dateLabel(plan.effective_from)}</p>
      </div>
      {plan.addons.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {plan.addons.map((addon) => (
            <Tag key={addon.slug} tone="plum">{addon.name} · {euro(addon.price_cents)}/mo</Tag>
          ))}
        </div>
      )}
    </FormSection>
  )
}

/** Month to date against what the plan includes. `unread` names what failed. */
export function UsageCard({ meters, unread }) {
  const notRead = (key) => (key === 'ai_message' ? unread.ai : unread.rollups)
  return (
    <FormSection title="Usage this month">
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3">
        {Object.entries(METERS).map(([key, meta]) => {
          const m = meters[key] || { used: 0, allowance: 0, over: 0 }
          const missing = notRead(key)
          return (
            <Stat
              key={key}
              label={meta.label}
              value={missing ? null : m.used.toLocaleString()}
              hint={(
                <>
                  {missing && 'Could not be read. '}
                  {m.allowance.toLocaleString()} included
                  {!missing && m.over > 0 && <span className="font-medium text-un1t-danger"> +{m.over.toLocaleString()} over</span>}
                </>
              )}
            />
          )
        })}
      </div>
      <p className="text-sm text-un1t-subtle">WhatsApp and email totals refresh nightly; AI messages are live.</p>
    </FormSection>
  )
}

/** The last 20 movements on a wallet. */
export function WalletLedger({ entries, unread, euro, dayLabel }) {
  if (unread) return <NoteStrip>The wallet activity could not be read, so none is shown. Reload the page to try again.</NoteStrip>
  if (entries.length === 0) return <p className="text-sm text-un1t-subtle">No wallet activity yet.</p>
  const columns = [
    { key: 'date', header: 'Date', render: (e) => dayLabel(e.created_at) },
    { key: 'type', header: 'Type', render: (e) => <StateTag of={LEDGER_KINDS} value={e.kind} /> },
    {
      key: 'detail',
      header: 'Detail',
      render: (e) => (e.meter
        ? `${METERS[e.meter]?.label || e.meter}${e.qty != null ? ` × ${Number(e.qty).toLocaleString()}` : ''}`
        : e.note || '—'),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (e) => <span className="font-medium">{e.amount_cents > 0 ? '+' : ''}{euro(e.amount_cents)}</span>,
    },
    { key: 'balance', header: 'Balance', align: 'right', render: (e) => euro(e.balance_after_cents) },
  ]
  return <RecordTable columns={columns} rows={entries} rowKey={(e) => e.id} />
}

/** Wallet top-up invoices across the organisation, newest first. */
export function InvoiceTable({ invoices, euro, dayLabel }) {
  if (invoices.length === 0) {
    return (
      <Card>
        <p className="text-sm text-un1t-subtle">
          No invoices yet. Wallet top-up invoices appear here as soon as you make one;
          subscription invoices follow when plan billing goes live.
        </p>
      </Card>
    )
  }
  const columns = [
    { key: 'number', header: 'Number', lead: true, render: (i) => <span className="font-medium md:whitespace-nowrap">{i.number}</span> },
    { key: 'date', header: 'Date', render: (i) => dayLabel(i.created_at) },
    { key: 'location', header: 'Location', render: (i) => i.location_name },
    { key: 'total', header: 'Total', align: 'right', render: (i) => euro(i.total_cents) },
    { key: 'status', header: 'Status', render: (i) => <StateTag of={INVOICE_STATES} value={i.status} /> },
  ]
  return (
    <>
      <RecordTable columns={columns} rows={invoices} rowKey={(i) => i.id} />
      <p className="max-w-prose text-sm text-un1t-subtle">
        Wallet top-up invoices (VAT invoiced at the point of top-up). Subscription
        invoices will appear here when plan billing goes live.
      </p>
    </>
  )
}
