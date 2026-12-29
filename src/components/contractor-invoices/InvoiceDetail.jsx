'use client'

// One contractor invoice, opened beside the list: its figures against the
// roster, the PDF, its history, and the decision at the foot.

import { useState, useEffect, useCallback } from 'react'
import { AlertTriangle, ExternalLink } from 'lucide-react'
import { periodLabel } from '@/lib/contractor-invoices'
import { Button, EmptyState, Field, Loading, SidePanel } from '@/components/ui'
import { startingRejectReason } from '@/lib/contractor-invoice-words'
import { INPUT } from '../field-classes'
import { CARD_LINK, CARD_NOTE, PANEL_BUTTONS } from '../approvals/card-styles'
import { RosterCheckNotes } from '../RosterCheckNotes'
import InvoiceStatus from './InvoiceStatus'
import ReviewComparison from './ReviewComparison'
import InvoiceTimeline from './InvoiceTimeline'
import { timeAgo } from './dates'

const getJson = (url) => fetch(url, { cache: 'no-store' }).then((r) => r.json())

export default function InvoiceDetail({ invoiceId, reviewerMode, zone = null, onClose, onChanged }) {
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [pdf, setPdf] = useState({ loading: true, url: null })
  const [actionState, setActionState] = useState('idle') // idle | confirming-decline | confirming-revoke | working
  const [reason, setReason] = useState('')
  const [error, setError] = useState(null)
  const [warnings, setWarnings] = useState([])

  const loadPdf = useCallback(async () => {
    setPdf({ loading: true, url: null })
    const answer = await getJson(`/api/invoices/${invoiceId}/pdf`).catch(() => null)
    setPdf({ loading: false, url: answer?.success ? answer.url : null })
  }, [invoiceId])

  // Never throws: a decision that went through must not read as failed because
  // the read after it did.
  const load = useCallback(async () => {
    setData(null)
    setLoadError(null)
    const [answer] = await Promise.all([
      getJson(`/api/invoices/${invoiceId}`).catch(() => ({ error: 'Check your connection and try again.' })),
      loadPdf(),
    ])
    if (answer?.success) setData(answer.data)
    else setLoadError(answer?.error || 'Something went wrong.')
  }, [invoiceId, loadPdf])
  useEffect(() => { load() }, [load])

  // 'approve' sends it on to accounts; 'already-paid' ends here, with no bill.
  async function approve(path = 'approve') {
    setActionState(path === 'approve' ? 'working' : 'working-paid')
    setError(null)
    setWarnings([])
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/${path}`, { method: 'POST' })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error || `That did not go through (${res.status})`)
      if (j.warnings?.length) setWarnings(j.warnings)
      onChanged?.()
      await load()
    } catch (e) {
      setError(e.message || 'That did not go through')
    } finally {
      setActionState('idle')
    }
  }

  async function revoke() {
    setActionState('working')
    setError(null)
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/revoke`, { method: 'POST' })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error || `Revoke failed (${res.status})`)
      onChanged?.()
      await load()
    } catch (e) {
      setError(e.message || 'Revoke failed')
    } finally {
      setActionState('idle')
    }
  }

  async function decline() {
    if (!reason.trim()) {
      setError('Please enter a reason for the contractor.')
      return
    }
    setActionState('working')
    setError(null)
    setWarnings([])
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/decline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error || `Decline failed (${res.status})`)
      if (j.warnings?.length) setWarnings(j.warnings)
      setReason('')
      setActionState('idle')
      onChanged?.()
      await load()
    } catch (e) {
      setError(e.message || 'Decline failed')
      setActionState('confirming-decline')
    }
  }

  const working = actionState === 'working' || actionState === 'working-paid'
  const comparison = data?.review_comparison?.primary?.comparison
  const canDecide = reviewerMode && data?.status === 'submitted'
  // Contractor self-revoke: only the owner of the invoice while it's still
  // pending review.
  const canRevoke = !reviewerMode && data?.status === 'submitted' && data.viewer_role === 'self'

  let footer = null
  if (canDecide && (actionState === 'confirming-paid' || actionState === 'working-paid')) {
    footer = (
      <div className="space-y-3 border-t border-un1t-border pt-4">
        <p className="text-sm text-un1t-text">
          Mark this invoice as already paid? The contractor is told it is approved. Nothing goes to
          accounts or Xero, and this cannot be undone here.
        </p>
        <div className={PANEL_BUTTONS}>
          <Button type="button" variant="secondary" disabled={working} onClick={() => setActionState('idle')}>Cancel</Button>
          <Button type="button" loading={working} onClick={() => approve('already-paid')}>Yes, already paid</Button>
        </div>
      </div>
    )
  } else if (canDecide && (actionState === 'confirming-decline' || (working && reason.trim()))) {
    footer = (
      <div className="space-y-3 border-t border-un1t-border pt-4">
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        <Field id="invoice-decline-reason" label="Reason for decline (sent to contractor)">
          {(p) => (
            <textarea
              {...p}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
              maxLength={1000}
              disabled={working}
              placeholder="e.g. Hours don't match scheduled shifts. Please re-issue with the corrected total."
              className={`w-full ${INPUT}`}
            />
          )}
        </Field>
        <div className={PANEL_BUTTONS}>
          <Button type="button" variant="secondary" disabled={working} onClick={() => { setActionState('idle'); setReason(''); setError(null) }}>Cancel</Button>
          <Button type="button" variant="danger" loading={working} disabled={!reason.trim()} onClick={decline}>Send decline</Button>
        </div>
      </div>
    )
  } else if (canDecide) {
    footer = (
      <div className="space-y-3 border-t border-un1t-border pt-4">
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" disabled={working} onClick={() => { setError(null); setReason((r) => r || startingRejectReason(comparison)); setActionState('confirming-decline') }}>Decline</Button>
          <Button type="button" className="flex-1" loading={working} onClick={() => approve()}>{working ? 'Approving…' : 'Approve & forward to Xero'}</Button>
        </div>
        <Button type="button" variant="ghost" className="w-full" disabled={working} onClick={() => { setError(null); setActionState('confirming-paid') }}>
          Already paid
        </Button>
      </div>
    )
  } else if (canRevoke) {
    footer = (
      <div className="space-y-3 border-t border-un1t-border pt-4">
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        {actionState === 'idle' ? (
          <Button type="button" variant="secondary" className="w-full" onClick={() => setActionState('confirming-revoke')} title="Pull this submission back so you can resubmit">
            Revoke this submission
          </Button>
        ) : (
          <>
            <p className="text-sm text-un1t-text">
              Revoke this submission? It stays in your history (and the approver&apos;s audit
              trail) but is no longer in the review queue. You can submit a fresh invoice
              for the same month afterwards.
            </p>
            <div className={PANEL_BUTTONS}>
              <Button type="button" variant="secondary" disabled={working} onClick={() => { setActionState('idle'); setError(null) }}>Cancel</Button>
              <Button type="button" loading={working} onClick={revoke}>Yes, revoke</Button>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <SidePanel
      open
      onClose={onClose}
      size="lg"
      className="lg:max-w-2xl"
      title={data ? `${data.contractor?.full_name || 'Contractor'} · ${periodLabel(data.period_start)}` : 'Invoice'}
      dismissOnBackdrop={!reason.trim()}
      footer={footer}
    >
      {loadError ? (
        <div role="alert">
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="The invoice did not load"
            description={loadError}
            action={<Button type="button" variant="secondary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : !data ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-[30px] font-bold leading-none tabular-nums text-un1t-text">€{Number(data.invoice_amount).toFixed(2)}</span>
              <InvoiceStatus status={data.status} lifecycle={data.lifecycle} />
            </div>
            <p className="text-sm text-un1t-subtle">
              {data.location?.name}
              {data.invoice_number && <>{data.location?.name && ' · '}Ref {data.invoice_number}</>}
            </p>
            {data.status === 'approved' && (
              <p className="text-sm text-un1t-subtle">
                Approved {timeAgo(data.approved_at)}
                {data.reviewer?.full_name ? ` by ${data.reviewer.full_name}` : ''}.
                {data.already_paid_at && ' Already paid outside the CRM, so no bill was sent to Xero.'}
                {data.xero_synced_at && ' Forwarded to Xero.'}
              </p>
            )}
            {data.status === 'declined' && data.decline_reason && (
              <div className={CARD_NOTE.bad}><strong>Reason:</strong> {data.decline_reason}</div>
            )}
            {data.status === 'declined' && data.viewer_role === 'self' && (
              <p className="text-sm text-un1t-subtle">Close this and use the form on this page to send a corrected invoice for the same month.</p>
            )}
            {data.status === 'revoked' && (
              <p className="text-sm text-un1t-subtle">
                {data.viewer_role === 'self' ? 'You withdrew this' : 'Revoked by the contractor'} {timeAgo(data.revoked_at)}.
                A fresh submission can be made for the same period.
              </p>
            )}
          </div>

          {warnings.length > 0 && (
            <div role="status" className={CARD_NOTE.warn}>{warnings.map((w, i) => <p key={i}>{w}</p>)}</div>
          )}

          {/* Computed comparison: REVIEWER ONLY. Schedule-vs-invoice exposes the
              company's estimated cost (rate × hours), which is commercially
              sensitive and not for the contractor's eyes. The API also strips
              this block for self-views as a defence-in-depth. */}
          {reviewerMode && data.review_comparison && (
            <ReviewComparison comparison={data.review_comparison} invoiced={Number(data.invoice_amount)} zone={zone} />
          )}
          {reviewerMode && data.rate_note && <p className={CARD_NOTE.warn}>{data.rate_note}</p>}
          {reviewerMode && <RosterCheckNotes data={data} />}

          {data.notes && (
            <section>
              <h3 className="mb-1 text-base font-semibold text-un1t-text">Contractor notes</h3>
              <p className="whitespace-pre-wrap break-words text-sm text-un1t-text">{data.notes}</p>
            </section>
          )}

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-un1t-text">Document</h3>
              {pdf.url && (
                <a href={pdf.url} target="_blank" rel="noreferrer" className={`gap-1 text-sm ${CARD_LINK}`}>
                  Open in new tab <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>
            {pdf.url ? (
              <iframe src={pdf.url} title="Invoice attachment" className="h-[420px] w-full rounded-lg border border-un1t-border bg-un1t-bg" />
            ) : pdf.loading ? (
              <Loading size="sm" />
            ) : (
              <div className={`flex flex-wrap items-center justify-between gap-3 ${CARD_NOTE.bad}`}>
                <span>The document could not be opened.</span>
                <Button type="button" size="sm" variant="secondary" onClick={loadPdf}>Try again</Button>
              </div>
            )}
          </section>

          {/* Visible to everyone, useful both for the contractor and for the
              approver. */}
          <InvoiceTimeline data={data} zone={zone} />
        </div>
      )}
    </SidePanel>
  )
}
