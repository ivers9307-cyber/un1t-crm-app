// CardReceiptsManager — submitter surface for /card-receipts (SPEND.P3).
//
// Company-card receipts now ride the emailed-invoice path: the submitter
// only provides the receipt PHOTO (+ optional "which card" last-4 + note).
// The bookkeeper's OCR fills amount / merchant / date / VAT downstream in
// /invoices. There's no owner-approval step and no typed financial fields
// at submission — the receipt is auto-filed into the bookkeeper queue the
// moment it's submitted.
//
// Submission is a 3-step flow against the live API:
//   1. POST /api/card-receipts/upload-sign → { path, token }
//   2. browser uploadToSignedUrl(path, token, file) → private bucket
//   3. POST /api/card-receipts (finalise) → 201 { data }

'use client'

import { useState, useEffect, useCallback } from 'react'
import { ChevronRight, ExternalLink, RefreshCw } from 'lucide-react'
import { createBrowserClient } from '@/lib/supabase'
import { Button, EmptyState, Field, Loading, Modal, PageHeader, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { TEXT_LINK } from '@/components/field-classes'
import { FIELD, Fact, Notice, SUBHEAD, TOUCH } from '@/components/contact/profile-ui'
import ReadProblem from '@/components/money/ReadProblem'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'

// The bucket name + accepted MIME list mirror the backend
// (src/lib/card-receipts.js) so the client can validate before the
// round-trip. Kept local so this component doesn't import server-only
// helpers.
const RECEIPTS_BUCKET = 'company-card-receipts'
const ACCEPTED_MIME = [
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
]
const ACCEPT_ATTR = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*'
const MAX_BYTES = 10 * 1024 * 1024 // 10 MB

export default function CardReceiptsManager() {
  const [receipts, setReceipts] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState(null)

  const fetchList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/card-receipts', { cache: 'no-store' })
      const data = await res.json()
      if (!data.success) setLoadError(data.error || 'Could not load your receipts. Try again.')
      else { setReceipts(data.data || []); setLoadError(null) }
    } catch (e) {
      setLoadError(readProblem(e, 'your receipts'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchList() }, [fetchList])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Company-card receipts"
        context="Snap a receipt for anything you put on a company card. Accounts read the details off the photo and file it to Xero, so you don't need to type anything in."
      />

      <SubmitForm onSubmitted={fetchList} />

      <section aria-labelledby="my-receipts">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 id="my-receipts" className="text-lg font-bold text-un1t-text">My receipts{receipts && !loadError ? ` (${receipts.length})` : ''}</h2>
          <Button variant="ghost" size="sm" className={TOUCH} icon={RefreshCw} loading={loading && !!receipts} onClick={fetchList}>Refresh</Button>
        </div>
        {loadError ? (
          <ReadProblem title="Your receipts could not be loaded" onRetry={fetchList} busy={loading}>{loadError}</ReadProblem>
        ) : !receipts ? <Loading /> : receipts.length === 0 ? (
          <EmptyState title="No receipts yet" description="Snap your first one above." />
        ) : (
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {receipts.map((rec) => (
              <ReceiptListRow key={rec.id} receipt={rec} onOpen={() => setSelectedId(rec.id)} />
            ))}
          </ul>
        )}
      </section>

      {selectedId && (
        <ReceiptDetailModal
          receiptId={selectedId}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  )
}

const NOT_FILED = 'The upload did not start, so nothing was filed. Try again.'

// ── Submit form ───────────────────────────────────────────────────

function SubmitForm({ onSubmitted }) {
  const [cardLast4, setCardLast4] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)

  function reset() {
    setCardLast4('')
    setNotes('')
    setFile(null)
    const fi = document.getElementById('card-receipt-file-input')
    if (fi) fi.value = ''
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setSuccess(false)

    if (!file) {
      setError('Please attach the receipt (PDF or photo).')
      return
    }
    if (file.size > MAX_BYTES) {
      setError('File must be 10 MB or less.')
      return
    }
    const mime = file.type || ''
    if (mime && !ACCEPTED_MIME.includes(mime)) {
      setError('Only a PDF or photo (JPG, PNG, WEBP, HEIC) is accepted.')
      return
    }
    if (cardLast4 && !/^[0-9]{4}$/.test(cardLast4)) {
      setError('Card last-4 must be exactly 4 digits.')
      return
    }

    setSubmitting(true)
    // Nothing is filed until the last step, so only a lost answer there leaves
    // it unknown.
    let filing = false
    try {
      // Step 1 — sign. The mime sent to the server falls back to PDF
      // only if the browser gave us nothing (rare); the server
      // re-sniffs the real bytes anyway.
      const signRes = await fetch('/api/card-receipts/upload-sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          size: file.size,
          mime: mime || 'application/pdf',
          file_name: file.name,
        }),
      })
      const sign = await signRes.json()
      if (!signRes.ok || sign.success === false) {
        throw new Error(sign.error || NOT_FILED)
      }

      // Step 2 — direct browser upload to the private bucket.
      const supabase = createBrowserClient()
      const { error: upErr } = await supabase.storage
        .from(RECEIPTS_BUCKET)
        .uploadToSignedUrl(sign.path, sign.token, file, { contentType: mime || 'application/pdf' })
      if (upErr) {
        throw new Error(`The photo did not upload, so nothing was filed: ${upErr.message}`)
      }

      // Step 3 — finalise. Auto-files into the bookkeeper queue.
      filing = true
      const finRes = await fetch('/api/card-receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          card_last4: cardLast4 || null,
          notes: notes.trim() || null,
          receipt_path: sign.path,
          receipt_name: file.name,
        }),
      })
      const fin = await finRes.json()
      if (!finRes.ok || fin.success === false) {
        throw new Error(fin.error || NOT_KNOWN)
      }

      setSuccess(true)
      reset()
      onSubmitted?.()
    } catch (err) {
      setError(changeProblem(err, filing ? NOT_KNOWN : NOT_FILED))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <FormSection title="New receipt" hint="Just the photo. Accounts handle the rest.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field id="card-receipt-file-input" label="Receipt" hint="PDF or photo, max 10 MB." required>
          {(props) => (
            <input
              {...props}
              type="file"
              accept={ACCEPT_ATTR}
              required
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-un1t-subtle file:mr-3 file:min-h-[44px] file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-un1t-border file:bg-un1t-control file:px-4 file:text-sm file:font-semibold file:text-un1t-text hover:file:bg-un1t-control-hover md:file:min-h-[38px]"
            />
          )}
        </Field>

        <div className="grid gap-4 md:grid-cols-2">
          <Field id="card-receipt-last4" label="Card (last 4)" hint="Optional. The last four digits of the company card used.">
            {(props) => (
              <input
                {...props}
                type="text"
                inputMode="numeric"
                value={cardLast4}
                onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="1234"
                maxLength={4}
                className={FIELD}
              />
            )}
          </Field>
          <Field id="card-receipt-notes" label="Note (optional)" hint="Anything accounts should know, such as what it was for or which job.">
            {(props) => (
              <textarea
                {...props}
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
                className={FIELD}
              />
            )}
          </Field>
        </div>

        {error && <Notice role="alert">{error}</Notice>}
        {success && <Notice role="status" tone="mint">Filed with accounts.</Notice>}

        <Button type="submit" className={`max-md:w-full ${TOUCH}`} loading={submitting}>
          {submitting ? 'Filing…' : 'File receipt'}
        </Button>
      </form>
    </FormSection>
  )
}

