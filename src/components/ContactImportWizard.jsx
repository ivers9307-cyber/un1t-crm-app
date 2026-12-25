'use client'

// ContactImportWizard — master-only 4-step modal for the contacts
// page's "Import" button.
//
//   1. Upload — drop CSV + optional batch tag + download template
//   2. Map    — auto-mapped headers; operator can override
//   3. Review — server-side dry-run summary + per-row outcomes
//   4. Done   — final stats + error CSV download link
//
// Client-side parsing (parseCsv from src/lib/contact-import.js)
// means we send rows + mapping as JSON to the API, no double file
// upload between preview and commit.

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { Modal } from '@/components/ui'
import { parseCsv, autoMapHeaders, IMPORT_FIELD_KEYS, buildCsvTemplate } from '@/lib/contact-import'
import { DoneStage, MapStage, ProcessingStage, ReviewStage, Steps, UploadStage } from './contact-import/stages'

const STAGE_HELP = {
  upload: 'Upload a CSV. Email column is required; everything else is optional.',
  map: 'Map your CSV columns to contact fields. We pre-fill obvious matches.',
  review: 'Dry-run summary. Nothing is written until you click Import.',
  processing: 'Big import, running in the background. You can close this window and check the import history later.',
  done: 'Import complete. Any failed rows can be downloaded as CSV.',
}

export default function ContactImportWizard({ onClose, locations = [], defaultLocationId = null }) {
  const router = useRouter()
  const [stage, setStage] = useState('upload')
  const [filename, setFilename] = useState('')
  const [headers, setHeaders] = useState([])
  const [rows, setRows] = useState([])
  const [mapping, setMapping] = useState({})
  const [batchTag, setBatchTag] = useState('')
  const [locationId, setLocationId] = useState(defaultLocationId || locations[0]?.id || '')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null)
  // Per-row resolution decisions for the conflict UI on Review.
  // Keyed by row_number → 'row_wins' | 'preserve_existing' | 'skip'.
  const [resolutions, setResolutions] = useState({})
  const [result, setResult] = useState(null)

  function downloadTemplate() {
    const blob = new Blob([buildCsvTemplate()], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'un1t-contacts-template.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function onFile(file) {
    if (!file) return
    setError(null)
    setFilename(file.name)
    try {
      const text = await file.text()
      const parsed = parseCsv(text)
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        setError('CSV is empty or malformed.')
        return
      }
      if (parsed.rows.length > 50000) {
        setError(`Too many rows (${parsed.rows.length}). Max is 50,000 per import — split the file and run multiple batches.`)
        return
      }
      setHeaders(parsed.headers)
      setRows(parsed.rows)
      setMapping(autoMapHeaders(parsed.headers))
      setStage('map')
    } catch (e) {
      setError(e.message || 'Failed to read file')
    }
  }

  const mappedFieldCount = useMemo(
    () => new Set(Object.values(mapping).filter(v => IMPORT_FIELD_KEYS.includes(v))).size,
    [mapping],
  )
  const hasEmailMapping = useMemo(
    () => Object.values(mapping).some(v => v === 'email'),
    [mapping],
  )

  async function runPreview() {
    setError(null)
    if (!hasEmailMapping) {
      setError('Email column is required — pick which CSV column contains the email.')
      return
    }
    if (!locationId) {
      setError('Pick a target location.')
      return
    }
    setBusy(true)
    setResolutions({}) // wipe stale resolutions from a previous run
    try {
      const r = await fetch('/api/contacts/import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mapping, rows,
          batch_tag: batchTag || undefined,
          location_id: locationId,
        }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Preview failed (${r.status})`)
        return
      }
      setPreview(j.data)
      setStage('review')
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  async function runCommit() {
    setError(null)
    setBusy(true)
    try {
      const r = await fetch('/api/contacts/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mapping,
          rows,
          batch_tag: batchTag || undefined,
          source_filename: filename,
          location_id: locationId,
          resolutions,
        }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Import failed (${r.status})`)
        return
      }
      // Async path — server enqueued the job, runs in pg_cron.
      // Switch to a polling stage that watches the batch row.
      if (j.data.async) {
        setResult({ import_id: j.data.import_id, async: true, estimated_seconds: j.data.estimated_seconds })
        setStage('processing')
        pollAsync(j.data.import_id)
        return
      }
      setResult(j.data)
      setStage('done')
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  // Poll the batch endpoint every 3s while in 'processing'. Stop
  // when status flips to completed / failed / rolled_back, or
  // after 30 minutes (safety bound).
  async function pollAsync(importId) {
    const startedAt = Date.now()
    const HARD_LIMIT_MS = 30 * 60_000
    while (Date.now() - startedAt < HARD_LIMIT_MS) {
      await new Promise(r => setTimeout(r, 3000))
      try {
        const r = await fetch(`/api/contacts/imports/${importId}`, { cache: 'no-store' })
        const j = await r.json()
        if (!r.ok || j.success === false) continue
        const batch = j.data.batch
        if (batch.status === 'completed' || batch.status === 'failed') {
          setResult({
            import_id: importId,
            async: true,
            failed: batch.status === 'failed',
            error_message: batch.error_message,
            summary: {
              total: batch.total_rows,
              created: batch.created_count,
              updated: batch.updated_count,
              skipped: batch.skipped_count,
              errored: batch.errored_count,
            },
          })
          setStage('done')
          return
        }
      } catch {
        // Network blip — keep polling.
      }
    }
  }

  function done() {
    onClose()
    router.refresh()
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title="Import contacts" size="xl">
      <p className="mb-4 text-sm text-un1t-subtle">{STAGE_HELP[stage]}</p>

      <Steps stage={stage} />

      {error && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
        </div>
      )}

      {stage === 'upload' && (
        <UploadStage
          onFile={onFile}
          batchTag={batchTag}
          setBatchTag={setBatchTag}
          downloadTemplate={downloadTemplate}
          locations={locations}
          locationId={locationId}
          setLocationId={setLocationId}
        />
      )}

      {stage === 'map' && (
        <MapStage
          headers={headers}
          rows={rows}
          mapping={mapping}
          setMapping={setMapping}
          mappedFieldCount={mappedFieldCount}
          onBack={() => setStage('upload')}
          onNext={runPreview}
          busy={busy}
        />
      )}

      {stage === 'review' && (
        <ReviewStage
          preview={preview}
          batchTag={batchTag}
          resolutions={resolutions}
          setResolutions={setResolutions}
          locationName={locations.find(l => l.id === locationId)?.name}
          onBack={() => setStage('map')}
          onCommit={runCommit}
          busy={busy}
        />
      )}

      {stage === 'processing' && (
        <ProcessingStage result={result} onClose={done} />
      )}

      {stage === 'done' && (
        <DoneStage result={result} onDone={done} />
      )}
    </Modal>
  )
}
