'use client'

// The screens of the contact import wizard, one per step. All state and every
// request stay in ContactImportWizard.jsx.

import Link from 'next/link'
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Download, FileText, Upload } from 'lucide-react'
import { Button, Field, Loading, Stat, Table } from '@/components/ui'
import { IMPORT_FIELDS } from '@/lib/contact-import'
import { INPUT, TEXT_LINK } from '../field-classes'

const FIELD_OPTIONS = [
  { value: '', label: '(skip column)' },
  ...IMPORT_FIELDS.map(f => ({ value: f.key, label: f.label })),
]

const STEPS = [['upload', 'Upload'], ['map', 'Map fields'], ['review', 'Review'], ['done', 'Done']]

export function Steps({ stage }) {
  const idx = STEPS.findIndex(([s]) => s === stage)
  return (
    <ol className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {STEPS.map(([s, label], i) => (
        <li key={s} aria-current={i === idx ? 'step' : undefined} className={`flex items-center gap-2 ${i <= idx ? 'font-semibold text-un1t-text' : 'text-un1t-subtle'}`}>
          <span className={`grid h-6 w-6 place-items-center rounded-full text-xs ${i <= idx ? 'bg-un1t-accent text-white' : 'bg-un1t-control text-un1t-subtle'}`}>
            {i + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  )
}

// The two buttons at the foot of a step, the one that moves on last.
function StageActions({ children }) {
  return <div className="flex flex-col-reverse gap-2 border-t border-un1t-border pt-4 sm:flex-row sm:justify-end">{children}</div>
}

export function UploadStage({ onFile, batchTag, setBatchTag, downloadTemplate, locations, locationId, setLocationId }) {
  return (
    <div className="space-y-5">
      {locations?.length > 1 && (
        <Field
          id="contact-import-location"
          label="Target location"
          hint="Imported contacts land here. Email matching is per location: the same email at two studios stays as two contacts."
        >
          {(p) => (
            <select {...p} value={locationId} onChange={(e) => setLocationId(e.target.value)} className={`${INPUT} w-full`}>
              {locations.map(l => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          )}
        </Field>
      )}

      <label
        htmlFor="contact-import-file"
        className="block cursor-pointer rounded-xl border-2 border-dashed border-un1t-border bg-un1t-surface p-8 text-center focus-within:border-un1t-accent hover:border-un1t-muted"
      >
        <Upload size={28} className="mx-auto mb-2 text-un1t-subtle" aria-hidden="true" />
        <div className="font-semibold text-un1t-text">Click to choose a CSV</div>
        <div className="mt-1 text-sm text-un1t-subtle">Up to 5,000 rows per import</div>
        <input
          id="contact-import-file"
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </label>

      <Field
        id="contact-import-tag"
        label="Tag this batch as (optional, comma-separated)"
        hint="Stamped on every imported contact. Useful for segmenting and retargeting later."
      >
        {(p) => (
          <input
            {...p}
            type="text"
            value={batchTag}
            onChange={(e) => setBatchTag(e.target.value)}
            placeholder="lead_magnet_jan26, cold_lead"
            className={`${INPUT} w-full`}
          />
        )}
      </Field>

      <Button variant="secondary" size="sm" icon={Download} onClick={downloadTemplate}>Download CSV template</Button>
    </div>
  )
}

export function MapStage({ headers, rows, mapping, setMapping, mappedFieldCount, onBack, onNext, busy }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-un1t-subtle">
        {rows.length} row{rows.length === 1 ? '' : 's'} detected · {mappedFieldCount} field{mappedFieldCount === 1 ? '' : 's'} mapped
      </p>
      <Table
        className="max-h-80 overflow-auto"
        rowKey={h => h}
        rows={headers}
        columns={[
          { key: 'col', header: 'CSV column', render: h => h, className: 'font-medium' },
          { key: 'sample', header: 'Sample value', render: h => rows[0]?.[h] ?? '', className: 'max-w-[200px] truncate !text-un1t-subtle' },
          {
            key: 'field',
            header: 'Maps to',
            render: h => (
              <select
                aria-label={`${h} maps to`}
                value={mapping[h] || ''}
                onChange={(e) => setMapping({ ...mapping, [h]: e.target.value || null })}
                className={`${INPUT} w-full min-w-[150px]`}
              >
                {FIELD_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            ),
          },
        ]}
      />
      <StageActions>
        <Button variant="secondary" icon={ArrowLeft} onClick={onBack} disabled={busy}>Back</Button>
        <Button icon={ArrowRight} onClick={onNext} loading={busy}>{busy ? 'Validating…' : 'Run dry-run'}</Button>
      </StageActions>
    </div>
  )
}

function Conflict({ row: r, choice, onChoice }) {
  return (
    <li className="py-3 text-sm">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 break-words text-un1t-text">
          Row {r.row_number} · <span className="text-un1t-subtle">{r.email}</span>
          {r.match_key === 'glofox_member_id' && (
            <span className="text-un1t-subtle"> (matched on Glofox ID)</span>
          )}
        </div>
        <select
          aria-label={`What to do with row ${r.row_number}`}
          value={choice}
          onChange={(e) => onChoice(e.target.value)}
          className={`${INPUT} max-w-full`}
        >
          <option value="row_wins">Row wins (overwrite)</option>
          <option value="preserve_existing">Preserve existing (fill empties only)</option>
          <option value="skip">Skip this row</option>
        </select>
      </div>
      <ul className="space-y-0.5 break-words text-un1t-subtle">
        {r.conflicts.map((c, i) => (
          <li key={i}>
            {c.field}: <span className="line-through">{String(c.existing)}</span> →{' '}
            <span className={choice === 'preserve_existing' ? 'line-through' : 'font-medium text-un1t-text'}>
              {String(c.incoming)}
            </span>
          </li>
        ))}
      </ul>
    </li>
  )
}

export function ReviewStage({ preview, batchTag, resolutions, setResolutions, locationName, onBack, onCommit, busy }) {
  if (!preview) return null
  const { summary, rows } = preview
  const errored = rows.filter(r => r.action === 'errored')
  const skipped = rows.filter(r => r.action === 'skipped')
  const conflicted = rows.filter(r => r.conflicts?.length > 0)

  function setResolution(rowNumber, value) {
    setResolutions(prev => ({ ...prev, [rowNumber]: value }))
  }
  function setAllConflicts(value) {
    const next = {}
    for (const c of conflicted) next[c.row_number] = value
    setResolutions(prev => ({ ...prev, ...next }))
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Create" value={summary.to_create} />
        <Stat label="Update" value={summary.to_update} />
        <Stat label="Skip" value={summary.to_skip} />
        <Stat label="Error" value={summary.to_error} danger={summary.to_error > 0} />
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-un1t-subtle">
        {locationName && <span>Target: <strong className="text-un1t-text">{locationName}</strong></span>}
        {batchTag && <span>Tag: <strong className="text-un1t-text">{batchTag}</strong></span>}
        {summary.with_conflicts > 0 && (
          <span className="text-tone-apricot-ink">{summary.with_conflicts} row{summary.with_conflicts === 1 ? ' has' : 's have'} conflicts</span>
        )}
      </div>

      {/* Conflict resolution UI — only when there's at least one. */}
      {conflicted.length > 0 && (
        <section className="border-t border-un1t-border pt-4">
          <h3 className="font-semibold text-un1t-text">Conflicts</h3>
          <p className="mt-0.5 text-sm text-un1t-subtle">
            {conflicted.length} update row{conflicted.length === 1 ? '' : 's'} differ from existing values. Pick a resolution per row, or set all at once.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setAllConflicts('row_wins')}>All: row wins</Button>
            <Button variant="secondary" size="sm" onClick={() => setAllConflicts('preserve_existing')}>All: preserve</Button>
            <Button variant="secondary" size="sm" onClick={() => setAllConflicts('skip')}>All: skip</Button>
          </div>
          <ul className="mt-2 max-h-72 divide-y divide-un1t-border overflow-auto">
            {conflicted.slice(0, 100).map(r => (
              <Conflict key={r.row_number} row={r} choice={resolutions[r.row_number] || 'row_wins'} onChoice={(v) => setResolution(r.row_number, v)} />
            ))}
            {conflicted.length > 100 && (
              <li className="py-3 text-sm text-un1t-subtle">
                …and {conflicted.length - 100} more conflict rows. Use the bulk buttons above to set them in one click.
              </li>
            )}
          </ul>
        </section>
      )}

      {(errored.length > 0 || skipped.length > 0) && (
        <section className="border-t border-un1t-border pt-4 text-sm">
          <h3 className="mb-1 text-base font-semibold text-un1t-text">Issues</h3>
          <ul className="max-h-48 space-y-1 overflow-auto">
            {[...errored, ...skipped].slice(0, 50).map(r => (
              <li key={r.row_number} className={r.action === 'errored' ? 'text-un1t-danger' : 'text-tone-apricot-ink'}>
                Row {r.row_number}{r.email ? ` (${r.email})` : ''}: {r.error}
              </li>
            ))}
            {(errored.length + skipped.length) > 50 && (
              <li className="text-un1t-subtle">…and {(errored.length + skipped.length) - 50} more</li>
            )}
          </ul>
        </section>
      )}

      <StageActions>
        <Button variant="secondary" icon={ArrowLeft} onClick={onBack} disabled={busy}>Back</Button>
        <Button icon={Upload} onClick={onCommit} loading={busy} disabled={summary.to_create === 0 && summary.to_update === 0}>
          {busy ? 'Importing…' : `Import ${summary.to_create + summary.to_update} contacts`}
        </Button>
      </StageActions>
    </div>
  )
}

export function ProcessingStage({ result, onClose }) {
  if (!result) return null
  const minutes = Math.ceil((result.estimated_seconds || 60) / 60)
  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-un1t-surface p-6 text-center">
        <Loading inline size="lg" label="" className="mb-2" />
        <div className="text-base font-semibold text-un1t-text">Processing in the background</div>
        <p className="mt-1 text-sm text-un1t-subtle">
          Estimated {minutes} minute{minutes === 1 ? '' : 's'}. You can close this window; the import keeps running.
        </p>
      </div>
      <p className="text-center text-sm text-un1t-subtle">
        Track progress on the <Link href={`/contacts/imports/${result.import_id}`} className={TEXT_LINK}>batch detail page</Link>{' '}
        or in the <Link href="/contacts/imports" className={TEXT_LINK}>import history</Link>.
      </p>
      <StageActions><Button variant="secondary" onClick={onClose}>Close window</Button></StageActions>
    </div>
  )
}

export function DoneStage({ result, onDone }) {
  if (!result) return null
  if (result.failed) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl bg-tone-rose p-4 text-tone-rose-ink">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-semibold">Import failed</div>
            <p className="mt-0.5 text-sm">{result.error_message || 'The background worker reported an error. Check the import history for details.'}</p>
          </div>
        </div>
        <StageActions>
          <Button as={Link} variant="secondary" icon={FileText} href={`/contacts/imports/${result.import_id}`}>View batch</Button>
          <Button onClick={onDone}>Close</Button>
        </StageActions>
      </div>
    )
  }
  const hasErrors = (result.summary.errored || 0) > 0 || (result.summary.skipped || 0) > 0
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <CheckCircle2 size={28} className="shrink-0 text-tone-mint-ink" aria-hidden="true" />
        <div>
          <div className="font-semibold text-un1t-text">Import complete</div>
          <div className="text-sm text-un1t-subtle">{result.summary.total} row{result.summary.total === 1 ? '' : 's'} processed.</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Created" value={result.summary.created} />
        <Stat label="Updated" value={result.summary.updated} />
        <Stat label="Skipped" value={result.summary.skipped} />
        <Stat label="Errored" value={result.summary.errored} danger={result.summary.errored > 0} />
      </div>

      <StageActions>
        {hasErrors && (
          <Button as="a" variant="secondary" icon={Download} href={`/api/contacts/imports/${result.import_id}/error-csv`}>Download error rows</Button>
        )}
        <Button as="a" variant="secondary" icon={FileText} href={`/contacts/imports/${result.import_id}`}>View batch</Button>
        <Button onClick={onDone}>Done</Button>
      </StageActions>
    </div>
  )
}
