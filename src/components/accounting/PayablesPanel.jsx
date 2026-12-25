// RCOV — Payables tab: aged accounts payable (who we owe, how overdue).
// Live pull from Xero on mount + manual refresh. Read-only view.
'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button, EmptyState, Loading, Stat, Tag } from '@/components/ui'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import RecordTable from '@/components/requests/RecordTable'
import ReadProblem from '@/components/money/ReadProblem'
import { readProblem } from '@/components/money/answers'

const eur = (n) =>
  new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0)

const BUCKET_COLS = [
  { key: 'not_due', label: 'Not due' },
  { key: 'd1_30', label: '1 to 30 days' },
  { key: 'd31_60', label: '31 to 60 days' },
  { key: 'd61_90', label: '61 to 90 days' },
  { key: 'd90_plus', label: 'Over 90 days' },
]

// How overdue the oldest bill is.
function OverdueTag({ days }) {
  if (days === null || days <= 0) return <Tag tone="neutral">Not due</Tag>
  return <Tag tone={days > 30 ? 'rose' : 'apricot'}>{days} day{days === 1 ? '' : 's'} overdue</Tag>
}

export default function PayablesPanel() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/accounting/payables')
      const json = await res.json()
      if (!json.success) { setError(json.error || 'Could not load the bills. Try again.'); return }
      setData(json.data)
    } catch (e) {
      setError(readProblem(e, 'the bills'))
    }
  }, [])

  useEffect(() => { load() }, [load])

  const refresh = async () => {
    setBusy(true)
    await load()
    setBusy(false)
  }

  if (!data && !error) return <Loading />

  if (!data) return <ReadProblem title="The bills could not be loaded" onRetry={refresh} busy={busy}>{error}</ReadProblem>

  const t = data.totals || {}

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Overdue" value={eur(t.overdue)} danger={t.overdue > 0} />
        <Stat label="Over 90 days overdue" value={eur(t.d90_plus)} danger={t.d90_plus > 0} />
        <Stat label="Total owed" value={eur(t.total)} />
        <Stat label="Suppliers" value={data.supplierCount ?? 0} hint={`${t.billCount ?? 0} bill${t.billCount === 1 ? '' : 's'}`} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-un1t-subtle">
          Unpaid supplier bills in Xero for this location, as at {data.asOf || 'an unknown date'}. Most overdue first.
        </p>
        <Button variant="secondary" className={TOUCH} onClick={refresh} loading={busy}>{busy ? 'Refreshing…' : 'Refresh'}</Button>
      </div>

      {error ? <Notice role="alert">These figures were not refreshed. {error}</Notice> : null}

      {(data.suppliers || []).length === 0 ? (
        <EmptyState title="Nothing owed" description="No unpaid supplier bills in Xero for this location." />
      ) : (
        <RecordTable
          rows={data.suppliers}
          rowKey={(r) => r.contactId || r.contactName}
          columns={[
            { key: 'supplier', header: 'Supplier', lead: true, render: (r) => <span className="font-semibold">{r.contactName}</span> },
            { key: 'overdue', header: 'Oldest bill', render: (r) => <OverdueTag days={r.oldestDays} /> },
            ...BUCKET_COLS.map((c) => ({ key: c.key, header: c.label, align: 'right', render: (r) => (r.buckets[c.key] > 0 ? eur(r.buckets[c.key]) : null) })),
            { key: 'total', header: 'Owed', align: 'right', render: (r) => <span className="font-semibold">{eur(r.total)}</span> },
          ]}
        />
      )}
    </div>
  )
}
