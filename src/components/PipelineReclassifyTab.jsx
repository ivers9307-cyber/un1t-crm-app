'use client'

// PIPELINE5.7 — operator-facing trigger for the classifier orchestrator.
//
// Two-step flow:
//   1. Preview (dry-run) — calls /api/admin/pipeline-reclassify with
//      dry_run=true. Shows the movement_matrix + sample list so the
//      operator can sanity-check before committing.
//   2. Commit — same endpoint, dry_run=false. Bulk-UPDATEs every
//      out-of-place deal and writes a real audit row to
//      pipeline_classification_runs.
//
// The dry-run is the answer to "I tweaked a PIPELINE_THRESHOLDS
// value (e.g. TRIAL_DONE_MIN_ATTENDED in pipeline-classifier.js),
// what will move?" — it shows the delta without touching the deals
// table.
// The same endpoint is what powers tonight's 03:30 cron; running
// the button just shifts the source string from 'cron' to
// 'backfill' / 'manual'.

import { useState } from 'react'
import { useStudioStages } from '@/lib/use-studio-stages'
import { Eye, Play } from 'lucide-react'
import { Button, Stat } from '@/components/ui'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import RecordTable from './requests/RecordTable'
import { useAsk } from './use-ask'
import { changeProblem, readProblem } from './money/answers'
import { ACTIONS, CardButton, HEADING, More } from './glofox-import/parts'

// FUNNEL.1 taxonomy — labels mirror the mig 350 stage rows.
export const STAGE_LABELS = {
  new_lead:     'New Leads',
  rebook:       'Rebook',
  first_class:  '1st Class Completed',
  second_class: '2nd Class Completed',
  trial_done:   'Trial Done',
  converted:    'Converted',
  member:       'Member',
  classpass:    'ClassPass',
  gympass:      'Gympass',
  dormant:      'Dormant',
  pack_member:  'Class Pack',
  cold_lead:    'Cold',
  // PIPE3 — the €39 Trial and Programmes boards (Stillorgan).
  paid_trial_new_lead:    '€39 Trial — New Leads',
  paid_trial_first_class: '€39 Trial — 1st Class',
  paid_trial_day_7:       '€39 Trial — Day 7',
  paid_trial_done:        '€39 Trial — Trial Done',
  paid_trial_converted:   '€39 Trial — Converted',
  programme_lead:         'Programmes — Lead',
  programme_first_class:  'Programmes — 1st Class Done',
  programme_converted:    'Programmes — Converted',
  '':           '(no deal yet)',
  // Legacy labels kept for the one-time FUNNEL.1 migration matrix
  // (migration-day runs render old-slug → new-stage rows in the
  // From column); safe to prune after mig 351.
  active_trial:      'Active Trial',
  hot_conversion:    'Hot Conversion',
  active_member:     'Active Member',
  at_risk_member:    'At Risk Member',
  classpass_active:  'ClassPass Active',
  lapsed:            'Lapsed',
  dormant_classpass: 'Dormant — ClassPass',
}

const NOT_KNOWN = 'No answer came back, so it is not known whether the deals were moved. Preview moves to see what is still out of place before committing again.'

function fmtSlug(slug, bySlug) {
  return STAGE_LABELS[slug] ?? bySlug?.get(slug)?.name ?? (slug || '—')
}

