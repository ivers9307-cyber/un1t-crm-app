'use client'

import { useState } from 'react'
import { Button } from '@/components/ui'
import { Notice } from '@/components/contact/profile-ui'
import { hasResolvedVatRate } from '@/lib/invoices-queue/vat'
import { isReadyToSend, needsALookSkipped } from './review-status'
import { OUTCOME_LABEL } from './invoice-format'
import RejectForm from './RejectForm'

const ACTION_LABEL = { send: 'Send to Xero', 'mark-in-xero': 'Mark as in Xero', reject: 'Reject', Extract: 'Read' }

export default function BulkActionBar({
  selectedCount, selectedRows, busy, error, summary,
  onExtract, onSend, onMarkInXero, onReject, onClear,
}) {
  const [showRejectForm, setShowRejectForm] = useState(false)
  const [rejectReason, setRejectReason] = useState('')

  // Per-action eligibility — the backend skips bad rows anyway, but
  // disabling the buttons when zero selected rows match the action's
  // legal states is friendlier UX.
  // Queueable for background analysis: 'received' (the operator's
  // selection vouches for quality) and 'quality_approved' not
  // already in flight. Re-queuing a row that previously errored is
  // allowed — the cron cleared its queue flags on failure.
  const queueableCount = selectedRows.filter((r) =>
    ['received', 'quality_approved'].includes(r.status) && !r.analysis_claimed_at).length
  // XERO-BILL-VAT.2 — a row is only sendable once its VAT rate is resolved
  // (confirmed tax_type or a genuine 0%-VAT bill); rate-undetermined rows
  // are skipped server-side, so don't count them toward the Send button.
  const sendableCount = selectedRows.filter((r) =>
    ['extracted', 'data_approved'].includes(r.status) && r.extracted_fields && hasResolvedVatRate(r.extracted_fields)
    // INVOICEPREP.3 — and nothing flagged; the send skips a row that needs a look.
    && isReadyToSend(r)).length
  const rejectableCount = selectedRows.filter((r) =>
    ['received', 'quality_approved', 'extracted', 'data_approved'].includes(r.status)).length
  // INV-RECONCILE.1 — ONLY rows the send path flagged as already in
  // Xero (xero_error carries the 'Already in Xero' message). This is the
  // duplicate set to reconcile — NOT every selected row, so the button
  // can't sweep genuine failures (missing account/supplier) into the
  // 'in Xero' state. The endpoint re-verifies each against Xero anyway.
  const markableRows = selectedRows.filter((r) =>
    ['extracted', 'data_approved'].includes(r.status) &&
    r.extracted_fields &&
    /already in xero/i.test(r.xero_error || ''))
  const markableCount = markableRows.length

  return (
    <div className="fixed inset-x-0 bottom-[var(--phone-bar,0px)] z-40 max-h-[60vh] overflow-y-auto border-t border-un1t-border bg-un1t-bg px-4 py-3 md:px-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm font-semibold tabular-nums text-un1t-text">{selectedCount} selected</span>

        <div className="ml-auto flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-auto">
          <Button
            variant="secondary"
            size="sm"
            disabled={queueableCount === 0 || !!busy}
            onClick={onExtract}
            title={queueableCount === 0 ? 'None of the selected invoices is waiting to be read' : 'Queues the selected invoices to be read; each appears as it is read'}
          >
            {busy === 'extract' ? 'Queuing…' : `Read selected (${queueableCount})`}
          </Button>
          <Button
            size="sm"
            disabled={sendableCount === 0 || !!busy}
            onClick={onSend}
            title={sendableCount === 0 ? 'No selected rows are ready to send' : ''}
          >
            {busy === 'send' ? 'Sending…' : `Send to Xero (${sendableCount})`}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={markableCount === 0 || !!busy}
            onClick={() => onMarkInXero(markableRows.map((r) => r.id))}
            title={markableCount === 0 ? 'Only rows flagged “already in Xero” (after a send attempt) can be reconciled here' : 'Links each invoice already in Xero to its existing bill and clears it from the queue. Never creates a duplicate.'}
          >
            {busy === 'mark-in-xero' ? 'Reconciling…' : `Mark as in Xero (${markableCount})`}
          </Button>
          <Button variant="secondary" size="sm" disabled={rejectableCount === 0 || !!busy} aria-expanded={showRejectForm} onClick={() => setShowRejectForm((v) => !v)}>
            Reject ({rejectableCount})…
          </Button>
          <Button variant="ghost" size="sm" onClick={onClear}>Clear</Button>
        </div>
      </div>

      {(showRejectForm || error || summary) && (
        <div className="mt-3 space-y-3">
          {showRejectForm && (
            <RejectForm
              id="bulk-reject-reason"
              label="Reject reason (applied to all selected)"
              placeholder="Such as: Wrong attachment uploaded, duplicate, not an invoice"
              reason={rejectReason}
              onReason={setRejectReason}
              disabled={!!busy}
              rejecting={busy === 'reject'}
              onReject={async (reason) => { if (await onReject(reason)) { setShowRejectForm(false); setRejectReason('') } }}
            />
          )}
          {error && <Notice role="alert">{error}</Notice>}
          {summary && (
            <Notice role="status" tone="neutral" className="flex flex-wrap gap-x-4 gap-y-1">
              <strong>{ACTION_LABEL[summary.action] || summary.action} result:</strong>
              {Object.entries(summary.counts || {}).map(([k, v]) => (
                <span key={k}>{OUTCOME_LABEL[k] || k}: <strong>{v}</strong></span>
              ))}
              {needsALookSkipped(summary.results) > 0 && (
                <span>skipped, needs a look: <strong>{needsALookSkipped(summary.results)}</strong></span>
              )}
            </Notice>
          )}
        </div>
      )}
    </div>
  )
}
