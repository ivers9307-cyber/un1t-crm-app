'use client'

import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import { NOT_KNOWN, changeProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { describeApiError } from '@/lib/api-error'
import { notInvoiceText, unreadPanel, isWaitingToBeRead, isBeingRead, canRejectOne } from './review-status'
import { formatBytes, formatDateTime } from './invoice-format'
import { ReasonChips, StatusPill } from './StatusPill'
import { DuplicatePointer, NotInvoiceActions, StageOneActions } from './StageOneActions'
import StageTwoBlock from './StageTwoBlock'
import { ForwardedSummary, RejectedSummary } from './InvoiceSummaries'

export default function InboxDetail({ row, onChanged, onSent, onStep, canStep = { prev: false, next: false }, onOpenRow, onRestored, earlierMissing = false }) {
  const [attachment, setAttachment] = useState(null)
  const [attLoading, setAttLoading] = useState(false)
  const [attFailed, setAttFailed] = useState(false)
  const [ask, askDialog] = useAsk()
  const [busy, setBusy] = useState(null) // 'approve' | 'reject' | 'extract' | 'send' | 'delete'
  const [actionError, setActionError] = useState(null)
  // The email text is not on the list row (it can be long); read it by id when
  // an emailed row opens. Kept with its row id so one row's text never shows
  // under another while the next fetch is in flight.
  const [body, setBody] = useState({ id: null, text: null })
  const isEmailed = row?.source_type === 'supplier_email'

  useEffect(() => {
    if (!row?.id || !isEmailed) return
    const id = row.id
    let cancelled = false
    fetch(`/api/invoices-inbox/${id}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled && j?.success) setBody({ id, text: j.data?.email_body_text || null }) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [row?.id, isEmailed])
  const bodyText = isEmailed && body.id === row?.id ? body.text : null

  // Load the signed URL whenever the selected row changes.
  useEffect(() => {
    setAttachment(null)
    setActionError(null)
    setAttFailed(false)
    setAttLoading(false)
    if (!row?.id || !row.attachment_path) return
    // An answer for a row stepped past must not show beside the next one.
    let cancelled = false
    setAttLoading(true)
    fetch(`/api/invoices-inbox/${row.id}/attachment`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) { if (j.success) setAttachment(j.data); else setAttFailed(true) } })
      .catch(() => { if (!cancelled) setAttFailed(true) })
      .finally(() => { if (!cancelled) setAttLoading(false) })
    return () => { cancelled = true }
  }, [row?.id, row?.attachment_path])

  if (!row) {
    return (
      <section className="flex min-h-[200px] items-center justify-center rounded-xl border border-un1t-border p-6 text-sm text-un1t-subtle">
        Select an invoice from the list to review.
      </section>
    )
  }

  async function postAction(path, body) {
    setBusy(path)
    setActionError(null)
    try {
      const res = await fetch(`/api/invoices-inbox/${row.id}/${path}`, {
        method: body ? 'POST' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const j = await res.json()
      if (!j.success) {
        // INVOICEPREP.3 — a read that failed (422) still saved its error
        // on the row; reload so the panel shows it.
        // A 409 on restore means the row moved on; reload to show where.
        if (res.status === 422 || (path === 'restore' && res.status === 409)) onChanged()
        throw new Error(describeApiError(j, NOT_KNOWN))
      }
      if (path === 'restore' && onRestored) onRestored(row.id)
      // ONESCREEN.1 — a sent row leaves the list: move on to the next one.
      else if (path === 'data-approve' && onSent) onSent()
      else onChanged()
    } catch (e) {
      setActionError(changeProblem(e))
    } finally {
      setBusy(null)
    }
  }

  async function patchFields(extracted_fields) {
    setBusy('fields')
    setActionError(null)
    try {
      const res = await fetch(`/api/invoices-inbox/${row.id}/fields`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extracted_fields }),
      })
      const j = await res.json()
      // EMPTY-STRING-FIELDS.1 — validateBody answers a schema failure with a
      // generic `error` ("Invalid request body") plus an `issues` array naming
      // the field. Showing only the generic half told the operator nothing —
      // the real message ("invoice_date must be YYYY-MM-DD") was in the
      // response the whole time, and the receipt looked broken rather than
      // one box wrong.
      if (!j.success) throw new Error(describeApiError(j, NOT_KNOWN))
      onChanged()
      // Return the server's canonical stored fields so the editor can
      // resync — keeps the dirty check accurate after any normalisation.
      return j.data?.extracted_fields || extracted_fields
    } catch (e) {
      setActionError(changeProblem(e))
      return null
    } finally {
      setBusy(null)
    }
  }

  async function deleteRow() {
    if (!(await ask({
      title: 'Permanently delete this rejected invoice?',
      body: `${row.extracted_fields?.supplier_name || row.sender_email || '(no sender)'}, ${row.subject || '(no subject)'}. It cannot be brought back.`,
      confirmLabel: 'Delete invoice',
      cancelLabel: 'Keep it',
      danger: true,
    }))) return
    setBusy('delete')
    setActionError(null)
    try {
      const res = await fetch(`/api/invoices-inbox/${row.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (!j.success) throw new Error(describeApiError(j, NOT_KNOWN))
      onChanged()
    } catch (e) {
      setActionError(changeProblem(e))
    } finally {
      setBusy(null)
    }
  }

  const stepper = onStep ? (
    <div className="flex shrink-0 items-center gap-1">
      <Button variant="secondary" size="icon" className="max-md:h-11 max-md:w-11" aria-label="Previous invoice" title="Previous (K)" disabled={!canStep.prev} onClick={() => onStep(-1)}><ArrowUp size={16} aria-hidden="true" /></Button>
      <Button variant="secondary" size="icon" className="max-md:h-11 max-md:w-11" aria-label="Next invoice" title="Next (J)" disabled={!canStep.next} onClick={() => onStep(1)}><ArrowDown size={16} aria-hidden="true" /></Button>
    </div>
  ) : null

  return (
    // ONESCREEN.1 — on xl the document and the fields sit side by side and
    // each scrolls on its own; below xl they stack as before.
    <section className="min-w-0 grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.3fr)_minmax(360px,1fr)] xl:min-h-0">
      <AttachmentPreview attachment={attachment} loading={attLoading} failed={attFailed} mime={row.attachment_mime_type} />

      <div className="flex min-w-0 flex-col rounded-xl border border-un1t-border bg-un1t-bg xl:min-h-0 xl:overflow-y-auto">
        <div className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1"><DetailHeader row={row} /></div>
            {stepper}
          </div>
          <ArrivalNotes row={row} bodyText={bodyText} />

          {actionError && (
            <Notice role="alert">{actionError}</Notice>
          )}

          <DuplicatePointer row={row} onOpenRow={onOpenRow} missing={earlierMissing} />

          {row.status === 'not_invoice' && (
            <NotInvoiceActions
              row={row}
              busy={busy}
              onRestore={() => postAction('restore')}
            />
          )}

          {/* INVSCREEN.2 — one panel for every row that has not been read: being
              read, stopped by the reader, or waiting. No quality approval step. */}
          {(row.status === 'received' || row.status === 'quality_approved') && (
            <StageOneActions
              busy={busy}
              panel={unreadPanel(row)}
              reading={isBeingRead(row)}
              waiting={isWaitingToBeRead(row)}
              extractionError={row.extraction_error}
              onReadAgain={() => postAction('extract')}
              onReject={canRejectOne(row) ? (reason) => postAction('quality-reject', { reason }) : null}
            />
          )}

          {(row.status === 'extracted' || row.status === 'data_approved') && (
            <StageTwoBlock
              row={row}
              busy={busy}
              onSaveFields={patchFields}
              onApprove={() => postAction('data-approve')}
              onReject={(reason) => postAction('data-reject', { reason })}
            />
          )}

          {row.status === 'forwarded' && (
            <ForwardedSummary row={row} />
          )}

          {row.status === 'rejected' && (
            <RejectedSummary row={row} busy={busy} onDelete={deleteRow} />
          )}
          {askDialog}
        </div>
      </div>
    </section>
  )
}

function notInvoiceLine(reason) {
  const read = notInvoiceText(reason)
  if (read) return read
  if (reason === 'no_attachment') return 'Nothing usable was attached'
  if (reason === 'attachment_not_received: too_large') return 'An attachment was too large to receive (over 25 MB)'
  if (reason === 'attachment_not_received: too_many') return 'An attachment was not received (more than 25 files in one email)'
  if (reason?.startsWith('attachment_not_received:')) return 'An attachment could not be received'
  if (reason?.startsWith('unsupported_type:')) return `The attachment type is not supported (${reason.slice('unsupported_type:'.length).trim()})`
  return null
}

// INVOICEPREP.1 — why an email had nothing usable, and the email's own text.
function ArrivalNotes({ row, bodyText }) {
  const line = notInvoiceLine(row.not_invoice_reason)
  const skipped = row.skipped_attachment_count || 0
  if (!line && !skipped && !bodyText) return null
  return (
    <div className="space-y-2 text-sm">
      {line && (
        <p className="text-un1t-text break-words">
          {line}
          {row.not_invoice_reason?.startsWith('attachment_not_received:') && row.attachment_filename ? `: ${row.attachment_filename}` : ''}
        </p>
      )}
      {skipped > 0 && (
        <p className="text-un1t-subtle">{skipped === 1 ? '1 email image skipped' : `${skipped} email images skipped`}</p>
      )}
      {bodyText && (
        <details>
          <summary className="flex min-h-[44px] cursor-pointer items-center text-un1t-subtle underline underline-offset-4 md:min-h-0">Email text</summary>
          <div className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-un1t-surface p-3 text-un1t-text">{bodyText}</div>
        </details>
      )}
    </div>
  )
}

function DetailHeader({ row }) {
  const size = formatBytes(row.attachment_size_bytes)
  return (
    <header className="space-y-1 text-sm">
      <h2 className="break-words text-lg font-bold leading-tight text-un1t-text">
        {row.extracted_fields?.supplier_name || row.sender_email || '(no sender)'}
      </h2>
      <p className="break-words text-un1t-text">{row.subject || '(no subject)'}</p>
      <p className="text-un1t-subtle">
        Received {formatDateTime(row.received_at)} · {row.location?.name || 'unknown location'}{size ? ` · ${size}` : ''}
      </p>
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        {row.xero_tax_mismatch === true && <Tag tone="rose">VAT mismatch</Tag>}
        <ReasonChips row={row} />
        <StatusPill status={row.status} stage={row.rejected_stage} queuedAt={row.analysis_queued_at} claimedAt={row.analysis_claimed_at} />
      </div>
      {/* audit F2 (RCOV.P2) — Xero booked a different tax figure than the OCR
          read off the receipt (account default VAT rate likely wrong for this
          supplier). */}
      {row.xero_tax_mismatch === true && (
        <p className="text-un1t-danger">
          Xero booked €{row.xero_total_tax} tax; the receipt shows €{row.extracted_fields?.tax_amount}. Check the account&apos;s default VAT rate in Xero.
        </p>
      )}
    </header>
  )
}

function AttachmentPreview({ attachment, loading, failed, mime }) {
  if (!attachment) {
    return (
      <div className="flex min-h-[120px] items-center justify-center rounded-xl border border-un1t-border p-4 text-center text-sm text-un1t-subtle xl:min-h-0" role={failed ? 'alert' : undefined}>
        {loading ? 'Loading attachment…' : failed ? 'The attachment could not be loaded. Open another invoice and come back to try again.' : 'No attachment available.'}
      </div>
    )
  }
  const isPdf = mime === 'application/pdf'
  return (
    // ONESCREEN.1 — on xl the document fills its column's full height.
    <div className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-un1t-border xl:min-h-0">
      <div className="flex min-h-[44px] items-center justify-between gap-3 border-b border-un1t-border px-3 text-sm">
        <span className="min-w-0 truncate text-un1t-subtle">{attachment.filename}</span>
        <a href={attachment.url} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-flex shrink-0 items-center ${TOUCH}`}>
          Open in new tab
        </a>
      </div>
      {isPdf ? (
        <iframe
          title="Invoice attachment"
          src={attachment.url}
          className="h-[60vh] w-full bg-un1t-bg xl:h-auto xl:min-h-0 xl:flex-1"
        />
      ) : (
        <div className="bg-un1t-bg xl:min-h-0 xl:flex-1 xl:overflow-auto">
          <img src={attachment.url} alt="Invoice attachment" className="max-h-[60vh] w-full object-contain xl:max-h-none" />
        </div>
      )}
    </div>
  )
}
