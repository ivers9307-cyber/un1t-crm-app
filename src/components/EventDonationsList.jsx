'use client'

// CHARITY.10 — staff view of an event's card donations: totals tiles, the
// table, the CSV hand-over, and the record-only "Mark as refunded". An
// awaiting_payment row of any age is listed as Unconfirmed with a Re-check
// (the public status route asks the provider and runs the paid side effects),
// so a manager can reconcile it against the provider dashboard. A paid row
// whose receipt failed or never went, or that has no linked contact, gets the
// same Re-check: a staff click always lands after the status route's
// single-sender minute, so it re-runs the stamp-keyed side effects. The server
// renders paid_at in the event's zone (paid_at_label), so nothing here does
// zone maths. RAFFLEDONATIONS.2 — the event's unvoided raffle sales are
// listed in the same table with a Raffle chip: never matched, no actions (a
// sale is voided on the raffle page).
import { useCallback, useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Button, ConfirmDialog, Stat, Table, Tag } from '@/components/ui'
import { formatCents } from '@/lib/charity-donations'

const STATUS_CHIP = {
  paid: { label: 'Paid', tone: 'mint' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'rose' },
  expired: { label: 'Expired', tone: 'rose' },
  awaiting_payment: { label: 'Unconfirmed', tone: 'apricot' },
}

const RECEIPT_LABEL = { sent: 'Sent', suppressed: 'Suppressed', failed: 'Failed' }

const RAFFLE_CHIP = { label: 'Raffle', tone: 'plum' }

// One table row per raffle sale, in the donation row's shape.
function raffleRow(r) {
  const how = r.channel === 'online' ? 'online' : (r.payment_method === 'cash' ? 'cash' : 'card')
  const tickets = `${r.quantity} ${r.quantity === 1 ? 'ticket' : 'tickets'}`
  return {
    id: `raffle-${r.id}`,
    kind: 'raffle',
    at: r.sold_at,
    paid_at_label: r.sold_at_label,
    donor_name: r.buyer_name,
    donor_email: r.buyer_email,
    amount_cents: r.total_cents,
    receipt_email_status: r.email_status,
    message: `${tickets} ${r.tickets_label} · ${how}${r.option_label ? ` (${r.option_label})` : ''}`,
  }
}

// Donations and raffle sales together, newest first; rows with no time last.
export function mergeRows(donations = [], raffleSales = []) {
  const rows = [
    ...donations.map((d) => ({ ...d, kind: 'donation', at: d.paid_at })),
    ...raffleSales.map(raffleRow),
  ]
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      if (!a.row.at && !b.row.at) return a.i - b.i
      if (!a.row.at) return 1
      if (!b.row.at) return -1
      return Date.parse(b.row.at) - Date.parse(a.row.at) || a.i - b.i
    })
    .map(({ row }) => row)
}

// Unconfirmed, or paid with a side effect still outstanding.
const needsRecheck = (d) => d.status === 'awaiting_payment'
  || (d.status === 'paid' && (!d.receipt_email_status || d.receipt_email_status === 'failed' || !d.contact_id))

function StatusChip({ status, raffle = false }) {
  const chip = raffle ? RAFFLE_CHIP : STATUS_CHIP[status] || { label: status }
  return <Tag tone={chip.tone}>{chip.label}</Tag>
}