export default function PipelineReclassifyTab({ locationId = null }) {
  const { bySlug } = useStudioStages(locationId)
  const fmt = (slug) => fmtSlug(slug, bySlug)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(null) // 'preview' | 'commit' | null
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function run({ dryRun }) {
    setBusy(true)
    setMode(dryRun ? 'preview' : 'commit')
    setError(null)
    setResult(null)
    try {
      const r = await fetch('/api/admin/pipeline-reclassify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dry_run: dryRun, source: dryRun ? 'manual' : 'backfill' }),
      })
      const j = await r.json()
      if (!r.ok || j.ok === false) {
        setError(j.error || `HTTP ${r.status}`)
      } else {
        setResult(j)
      }
    } catch (e) {
      setError(dryRun ? readProblem(e, 'the preview') : changeProblem(e, NOT_KNOWN))
    } finally {
      setBusy(false)
    }
  }

  async function commit() {
    if (!(await ask({
      title: 'Commit the re-classification?',
      body: 'Commit will move every out-of-place deal to its classifier-recommended stage.',
      confirmLabel: 'Commit re-classification',
    }))) return
    run({ dryRun: false })
  }

  return (
    <div className="space-y-6">
      <FormSection title="Re-classify all contacts">
        <div className="max-w-prose space-y-2 text-sm text-un1t-subtle">
          <p>
            Runs the same engagement-aware classifier the nightly cron uses (03:30 Dublin),
            but immediately. Use this after a fresh threshold tweak in{' '}
            <code className="break-all">pipeline-classifier.js</code>{' '}
            or right after a bulk import so every deal is in the right column without waiting.
          </p>
          <p>
            <strong>Preview</strong> is a dry-run: it computes every move the classifier
            would make and shows you the from→to matrix without touching the deals table.
            <strong> Commit</strong> writes the moves and stamps an audit row.
            Both record nothing visible to non-master users.
          </p>
        </div>
        <div className={ACTIONS}>
          <CardButton type="button" icon={Eye} loading={busy && mode === 'preview'} disabled={busy} onClick={() => run({ dryRun: true })}>
            Preview moves
          </CardButton>
          <Button type="button" icon={Play} loading={busy && mode === 'commit'} disabled={busy} onClick={commit}>
            Commit re-classification
          </Button>
        </div>
      </FormSection>

      {error && (
        <NoteStrip>
          <p className="font-medium">{mode === 'preview' ? 'The preview did not finish' : 'The re-classification did not finish'}</p>
          <p>{error}</p>
        </NoteStrip>
      )}

      {result && <ResultPanel result={result} mode={mode} fmt={fmt} />}
      {askDialog}
    </div>
  )
}

function ResultPanel({ result, mode, fmt }) {
  const matrix = result.movement_matrix || {}
  const matrixRows = Object.entries(matrix).flatMap(
    ([from, tos]) => Object.entries(tos).map(([to, count]) => ({ from, to, count }))
  )
  matrixRows.sort((a, b) => b.count - a.count)
  const columns = [
    { key: 'from', header: 'From', render: (r) => <span className="text-un1t-subtle">{fmt(r.from)}</span> },
    { key: 'to', header: 'To', render: (r) => fmt(r.to) },
    { key: 'count', header: 'Count', align: 'right', render: (r) => <span className="font-medium">{r.count}</span> },
  ]

  return (
    <section className="space-y-4">
      <h2 role="status" className={HEADING}>
        {mode === 'preview' ? 'Preview' : 'Committed'}: {result.contacts_seen} contacts seen
      </h2>

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
        <Stat label="Contacts seen" value={result.contacts_seen ?? 0} />
        <Stat label="Deals to move" value={result.deals_moved ?? 0} />
        <Stat label="Already correct" value={result.deals_unchanged ?? 0} />
        <Stat label="New deals" value={result.deals_created ?? 0} />
        <Stat label="Errors" value={result.errors ?? 0} danger={result.errors > 0} />
      </div>

      {matrixRows.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No moves needed: every deal is already in the right stage.</p>
      ) : (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-un1t-text green:text-[15px]">Movement matrix</h3>
          <RecordTable columns={columns} rows={matrixRows} rowKey={(r) => `${r.from}>${r.to}`} />
        </div>
      )}

      {Array.isArray(result.samples) && result.samples.length > 0 && (
        <More title={`Sample moves (${result.samples.length})`} open>
          <ul className="space-y-1.5">
            {result.samples.map((s, i) => (
              <li key={i}>
                <span className="text-un1t-text">{s.contact_name || s.contact_id}</span>
                {' '}{fmt(s.from_slug)} → {fmt(s.to_slug)}
              </li>
            ))}
          </ul>
        </More>
      )}

      {result.run_id && <p className="break-words text-sm text-un1t-subtle">Audit run: {result.run_id}</p>}
    </section>
  )
}
