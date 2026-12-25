'use client'

// ORDERSVIEW.1 — the owner view above the Orders list: what was taken, by
// kind and studio, what went back, and the latest refunds (a refund Revolut
// declined after it was recorded is flagged). Reads GET /api/orders/summary.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { EmptyState, Loading, Stat, Tag } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import { Notice } from '@/components/contact/profile-ui'
import RecordTable from '@/components/requests/RecordTable'
import { readProblem } from '@/components/money/answers'
import { SOURCE_LABELS, formatMoney } from './OrdersTable'

const PERIODS = [
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '365', label: 'Last 12 months', days: 365 },
  { id: 'all', label: 'All time', days: null },
]

// `children` is the list of orders: it sits under the totals, above the breakdown.
export default function OrdersSummary({ children = null }) {
  const [period, setPeriod] = useState('30')
  const [state, setState] = useState({ loading: true, data: null, error: null })

  useEffect(() => {
    let live = true
    const days = PERIODS.find((p) => p.id === period)?.days
    const params = new URLSearchParams()
    if (days) params.set('from', new Date(Date.now() - days * 86_400_000).toISOString())
    setState((s) => ({ ...s, loading: true, error: null }))
    fetch(`/api/orders/summary?${params}`)
      .then(async (r) => {
        const j = await r.json()
        if (!live) return
        if (!r.ok || j.success === false) setState({ loading: false, data: null, error: j.error || `Could not load totals (${r.status})` })
        else setState({ loading: false, data: j.data, error: null })
      })
      .catch((e) => live && setState({ loading: false, data: null, error: readProblem(e, 'the totals') }))
    return () => { live = false }
  }, [period])

  const { loading, data, error } = state
  const studioName = new Map((data?.studios || []).map((s) => [s.id, s.name]))
  const manyStudios = new Set((data?.totals || []).map((t) => t.location_id)).size > 1
  const totals = data?.totals || []
  const byCurrency = totals.reduce((acc, t) => {
    const c = (acc[t.currency] ||= { gross: 0, refunded: 0, net: 0, orders: 0 })
    c.gross += t.gross_cents; c.refunded += t.refunded_cents; c.net += t.net_cents; c.orders += t.orders
    return acc
  }, {})

  const declined = (data?.refunds || []).filter((r) => r.declined).length
  const ready = !loading && !error && data

  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-label="Order totals">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-un1t-text">Totals</h2>
          <div className="flex flex-wrap items-center gap-3">
            {ready && totals.length > 0 && (
              <a href="#orders-by-kind" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>By kind and refunds</a>
            )}
            <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period" className={INPUT}>
              {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
        </div>
        {loading && <Loading inline label="Loading totals…" />}
        {error && <Notice role="alert">{error}</Notice>}
        {ready && (
          <>
            {declined > 0 && (
              <Notice role="alert">
                {declined === 1 ? 'One refund was declined, so that customer has not been paid back.' : `${declined} refunds were declined, so those customers have not been paid back.`}{' '}
                <a href="#recent-refunds" className="font-semibold underline underline-offset-4">See recent refunds</a>
              </Notice>
            )}
            {totals.length === 0 ? <p className="text-sm text-un1t-subtle">No paid orders in this period.</p> : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {Object.entries(byCurrency).map(([cur, c]) => (
                  <div key={cur} className="contents">
                    <Stat label="Taken" value={formatMoney(c.gross, cur)} hint={`${c.orders} order${c.orders === 1 ? '' : 's'}`} />
                    <Stat label="Refunded" value={formatMoney(c.refunded, cur)} />
                    <Stat label="Kept" value={formatMoney(c.net, cur)} />
                  </div>
                ))}
              </div>
            )}
            {data.truncated && <Notice tone="apricot">Showing the latest 20,000 orders only. Pick a shorter period for exact totals.</Notice>}
          </>
        )}
      </section>

      {children}

      {ready && (
        <>
          {totals.length > 0 && (
            <section id="orders-by-kind" className="scroll-mt-4 space-y-3" aria-labelledby="orders-by-kind-title">
              <h2 id="orders-by-kind-title" className="text-lg font-bold text-un1t-text">By kind</h2>
              <RecordTable
                rows={totals}
                rowKey={(t) => `${t.location_id}|${t.source_type}|${t.currency}`}
                columns={[
                  { key: 'kind', header: 'Kind', lead: true, render: (t) => SOURCE_LABELS[t.source_type] || t.source_type },
                  ...(manyStudios ? [{ key: 'studio', header: 'Studio', render: (t) => studioName.get(t.location_id) || 'Unknown studio' }] : []),
                  { key: 'orders', header: 'Orders', align: 'right', render: (t) => t.orders },
                  { key: 'taken', header: 'Taken', align: 'right', render: (t) => formatMoney(t.gross_cents, t.currency) },
                  { key: 'refunded', header: 'Refunded', align: 'right', render: (t) => formatMoney(t.refunded_cents, t.currency) },
                  { key: 'kept', header: 'Kept', align: 'right', render: (t) => formatMoney(t.net_cents, t.currency) },
                ]}
              />
            </section>
          )}

          <section id="recent-refunds" className="scroll-mt-4 space-y-3" aria-labelledby="recent-refunds-title">
            <h2 id="recent-refunds-title" className="text-lg font-bold text-un1t-text">Recent refunds</h2>
            {data.refunds.length === 0 ? (
              <EmptyState padding="sm" title="No refunds in this period." />
            ) : (
              <ul className="divide-y divide-un1t-border border-y border-un1t-border text-sm">
                {data.refunds.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Link href={`/orders/${r.order_id}`} className={`${TEXT_LINK} max-md:inline-flex max-md:min-h-[44px] max-md:items-center`}>
                        {r.order?.contact_name || r.order?.contact_email || 'Order'}
                      </Link>
                      <span className="text-un1t-subtle"> · {SOURCE_LABELS[r.order?.source_type] || r.order?.source_type || ''}</span>
                      <div className="break-words text-un1t-subtle">{r.reason}</div>
                      {r.declined && (
                        <div className="mt-1 text-un1t-danger">Revolut declined this refund after it was recorded; the customer was not refunded.</div>
                      )}
                    </div>
                    <div className="shrink-0 space-y-1 text-right">
                      <div className="font-semibold tabular-nums text-un1t-text">{formatMoney(r.amount_cents, r.currency)}</div>
                      <RefundStatus status={r.declined ? 'declined' : r.status} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

const REFUND_STATUS = {
  completed: ['Done', 'mint'],
  requested: ['Waiting', 'apricot'],
  unknown: ['Not confirmed', 'apricot'],
  failed: ['Refused', 'rose'],
  declined: ['Declined', 'rose'],
}

function RefundStatus({ status }) {
  const [label, tone] = REFUND_STATUS[status] || [status, 'neutral']
  return <Tag tone={tone}>{label}</Tag>
}