export default function EventDonationsList({ raceId, canMarkRefunded = false }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [recheckingId, setRecheckingId] = useState(null)
  const [refunding, setRefunding] = useState(null) // the donation the dialog asks about

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${raceId}/donations`)
      const body = await res.json()
      if (!res.ok || !body?.success) { setError(body?.error || 'Could not load donations'); return }
      setError('')
      setData(body.data)
    } catch {
      setError('Could not load donations')
    }
  }, [raceId])

  useEffect(() => { load() }, [load])

  async function markRefunded(d) {
    setBusyId(d.id)
    try {
      const res = await fetch(`/api/events/${raceId}/donations/${d.id}/refunded`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body?.success) setError(body?.error || 'Could not mark as refunded')
      else await load()
    } catch {
      setError('Could not mark as refunded')
    } finally {
      setBusyId(null)
      setRefunding(null)
    }
  }

  // The public status route re-checks the provider for a pending row and runs
  // the paid side effects when it has settled; then the list is reloaded.
  async function recheck(d) {
    setRecheckingId(d.id)
    try {
      const res = await fetch(`/api/public/donations/${d.id}`)
      if (!res.ok) setError('Could not re-check this payment')
      else await load()
    } catch {
      setError('Could not re-check this payment')
    } finally {
      setRecheckingId(null)
    }
  }

  const currency = data?.currency || 'EUR'
  const totals = data?.totals
  const mult = data?.settings?.match_multiplier || 1
  const matchLabel = mult > 1 ? `Matched (×${mult})` : 'Matched'

  const columns = [
    { key: 'when', header: 'Paid', render: (d) => <span className="whitespace-nowrap">{d.paid_at_label || '—'}</span> },
    {
      key: 'donor', header: 'Donor',
      render: (d) => (
        <div>
          <div className="font-semibold">{d.donor_name || '—'}</div>
          <div className="text-sm text-un1t-subtle">{d.donor_email}</div>
        </div>
      ),
    },
    { key: 'amount', header: 'Amount', align: 'right', render: (d) => formatCents(d.amount_cents, d.currency || currency) },
    { key: 'matched', header: matchLabel, align: 'right', render: (d) => (d.kind !== 'raffle' && d.status === 'paid' ? formatCents(d.matched_cents, d.currency || currency) : '—') },
    { key: 'status', header: 'Status', render: (d) => <StatusChip status={d.status} raffle={d.kind === 'raffle'} /> },
    { key: 'receipt', header: 'Receipt', render: (d) => <span data-col="receipt">{RECEIPT_LABEL[d.receipt_email_status] || '—'}</span> },
    { key: 'message', header: 'Message', render: (d) => <span className="text-un1t-subtle">{d.message || ''}</span> },
    {
      key: 'actions', header: '', align: 'right',
      render: (d) => {
        if (d.kind === 'raffle') return null
        const recheckButton = needsRecheck(d) ? (
          <Button type="button" variant="secondary" size="sm" className="whitespace-nowrap max-md:min-h-[44px]" loading={recheckingId === d.id} onClick={() => recheck(d)}>
            Re-check
          </Button>
        ) : null
        const refundButton = canMarkRefunded && d.status === 'paid' ? (
          <Button type="button" variant="ghost" size="sm" className="whitespace-nowrap max-md:min-h-[44px]" loading={busyId === d.id} onClick={() => setRefunding(d)}>
            Mark as refunded
          </Button>
        ) : null
        if (!recheckButton && !refundButton) return null
        return <div className="flex justify-end gap-1">{recheckButton}{refundButton}</div>
      },
    },
  ]

  return (
    <div>
      {error && (
        <div role="alert" className="mb-4 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          {error}{!data && '. Reload the page to try again.'}
        </div>
      )}
      {totals && (
        <div className="mb-6 grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-4 xl:grid-cols-5">
          <Stat label="Raised" value={formatCents(totals.raised_cents, currency)} hint={data.settings?.name || undefined} />
          <Stat label="Donations" value={formatCents(totals.donations_cents, currency)} hint={`${totals.donation_count} paid`} />
          <Stat label="Donations matched" value={formatCents(totals.donations_matched_cents, currency)} />
          {data.settings?.include_entries && (
            <Stat label="Entries matched" value={formatCents(totals.entries_matched_cents, currency)} hint={`${formatCents(totals.entries_cents, currency)} in entries`} />
          )}
          {/* RAFFLEDONATIONS.1 — raffle money (till + online), counted in Raised, not matched. */}
          {data.settings?.has_raffle && (
            <Stat label="Raffle" value={formatCents(totals.raffle_cents, currency)} hint={`${totals.raffle_ticket_count} tickets · not matched`} />
          )}
        </div>
      )}
      <div className="mb-2 flex justify-end">
        <Button as="a" variant="secondary" size="sm" className="max-md:min-h-[44px]" icon={Download} href={`/api/events/${raceId}/donations?format=csv`}>
          Export CSV
        </Button>
      </div>
      {/* Nothing is drawn when the list could not be read: an empty table would say "none". */}
      {(data || !error) && (
        <Table
          className="overflow-x-auto"
          columns={columns}
          rows={mergeRows(data?.donations || [], data?.raffle_sales || [])}
          loading={!data && !error}
          empty="No donations yet. They appear here as soon as someone gives on the event page."
        />
      )}
      <ConfirmDialog
        open={!!refunding}
        title="Mark as refunded?"
        confirmLabel="Mark as refunded"
        danger
        busy={!!refunding && busyId === refunding.id}
        onConfirm={() => markRefunded(refunding)}
        onClose={() => setRefunding(null)}
      >
        {refunding && (
          <>
            {formatCents(refunding.amount_cents, refunding.currency)} from {refunding.donor_name || refunding.donor_email || 'this donor'}.
            {' '}Refund the card in your payment provider first; this only records it.
          </>
        )}
      </ConfirmDialog>
    </div>
  )
}
