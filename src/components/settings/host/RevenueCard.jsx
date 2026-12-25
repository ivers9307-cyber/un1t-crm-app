'use client'

// What a host's events have taken (EVENTS-HOST.8), as the server counted it.
// Figures that could not be read say so: they are never drawn as no sales.
import { useState, useEffect, useCallback } from 'react'
import { Loading, Stat } from '@/components/ui'
import FormSection from '@/components/FormSection'
import LoadProblem from '@/components/maintenance/LoadProblem'
import RecordTable from '@/components/requests/RecordTable'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { fmtEuro } from './values'
import { read } from './requests'

// Read apart from the host: a slow count must not hold up the page, and a
// failure stops nothing else.
export function useHostRevenue(hostId) {
  const [state, setState] = useState({ status: 'loading', revenue: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    setState({ status: 'loading', revenue: null })
    read(`/api/hosts/${hostId}/revenue`)
      .then((revenue) => { if (alive) setState(revenue?.totals ? { status: 'ok', revenue } : { status: 'unread', revenue: null }) })
      .catch(() => { if (alive) setState({ status: 'unread', revenue: null }) })
    return () => { alive = false }
  }, [hostId, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...state, retry }
}

export default function RevenueCard({ status, revenue, retry }) {
  if (status === 'loading') return <FormSection title="Revenue"><Loading inline label="Loading revenue…" /></FormSection>
  if (status === 'unread') {
    return (
      <FormSection title="Revenue">
        <LoadProblem what="This host's ticket sales could not be loaded, so no figures are shown." onRetry={retry} />
      </FormSection>
    )
  }
  const { totals, currency } = revenue
  if (totals.paidCount === 0) {
    return <FormSection title="Revenue"><p className="text-sm text-un1t-subtle">No ticket sales yet.</p></FormSection>
  }

  const money = (cents) => fmtEuro(cents, currency)
  const columns = [
    { key: 'name', header: 'Event', lead: true, render: (e) => e.name },
    { key: 'paid', header: 'Tickets', align: 'right', render: (e) => e.paidCount },
    { key: 'gross', header: 'Gross', align: 'right', render: (e) => money(e.gross_cents) },
    { key: 'fee', header: 'Fee', align: 'right', render: (e) => money(e.fee_cents) },
    { key: 'net', header: 'Net to host', align: 'right', render: (e) => money(e.net_to_host_cents) },
  ]
  return (
    <FormSection title="Revenue">
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 min-[420px]:grid-cols-2 sm:grid-cols-3">
        <Stat label="Gross collected" value={money(totals.gross_cents)} />
        <Stat label={`${PLATFORM_NAME} booking fees`} value={money(totals.fee_cents)} />
        <Stat label="Net to host" value={money(totals.net_to_host_cents)} />
        <Stat label="Refunded" value={money(totals.refunded_cents)} />
        {/* STRIPEDISPUTE.1: held or kept by Stripe after a card dispute; only when there is some. */}
        {totals.disputed_cents > 0 && <Stat label="Disputed" value={money(totals.disputed_cents)} />}
      </div>
      <p className="text-sm text-un1t-subtle">
        {totals.paidCount} paid {totals.paidCount === 1 ? 'ticket' : 'tickets'}
        {' · '}net collected after refunds{totals.disputed_cents > 0 ? ' and disputes' : ''} {money(totals.net_collected_cents)}
      </p>
      {revenue.perEvent.length > 0 && <RecordTable columns={columns} rows={revenue.perEvent} rowKey={(e) => e.event_id} />}
    </FormSection>
  )
}
