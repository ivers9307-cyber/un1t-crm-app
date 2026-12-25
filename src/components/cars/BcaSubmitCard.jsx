'use client'

// The document pack BCA needs for the UK VAT claim: one slot per document, then
// one merged PDF emailed to BCA. Drawn only where the car's location has
// features.bca_submit on (CarDetail decides).
//
// The slots are read from the server on opening and after every change, never
// kept here, so a half-filled pack is still there tomorrow.

import { useEffect, useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { hubManageHref } from '@/lib/integrations-hub-links'
import { formatRecordDay, formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { Button, Tag } from '@/components/ui'
import { Done, ROWS } from '@/components/admin/parts'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { changeProblem, readProblem } from '@/components/money/answers'
import { Card, HINT, ON_CARD } from './parts'

const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
const LINK = `${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-[32px]`
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

export default function BcaSubmitCard({ car, zone }) {
  const router = useRouter()
  const [state, setState] = useState({ loading: true, config: null, staged: {}, submissions: [], error: null })
  const [uploadingSlot, setUploadingSlot] = useState(null)
  const [removingSlot, setRemovingSlot] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitResult, setSubmitResult] = useState(null)  // {messageId, attachmentName, sizeBytes} | null
  const [ask, askDialog] = useAsk()

  // Initial load + a `refresh()` we re-call after every mutation.
  async function refresh() {
    try {
      const r = await fetch(`/api/cars/${car.id}/bca`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setState(s => ({ ...s, loading: false, error: j.error || `Load failed (${r.status})` }))
        return
      }
      setState({ loading: false, ...j.data, error: null })
    } catch (e) {
      setState(s => ({ ...s, loading: false, error: readProblem(e, 'the BCA pack') }))
    }
  }
  useEffect(() => { refresh() }, [car.id])  // eslint-disable-line react-hooks/exhaustive-deps

  async function upload(slug, file) {
    setUploadingSlot(slug)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await fetch(`/api/cars/${car.id}/bca/uploads/${slug}`, { method: 'POST', body: fd })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setState(s => ({ ...s, error: j.error || `Upload failed (${r.status})` }))
        return
      }
      setState(s => ({ ...s, error: null }))
      await refresh()
    } catch (e) {
      setState(s => ({ ...s, error: changeProblem(e) }))
    } finally {
      setUploadingSlot(null)
    }
  }

  async function remove(slug) {
    if (!(await ask({ title: 'Remove this document from the BCA pack?', body: staged[slug]?.filename, confirmLabel: 'Remove', danger: true }))) return
    setRemovingSlot(slug)
    try {
      const r = await fetch(`/api/cars/${car.id}/bca/uploads/${slug}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setState(s => ({ ...s, error: j.error || `Remove failed (${r.status})` }))
        return
      }
      setState(s => ({ ...s, error: null }))
      await refresh()
    } catch (e) {
      setState(s => ({ ...s, error: changeProblem(e) }))
    } finally {
      setRemovingSlot(null)
    }
  }

  async function submit() {
    if (!(await ask({
      title: `Send this ${totalSlots}-document pack to BCA?`,
      body: `It is emailed to ${config.send_to}${config.cc ? `, with a copy to ${config.cc},` : ''} from ${config.send_from}. It then becomes this car’s current submission.`,
      confirmLabel: 'Send to BCA',
    }))) return
    setSubmitting(true)
    setSubmitResult(null)
    setState(s => ({ ...s, error: null }))
    try {
      const r = await fetch(`/api/cars/${car.id}/bca/submit`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setState(s => ({ ...s, error: j.error || `Submit failed (${r.status})` }))
        return
      }
      setSubmitResult({
        messageId: j.data.postmark_message_id,
        attachmentName: j.data.attachment_name,
        sizeBytes: j.data.attachment_size_bytes,
      })
      await refresh()
      // Bump the server-rendered view so completionGaps re-evaluates
      // with the new active submission and the Mark Completed gate
      // unblocks without requiring a manual reload.
      router.refresh()
    } catch (e) {
      setState(s => ({ ...s, error: changeProblem(e) }))
    } finally {
      setSubmitting(false)
    }
  }

  if (state.loading) return <Card title="BCA pack" hint="Loading…" />
  if (!state.config) {
    // Nothing set up here draws nothing; a pack that could not be read says so.
    if (!state.error) return null
    return (
      <Card title="BCA pack">
        <NoteStrip>{state.error}</NoteStrip>
        <Button variant="secondary" size="sm" className={ON_CARD} onClick={refresh}>Try again</Button>
      </Card>
    )
  }

  const { config, staged, submissions } = state
  const totalSlots = config.documents.length
  const filledCount = config.documents.filter(d => staged[d.slug]).length
  const allFilled = filledCount === totalSlots
  const activeSubmission = (submissions || []).find(
    s => !s.superseded_at && s.postmark_message_id
  ) || null
  const hasActiveSubmission = !!activeSubmission
  const canSubmit = allFilled && !submitting && !!config.send_from && !!config.send_to

  return (
    <Card
      title="BCA pack"
      hint={<>
        {`All ${plural(totalSlots, 'document')} for the UK VAT claim go to BCA as one PDF, by email to `}
        <span className="break-words text-un1t-text">{config.send_to || 'nobody yet'}</span>
        {' from '}<span className="break-words text-un1t-text">{config.send_from || 'nobody yet'}</span>
        {config.cc && <>{' with a copy to '}<span className="break-words text-un1t-text">{config.cc}</span></>}.
      </>}
      action={<PackTag hasActive={hasActiveSubmission} full={filledCount === totalSlots} ukVatRefunded={car.uk_vat_refund_received} />}
    >
      {activeSubmission && (
        <div>
          <p className="mb-1 text-sm font-medium text-un1t-text">What BCA has done with it</p>
          <Activity row={activeSubmission} zone={zone} />
        </div>
      )}

      {state.error && <NoteStrip>{state.error}</NoteStrip>}

      <ul className={ROWS}>
        {config.documents.map((doc, idx) => (
          <BcaSlot
            key={doc.slug}
            index={idx + 1}
            label={doc.label}
            file={staged[doc.slug] || null}
            uploading={uploadingSlot === doc.slug}
            removing={removingSlot === doc.slug}
            onUpload={f => upload(doc.slug, f)}
            onRemove={() => remove(doc.slug)}
          />
        ))}
      </ul>

      {submitResult && (
        <Done>
          {`Sent to BCA: ${submitResult.attachmentName}, ${(submitResult.sizeBytes / 1024).toFixed(0)} KB.`}
        </Done>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`min-w-0 flex-[1_1_220px] ${HINT}`}>
          {`${filledCount} of ${plural(totalSlots, 'document')} uploaded. `}
          {!allFilled && 'It can be sent when they are all here.'}
          {allFilled && (!config.send_from || !config.send_to) && 'Set who it goes to and from in settings first.'}
        </p>
        <Button className="max-sm:w-full" loading={submitting} disabled={!canSubmit} onClick={submit}>
          {hasActiveSubmission ? 'Resubmit to BCA' : 'Submit to BCA'}
        </Button>
      </div>

      <a href={hubManageHref(car.location_id, 'bca')} className={LINK}>Change the documents and addresses</a>

      {submissions && submissions.length > 0 && <History submissions={submissions} zone={zone} openAtFirst={!!submitResult} key={submitResult ? 'sent' : 'history'} />}
      {askDialog}
    </Card>
  )
}

function History({ submissions, zone, openAtFirst }) {
  const viewerZone = useViewerZone()
  return (
    <details open={openAtFirst || undefined}>
      <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-un1t-text md:min-h-[32px]">{`Everything sent (${submissions.length})`}</summary>
      <ul className={ROWS}>
        {submissions.map(s => (
          <li key={s.id} className="space-y-1 py-3 text-sm text-un1t-subtle">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-un1t-text">{formatRecordTime(s.submitted_at, zone, WHEN, 'en-IE', viewerZone)}</span>
              <SubmissionTag row={s} />
            </div>
            <p className="break-words">{s.email_subject}</p>
            <p className="break-words">{`To ${s.email_to}, from ${s.email_from}`}</p>
            {s.merged_pdf_size > 0 && <p>{`${(s.merged_pdf_size / 1024).toFixed(0)} KB PDF made from ${plural(Array.isArray(s.documents) ? s.documents.length : 0, 'document')}`}</p>}
            <Activity row={s} zone={zone} />
            {s.postmark_error_msg && <p className="text-un1t-danger">{`The email failed (Postmark ${s.postmark_error_code}): ${s.postmark_error_msg}`}</p>}
            {s.postmark_message_id && <p className="break-all">{`Postmark id ${s.postmark_message_id}`}</p>}
            <div className="flex flex-wrap items-center gap-x-5">
              {s.merged_pdf_signed_url && <a href={s.merged_pdf_signed_url} target="_blank" rel="noopener noreferrer" className={LINK}>Download the PDF</a>}
              {s.public_download_url && (
                <a href={s.public_download_url} target="_blank" rel="noopener noreferrer" className={LINK}>
                  {`BCA’s download link${s.download_expires_at ? `, until ${formatRecordDay(s.download_expires_at, zone)}` : ''}`}
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** What the email and its download link report back, only the parts with something to say. */
function Activity({ row, zone }) {
  const day = (iso) => formatRecordDay(iso, zone, { day: 'numeric', month: 'short' }) || ''
  const said = [
    row.delivered_at && ['mint', `Delivered ${day(row.delivered_at)}`],
    row.open_count > 0 && ['neutral', `Opened ${plural(row.open_count, 'time')}, last ${day(row.last_opened_at)}`],
    row.click_count > 0 && ['neutral', `Clicked ${plural(row.click_count, 'time')}`],
    row.bounced_at && ['rose', `Bounced (${row.bounce_type || 'unknown'})`],
    row.complaint_at && ['rose', 'Marked as spam'],
    row.view_count > 0 && ['neutral', `Page seen ${plural(row.view_count, 'time')}, last ${day(row.last_viewed_at)}`],
    row.merged_download_count > 0 && ['neutral', `PDF downloaded ${plural(row.merged_download_count, 'time')}`],
  ].filter(Boolean)
  if (said.length === 0) return <p className={HINT}>Nothing from BCA yet.</p>
  return <div className="flex flex-wrap gap-1.5">{said.map(([tone, words]) => <Tag key={words} tone={tone}>{words}</Tag>)}</div>
}

function SubmissionTag({ row }) {
  if (row.postmark_error_code) return <Tag tone="rose">Failed</Tag>
  if (row.superseded_at) return <Tag>Replaced</Tag>
  if (row.postmark_message_id) return <Tag tone="mint">Current</Tag>
  return <Tag tone="plum">Pending</Tag>
}

function PackTag({ hasActive, full, ukVatRefunded }) {
  if (ukVatRefunded) return <Tag tone="mint">Refunded</Tag>
  if (hasActive) return <Tag tone="plum">Sent, waiting for refund</Tag>
  if (full) return <Tag tone="apricot">Ready to send</Tag>
  return <Tag tone="rose">Not sent</Tag>
}

function BcaSlot({ index, label, file, uploading, removing, onUpload, onRemove }) {
  const inputRef = useRef(null)
  const [dragOver, setDragOver] = useState(false)

  function pick() {
    if (uploading || removing) return
    inputRef.current?.click()
  }
  function onChange(e) {
    const f = e.target.files?.[0]
    if (f) onUpload(f)
    e.target.value = ''
  }
  function onDrop(e) {
    e.preventDefault()
    setDragOver(false)
    if (uploading || removing) return
    const f = e.dataTransfer?.files?.[0]
    if (f) onUpload(f)
  }
  function onDragOver(e) { e.preventDefault(); setDragOver(true) }
  function onDragLeave(e) { e.preventDefault(); setDragOver(false) }

  return (
    <li
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 ${dragOver ? 'bg-un1t-selected' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        onChange={onChange}
      />
      <div className="min-w-0 flex-[1_1_220px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-un1t-text green:text-[15px]">
          {`${index}. ${label}`}
          {!file && <Tag tone="apricot">Needed</Tag>}
        </div>
        {file && (file.signed_url
          ? <a href={file.signed_url} target="_blank" rel="noopener noreferrer" className={`${LINK} break-all`}>{file.filename}</a>
          : <p className={`break-all ${HINT}`}>{file.filename}</p>)}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="secondary" size="sm" className={ON_CARD} aria-label={`${file ? 'Replace' : 'Upload'} ${label}`} loading={uploading} disabled={removing} onClick={pick}>
          {file ? 'Replace' : 'Upload'}
        </Button>
        {file && <Button variant="ghost" size="sm" className={ON_CARD} aria-label={`Remove ${label}`} loading={removing} disabled={uploading} onClick={onRemove}>Remove</Button>}
      </div>
    </li>
  )
}
