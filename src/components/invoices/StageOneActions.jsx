'use client'

import { useState } from 'react'
import { Button } from '@/components/ui'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import RejectForm from './RejectForm'

// INVOICEPREP.3 — `panel` (from unreadPanel) retitles this for a row the
// reader gave up on; without it, today's quality review shows unchanged.
// `reading` (a row queued to be read) shows only a short line and Reject.
export function StageOneActions({ busy, panel = null, reading = false, waiting = false, extractionError = null, onReadAgain, onReject }) {
  const [showRejectForm, setShowRejectForm] = useState(false)
  const [reason, setReason] = useState('')
  const readButton = (variant) => (
    <Button key="read" variant={variant} className={TOUCH} disabled={!!busy} onClick={onReadAgain}>
      {busy === 'extract' ? 'Reading…' : (!panel ? 'Read now' : panel.primary === 'read_again' ? 'Read again' : 'Read it anyway')}
    </Button>
  )
  const rejectButton = (variant) => (
    <Button key="reject" variant={variant} className={TOUCH} disabled={!!busy} aria-expanded={showRejectForm} onClick={() => setShowRejectForm((v) => !v)}>
      Reject…
    </Button>
  )
  return (
    <div className="space-y-3">
      <div className="space-y-1 text-sm">
        {reading ? (
          <p className="text-un1t-subtle">Being read. This takes a moment.</p>
        ) : panel ? (
          <p className="font-semibold text-un1t-text">{panel.title}</p>
        ) : (
          <p className="text-un1t-subtle">
            {waiting ? 'Waiting to be read. It is picked up automatically within a few minutes, or read it now.' : 'This has not been read yet.'}
          </p>
        )}
        {!reading && extractionError && <p className="break-words text-un1t-subtle">{extractionError}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {/* onReject is null when quality-reject would refuse the row
            (canRejectOne); the read is then offered alone. */}
        {reading
          ? onReject && rejectButton('secondary')
          : !onReject
            ? readButton('primary')
            : panel?.primary === 'reject'
              ? [rejectButton('primary'), readButton('secondary')]
              : [readButton('primary'), rejectButton('secondary')]}
      </div>
      {showRejectForm && onReject && (
        <RejectForm
          id="quality-reject-reason"
          placeholder="Such as: Not a real invoice, unreadable, wrong location"
          reason={reason}
          onReason={setReason}
          disabled={!!busy}
          rejecting={busy === 'quality-reject'}
          onReject={onReject}
        />
      )}
    </div>
  )
}

// INVOICEPREP.3 — a row the reader judged not to be an invoice. The reason
// line shows in ArrivalNotes; this offers the way back.
export function NotInvoiceActions({ row, busy, onRestore }) {
  if (!row.attachment_path) {
    return <p className="text-sm text-un1t-subtle">There is no attachment to read.</p>
  }
  return (
    <Button className={TOUCH} disabled={!!busy} onClick={onRestore}>
      {busy === 'restore' ? 'Moving…' : 'Move to Needs a look'}
    </Button>
  )
}

// INVOICEPREP.3 — points a possible duplicate at the earlier row.
export function DuplicatePointer({ row, onOpenRow, missing = false }) {
  const reasons = Array.isArray(row.review_reasons) ? row.review_reasons : []
  if (!row.duplicate_of_id) return null
  if (!reasons.includes('duplicate_file') && !reasons.includes('duplicate_number')) return null
  return (
    <Notice tone="apricot" className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>Possible duplicate of an earlier invoice.</span>
      <Button variant="secondary" size="sm" className={TOUCH} onClick={() => onOpenRow?.(row.duplicate_of_id)}>Open the earlier one</Button>
      {missing && <span role="status">The earlier invoice is no longer in the list.</span>}
    </Notice>
  )
}
