'use client'

// INV-BULK.2 — bulk multi-file upload for the supplier-invoice inbox.
//
// Drag-and-drop (or pick) any number of PDFs/images; they upload to the
// existing single-file POST /api/invoices-inbox in small concurrent
// batches with per-file progress, so 100 files don't burst the server
// or the browser's connection pool. Each file becomes one queue row in
// 'received'. After uploading, the operator selects rows and hits "Send
// for analysis" (INV-BULK.1 queue) — upload and analysis stay separate.

import { useState, useRef } from 'react'
import { UploadCloud, X } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { FIELD, TOUCH } from '@/components/contact/profile-ui'
import { NOT_KNOWN, changeProblem } from '@/components/money/answers'
import { mapWithConcurrency } from '@/lib/concurrency'

const SUPPORTED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp'])
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.gif,.webp,application/pdf,image/jpeg,image/png,image/gif,image/webp'
const MAX_BYTES = 25 * 1024 * 1024
const CONCURRENCY = 4

function validate(file) {
  if (!SUPPORTED.has(file.type)) return 'Unsupported type'
  if (file.size > MAX_BYTES) return 'Over 25 MB'
  return null
}

export default function BulkUploadPanel({ locations = [], defaultLocationId = null, onUploaded }) {
  const [open, setOpen] = useState(false)
  const [locationId, setLocationId] = useState(
    defaultLocationId || (locations.length === 1 ? locations[0].id : ''),
  )
  const [items, setItems] = useState([]) // { file, status: pending|uploading|done|error|invalid, error }
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)

  function addFiles(fileList) {
    const incoming = Array.from(fileList || []).map((file) => {
      const err = validate(file)
      return { file, status: err ? 'invalid' : 'pending', error: err }
    })
    if (incoming.length) setItems((prev) => [...prev, ...incoming])
  }

  function setStatus(index, patch) {
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)))
  }

  async function startUpload() {
    if (!locationId || busy) return
    const targets = items
      .map((it, index) => ({ it, index }))
      .filter(({ it }) => it.status === 'pending' || it.status === 'error')
    if (targets.length === 0) return

    setBusy(true)
    await mapWithConcurrency(targets, CONCURRENCY, async ({ it, index }) => {
      setStatus(index, { status: 'uploading', error: null })
      try {
        const fd = new FormData()
        fd.append('file', it.file)
        fd.append('location_id', locationId)
        const res = await fetch('/api/invoices-inbox', { method: 'POST', body: fd })
        const j = await res.json().catch(() => ({}))
        if (!res.ok || !j.success) throw new Error(j.error || NOT_KNOWN)
        setStatus(index, { status: 'done', error: null })
      } catch (e) {
        setStatus(index, { status: 'error', error: changeProblem(e) })
        throw e
      }
    })
    setBusy(false)
    onUploaded?.()
  }

  const counts = items.reduce((acc, it) => { acc[it.status] = (acc[it.status] || 0) + 1; return acc }, {})
  const uploadable = (counts.pending || 0) + (counts.error || 0)
  const needsLocation = !locationId

  return (
    <div className="border-t border-un1t-border pt-3">
      <Button variant="ghost" className={`-mx-2 w-full justify-between px-2 ${TOUCH}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>Bulk upload invoices</span>
        <span className="font-normal text-un1t-subtle">{open ? 'Hide' : 'Add files'}</span>
      </Button>

      {open && (
        <div className="space-y-3 pt-2">
          {locations.length > 1 && (
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-un1t-text">Upload to location</span>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className={FIELD}>
                <option value="">Select a location…</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}

          {/* Drop zone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files) }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            aria-label="Add invoice files"
            className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center text-sm transition-colors ${
              dragging ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border'
            }`}
          >
            <UploadCloud size={22} className="text-un1t-subtle" aria-hidden="true" />
            <p className="text-un1t-text">Drop PDFs or images here, or choose files</p>
            <p className="text-un1t-subtle">PDF, JPEG, PNG, GIF or WebP, up to 25 MB each</p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => { addFiles(e.target.files); e.target.value = '' }}
            />
          </div>

          {items.length > 0 && (
            <>
              <ul className="max-h-60 divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border">
                {items.map((it, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate text-un1t-text">{it.file.name}</span>
                    {it.status === 'uploading' && <Tag>Uploading</Tag>}
                    {it.status === 'done' && <Tag tone="mint">Uploaded</Tag>}
                    {(it.status === 'error' || it.status === 'invalid') && (
                      <span className={it.error === NOT_KNOWN ? 'w-full text-un1t-danger' : 'text-un1t-danger'}>{it.error}</span>
                    )}
                    {it.status === 'pending' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="max-md:h-11 max-md:w-11"
                        onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label={`Remove ${it.file.name}`}
                      >
                        <X size={16} aria-hidden="true" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-un1t-subtle" role="status">
                  {[
                    counts.done && `${counts.done} uploaded`,
                    counts.error && `${counts.error} not uploaded or not known`,
                    counts.invalid && `${counts.invalid} skipped`,
                    uploadable && `${uploadable} ready`,
                  ].filter(Boolean).join(' · ')}
                </p>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" className={TOUCH} onClick={() => setItems([])} disabled={busy}>Clear</Button>
                  <Button className={TOUCH} onClick={startUpload} disabled={busy || uploadable === 0 || needsLocation} title={needsLocation ? 'Pick a location first' : undefined}>
                    {busy ? 'Uploading…' : `Upload ${uploadable}`}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
