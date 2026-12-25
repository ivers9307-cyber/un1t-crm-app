'use client'

// Pulled out of CarDetail.jsx in May 2026 so it could be dynamic-imported
// from the parent — DocumentsCard only renders when the car is in pending
// or completed state, so for new-status cars (the bulk of detail page
// hits) this chunk doesn't need to be in the initial bundle.
//
// CAR-DOCS-XERO-FLOW (May 2026) — removed the legacy per-row "Email"
// button + "Send all to Xero" header action + "Last Xero error" line.
// Every car-document upload now auto-enqueues into the central
// invoices_queue (INVOICES-QUEUE.1 PR 1 wires this on the upload
// route); the bookkeeper handles Claude Vision + Xero push from
// /invoices. Operators here only upload — the rest is finance work
// and shouldn't be exposed in the car-processing UI.

import { useRef, useState } from 'react'
import { ALL_DOCUMENT_TYPES, REQUIRED_DOCUMENT_TYPES } from '@/lib/cars'
import { CAR_DOCUMENT_ACCEPT } from '@/lib/car-document-media'
import { uploadCarDocument } from '@/lib/car-document-upload-client'
import { Button, Tag } from '@/components/ui'
import { ROWS } from '@/components/admin/parts'
import { TEXT_LINK } from '@/components/field-classes'
import { useAsk } from '@/components/use-ask'
import { changeProblem, readProblem } from '@/components/money/answers'
import { Card, ON_CARD } from './parts'

export default function DocumentsCard({ car, setCar, setError, disabled }) {
  const [uploadingType, setUploadingType] = useState(null)
  const [ask, askDialog] = useAsk()

  // CARDOCUPLOAD.1 (C124) — straight to Storage through a signed slot
  // (sign → uploadToSignedUrl → finalise), so a 5–25 MB scan never meets
  // Vercel's ~4.5 MB body cap; every response is parsed safely and the
  // spinner always clears.
  async function upload(type, file) {
    setUploadingType(type); setError(null)
    let r
    try {
      r = await uploadCarDocument({ carId: car.id, docType: type, file })
    } catch (e) {
      r = { success: false, error: `Upload failed: ${e?.message || e}` }
    } finally {
      setUploadingType(null)
    }
    if (!r?.success) { setError(r?.error || 'Upload failed'); return }
    setCar(c => ({ ...c, car_documents: [...(c.car_documents || []), r.data] }))
  }

  async function open(docId) {
    try {
      const res = await fetch(`/api/cars/${car.id}/documents/${docId}`)
      const j = await res.json()
      if (j.success && j.data?.url) window.open(j.data.url, '_blank')
      else setError(j.error || 'The document did not open.')
    } catch (e) {
      setError(readProblem(e, 'the document'))
    }
  }

  async function remove(doc) {
    if (!(await ask({ title: 'Remove this document?', body: doc.filename, confirmLabel: 'Remove', danger: true }))) return
    try {
      const res = await fetch(`/api/cars/${car.id}/documents/${doc.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (!j.success) { setError(j.error || 'The document was not removed.'); return }
      setCar(c => ({ ...c, car_documents: (c.car_documents || []).filter(d => d.id !== doc.id) }))
    } catch (e) {
      setError(changeProblem(e))
    }
  }

  return (
    <Card
      title="Documents and invoices"
      hint={<>Each upload goes to the bookkeeper in <a href="/invoices" className={TEXT_LINK}>Invoices</a>, who checks it and sends it to Xero.</>}
    >
      <ul className={ROWS}>
        {ALL_DOCUMENT_TYPES.map(t => {
          const docs = (car.car_documents || []).filter(d => d.doc_type === t.key)
          const required = REQUIRED_DOCUMENT_TYPES.some(r => r.key === t.key)
          return (
            <li key={t.key} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-un1t-text green:text-[15px]">{t.label}</span>
                  {docs.length === 0
                    ? required && <Tag tone="apricot">Needed</Tag>
                    : docs.some(d => d.xero_bill_id) ? <Tag tone="mint">In Xero</Tag> : <Tag tone="plum">With the bookkeeper</Tag>}
                </div>
                <UploadOne label={t.label} disabled={disabled || uploadingType === t.key} loading={uploadingType === t.key} onPick={f => upload(t.key, f)} />
              </div>
              {docs.map(d => (
                <div key={d.id} className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
                  <button type="button" onClick={() => open(d.id)} className={`${TEXT_LINK} min-h-[44px] min-w-0 break-all text-left text-sm md:min-h-[32px]`}>{d.filename}</button>
                  <div className="flex shrink-0 items-center gap-3 text-sm">
                    {d.xero_bill_id && (
                      <a
                        href={d.xero_deep_link_url || `https://go.xero.com/AccountsPayable/View.aspx?InvoiceID=${d.xero_bill_id}`}
                        target="_blank"
                        rel="noreferrer"
                        className={`${TEXT_LINK} inline-flex min-h-[44px] items-center md:min-h-0`}
                      >
                        {`Open ${d.xero_bill_number || 'bill'} in Xero`}
                      </a>
                    )}
                    {!disabled && <Button variant="ghost" size="sm" className={ON_CARD} aria-label={`Remove ${d.filename}`} onClick={() => remove(d)}>Remove</Button>}
                  </div>
                </div>
              ))}
            </li>
          )
        })}
      </ul>
      {askDialog}
    </Card>
  )
}

function UploadOne({ label, disabled, loading, onPick }) {
  const inputRef = useRef(null)
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept={CAR_DOCUMENT_ACCEPT}
        onChange={e => {
          const f = e.target.files?.[0]
          if (f) onPick(f)
          e.target.value = ''
        }}
      />
      <Button variant="secondary" size="sm" className={`shrink-0 ${ON_CARD}`} aria-label={`Upload ${label}`} disabled={disabled} loading={loading} onClick={() => inputRef.current?.click()}>
        {loading ? 'Uploading…' : 'Upload'}
      </Button>
    </>
  )
}