// ── List row ──────────────────────────────────────────────────────

function ReceiptListRow({ receipt, onOpen }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-[52px] w-full items-center gap-3 py-3 text-left text-sm hover:bg-un1t-control focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="font-semibold text-un1t-text">{fmtDate(receipt.submitted_at)}</span>
          {receipt.card_last4 && <span className="text-un1t-subtle"> · card ending {receipt.card_last4}</span>}
          {receipt.notes && <span className="block truncate text-un1t-subtle">{receipt.notes}</span>}
        </span>
        <Tag tone="mint">With accounts</Tag>
        <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      </button>
    </li>
  )
}

// ── Detail modal ──────────────────────────────────────────────────

function ReceiptDetailModal({ receiptId, onClose }) {
  const [data, setData] = useState(null)
  const [receiptUrl, setReceiptUrl] = useState(null)
  const [receiptMime, setReceiptMime] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    // A read that threw counts as one that was refused: said below, never a
    // spinner that does not stop.
    const read = (url) => fetch(url, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}))
    const [r1, r2] = await Promise.all([
      read(`/api/card-receipts/${receiptId}`),
      read(`/api/card-receipts/${receiptId}/receipt`),
    ])
    if (r1.success) setData(r1.data)
    if (r2.success) {
      setReceiptUrl(r2.url)
      setReceiptMime(r2.mime_type || null)
    }
    setLoading(false)
  }, [receiptId])

  useEffect(() => { load() }, [load])

  const isPdf = (receiptMime || '').includes('pdf')

  return (
    <Modal open onClose={onClose} size="xl" title="Receipt">
      {loading ? <Loading /> : !data ? (
        <ReadProblem title="This receipt could not be loaded" onRetry={load} />
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {/* Receipt preview — image or PDF, both render fine in an iframe. */}
          <div className="flex min-h-[320px] flex-col overflow-hidden rounded-lg border border-un1t-border bg-un1t-surface md:min-h-[360px]">
            <div className="flex min-h-[44px] items-center justify-between gap-3 border-b border-un1t-border px-3 text-sm">
              <span className="font-semibold text-un1t-text">{isPdf ? 'Document' : 'Photo'}</span>
              {receiptUrl && (
                <a href={receiptUrl} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center gap-1.5`}>
                  Open in new tab <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>
            {receiptUrl ? (
              <iframe src={receiptUrl} title="Receipt" className="min-h-[280px] w-full flex-1" />
            ) : (
              <div className="flex flex-1 items-center justify-center p-4 text-center text-sm text-un1t-subtle">The photo could not be loaded.</div>
            )}
          </div>

          <div className="space-y-5">
            <div className="space-y-2">
              <h3 className={SUBHEAD}>Details</h3>
              <Fact label="Submitted" value={fmtDate(data.submitted_at)} />
              {data.card_last4 && <Fact label="Card" value={`Ending ${data.card_last4}`} />}
              {data.location?.name && <Fact label="Location" value={data.location.name} />}
            </div>
            <div className="space-y-2 text-sm">
              <h3 className={SUBHEAD}>Status</h3>
              <Tag tone="mint">With accounts</Tag>
              <p className="text-un1t-subtle">
                Filed to the bookkeeper queue. They read the amount, merchant and VAT off the
                photo and post it to Xero. Nothing else for you to do.
              </p>
            </div>
            {data.notes && (
              <div className="space-y-2 text-sm">
                <h3 className={SUBHEAD}>Note</h3>
                <p className="whitespace-pre-wrap break-words text-un1t-text">{data.notes}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

// ── Small formatters ──────────────────────────────────────────────

// submitted_at is a full ISO timestamp — render the medium date in
// Dublin local.
function fmtDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-IE', { dateStyle: 'medium' })
}
