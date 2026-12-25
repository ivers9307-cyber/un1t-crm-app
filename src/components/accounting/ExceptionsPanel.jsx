// RCOV.P2 — the Exceptions tab: the 2026-07-03 receipt-pipeline audit
// findings as live sections (F2 VAT mismatches, F3 aging drafts,
// F5 doc-less bills, F4 receiptless-expected) plus stuck queue rows.
// Sections render only when non-empty; a clean pipeline shows one
// empty state.
'use client'

import { useCallback, useEffect, useState } from 'react'
import { EmptyState, Loading, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import RecordTable from '@/components/requests/RecordTable'
import ReadProblem from '@/components/money/ReadProblem'
import { readProblem } from '@/components/money/answers'

const eur = (n) =>
  n == null
    ? null
    : new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0)

const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IE') : null)
const state = (code) => (code || '').replaceAll('_', ' ') || null

function XeroLink({ url }) {
  if (!url) return null
  return (
    <a href={url} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center whitespace-nowrap md:min-h-0`}>
      Open in Xero
    </a>
  )
}

function Section({ title, tone, intro, rows, columns }) {
  if (!rows || rows.length === 0) return null
  return (
    <section className="space-y-2">
      <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-un1t-text">{title} <Tag tone={tone}>{rows.length}</Tag></h2>
      <p className="max-w-prose text-sm text-un1t-subtle">{intro}</p>
      <RecordTable rows={rows} rowKey={(r) => r.id} columns={columns} />
    </section>
  )
}

const NAME = { key: 'name', header: 'Invoice', lead: true, render: (r) => r.subject || r.id }
const BILL = { key: 'bill', header: 'Bill number', render: (r) => r.xero_bill_number || null }
const SENT = { key: 'sent', header: 'Forwarded', render: (r) => day(r.forwarded_at) }
const STATE = { key: 'state', header: 'Status', render: (r) => state(r.status) }
const OPEN = { key: 'open', header: <span className="sr-only">Link</span>, bare: true, render: (r) => (r.xero_deep_link_url ? <XeroLink url={r.xero_deep_link_url} /> : null) }

export default function ExceptionsPanel() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/accounting/exceptions')
      const json = await res.json()
      if (!json.success) setError(json.error || 'Could not load the exceptions. Try again.')
      else setData(json.data)
    } catch (e) {
      setError(readProblem(e, 'the exceptions'))
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (error) return <ReadProblem title="The exceptions could not be loaded" onRetry={load}>{error}</ReadProblem>
  if (!data) return <Loading />

  const total =
    data.vatMismatches.length + data.agingDrafts.length + data.unattached.length +
    data.receiptless.length + data.stuckRows.length

  if (total === 0) {
    return <EmptyState title="No exceptions" description="Nothing needs your attention here." />
  }

  return (
    <div className="space-y-8">
      <Section
        title="VAT in Xero does not match the receipt"
        tone="rose"
        intro="The VAT Xero derived from the account's default rate differs from what the receipt shows. Fix the line's tax rate on the bill (or the account default) before the VAT return."
        rows={data.vatMismatches}
        columns={[
          NAME,
          { key: 'xero', header: 'Xero tax', align: 'right', render: (r) => eur(r.xero_total_tax) },
          { key: 'receipt', header: 'Receipt tax', align: 'right', render: (r) => eur(r.ocr_tax) },
          SENT, OPEN,
        ]}
      />
      <Section
        title="Draft bills waiting in Xero"
        tone="apricot"
        intro="Drafts are excluded from VAT returns and can't be matched to bank lines until approved in Xero."
        rows={data.agingDrafts}
        columns={[NAME, BILL, SENT, { key: 'checked', header: 'Status checked', render: (r) => day(r.xero_bill_status_synced_at) }, OPEN]}
      />
      <Section
        title="Bills missing their document"
        tone="rose"
        intro="The bill exists in Xero but the source file never attached. Try again from the invoices inbox so the document travels with the bill."
        rows={data.unattached}
        columns={[
          NAME, BILL,
          { key: 'error', header: 'Error', render: (r) => (r.xero_error ? <span className="text-un1t-subtle" title={r.xero_error}>{r.xero_error.slice(0, 120)}{r.xero_error.length > 120 ? '…' : ''}</span> : null) },
          OPEN,
        ]}
      />
      <Section
        title="Expenses with no receipt expected"
        tone="neutral"
        intro="Mileage and cash expenses. Listed so they are not read as missing receipts."
        rows={data.receiptless}
        columns={[{ ...NAME, header: 'Expense' }, STATE, SENT]}
      />
      <Section
        title="In the queue for more than 7 days"
        tone="apricot"
        intro="Still working through review. Worth a look if anything has been sitting a while."
        rows={data.stuckRows}
        columns={[{ ...NAME, header: 'Item' }, STATE, { key: 'received', header: 'Received', render: (r) => day(r.received_at) }]}
      />
    </div>
  )
}
