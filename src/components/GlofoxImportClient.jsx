'use client'

import { useCallback, useMemo, useState } from 'react'
import { Button, Field, Stat } from '@/components/ui'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import { chipClasses } from './field-classes'
import { changeProblem, readProblem } from './money/answers'
import { FULL } from './staff-form/parts'
import BatchResult from './glofox-import/BatchResult'
import RecentRuns from './glofox-import/RecentRuns'
import { ActionTag, ACTIONS, CardButton } from './glofox-import/parts'

// GLOFOX2.3 — interactive import UI on top of /api/glofox/bulk-sync.
//
// State machine per page session:
//   idle        — operator hasn't done anything
//   previewing  — bulk-sync dry_run=true in flight
//   previewed   — preview complete, "Apply" enabled
//   applying    — single-batch dry_run=false in flight
//   paginating  — auto-paginate loop running
//   done        — final batch returned has_more=false
//   error       — last call threw / returned !ok
//
// All state lives in component memory — no localStorage. If the
// browser closes mid-loop, anything already committed stays
// committed (per-batch atomicity). Operator restarts from the
// current `skip` value on reload.

const ALL_LEAD_STATUSES = [
  'COLD', 'TOUR', 'NO_SALE_TOUR',
  'TRIAL', 'NO_SALE_TRIAL',
  'MEMBER', 'LEAD',
]

const EMPTY_SUMMARY = { create: 0, update: 0, leave: 0, ambiguous: 0, invalid: 0, error: 0 }

// Nobody is added twice: a member already here is found by their Glofox id.
const NOT_KNOWN = 'No answer came back, so it is not known whether this page was saved. Preview it again to see what is left to do before applying.'

// The counts and `recentRuns` are null when they could not be read.
export default function GlofoxImportClient({
  activeLocationId,
  activeLocationName,
  crmContactsLinked,
  crmContactsTotal,
  recentRuns,
  zone = null,
}) {
  // ── Mode + filter form state ────────────────────────────────
  const [mode, setMode] = useState('glofox_pull') // 'glofox_pull' | 'crm_resync'
  const [leadStatuses, setLeadStatuses] = useState([]) // empty = no filter
  const [modifiedSince, setModifiedSince] = useState('') // YYYY-MM-DD
  const [skip, setSkip] = useState(0)
  const [limit, setLimit] = useState(50)

  // ── Run state ───────────────────────────────────────────────
  const [phase, setPhase] = useState('idle')
  const [error, setError] = useState(null)
  const [previewResult, setPreviewResult] = useState(null) // last bulk-sync response
  const [cumulative, setCumulative] = useState({ ...EMPTY_SUMMARY, leads_processed: 0, pages_fetched: 0, started_at: null })
  const [cancelRequested, setCancelRequested] = useState(false)

  const filterBody = useMemo(() => {
    const filters = {}
    if (leadStatuses.length > 0) filters.lead_status = leadStatuses
    if (modifiedSince) {
      const sec = Math.floor(new Date(modifiedSince + 'T00:00:00Z').getTime() / 1000)
      if (Number.isFinite(sec)) filters.modified = { start: sec }
    }
    return filters
  }, [leadStatuses, modifiedSince])

  // Single-batch fetch — used by both Preview and Apply paths.
  // GLOFOX2.7 — mode controls source: 'glofox_pull' iterates
  // /2.0/members; 'crm_resync' iterates already-linked CRM
  // contacts (re-fetching each from Glofox).
  const callBulkSync = useCallback(async ({ dryRun, atSkip }) => {
    const res = await fetch('/api/glofox/bulk-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location_id: activeLocationId,
        mode,
        filters: mode === 'glofox_pull' ? filterBody : {},
        pagination: { skip: atSkip, limit },
        dry_run: dryRun,
      }),
    })
    // A gateway kill (function timeout, 502/504) returns plain text/HTML, not
    // JSON — parse defensively so the operator sees an actionable message
    // instead of a raw SyntaxError (the 2026-07-03 "JSON error" report).
    let json
    try {
      json = await res.json()
    } catch {
      if (res.status === 504 || res.status === 502) {
        throw new Error(`The page took too long and was cut off (HTTP ${res.status}). Lower the page size and retry. Members already processed were saved.`)
      }
      throw new Error(`Unexpected non-JSON response (HTTP ${res.status}). Retry, or check the Vercel logs if it persists.`)
    }
    if (!json.ok) throw new Error(json.error || 'bulk-sync failed')
    return json
  }, [activeLocationId, mode, filterBody, limit])

  // ── Actions ─────────────────────────────────────────────────

  async function preview() {
    setPhase('previewing')
    setError(null)
    setPreviewResult(null)
    try {
      const json = await callBulkSync({ dryRun: true, atSkip: skip })
      setPreviewResult(json)
      setPhase('previewed')
    } catch (e) {
      setError(readProblem(e, 'the preview'))
      setPhase('error')
    }
  }

  async function applyOne() {
    setPhase('applying')
    setError(null)
    try {
      const json = await callBulkSync({ dryRun: false, atSkip: skip })
      setPreviewResult(json)
      // Move skip forward so the operator can keep paginating manually.
      const nextSkip = skip + (json.fetched || 0)
      setSkip(nextSkip)
      // Roll into cumulative (single-batch counts here).
      setCumulative((c) => addToCumulative(c, json))
      setPhase(json.has_more ? 'idle' : 'done')
    } catch (e) {
      setError(changeProblem(e, NOT_KNOWN))
      setPhase('error')
    }
  }

  async function autoPaginate() {
    setPhase('paginating')
    setError(null)
    setCancelRequested(false)
    setCumulative({ ...EMPTY_SUMMARY, leads_processed: 0, pages_fetched: 0, started_at: new Date().toISOString() })

    let currentSkip = skip
    while (true) {
      if (cancelRequested) {
        setPhase('idle')
        return
      }
      let json
      try {
        json = await callBulkSync({ dryRun: false, atSkip: currentSkip })
      } catch (e) {
        setError(changeProblem(e, NOT_KNOWN))
        setPhase('error')
        return
      }
      setPreviewResult(json)
      setCumulative((c) => addToCumulative(c, json))
      currentSkip += (json.fetched || 0)
      setSkip(currentSkip)
      if (!json.has_more || (json.fetched || 0) < limit) break
    }
    setPhase('done')
  }

  function reset() {
    setPhase('idle')
    setError(null)
    setPreviewResult(null)
    setCumulative({ ...EMPTY_SUMMARY, leads_processed: 0, pages_fetched: 0, started_at: null })
    setSkip(0)
    setCancelRequested(false)
  }

  function toggleLeadStatus(s) {
    setLeadStatuses((prev) => prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s])
  }

  const isBusy = phase === 'previewing' || phase === 'applying' || phase === 'paginating'

  // ── Render ──────────────────────────────────────────────────

  const total = previewResult?.total_available
  const share = total > 0 ? Math.min(100, Math.round(100 * cumulative.leads_processed / total)) : null

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
        <Stat label="Active location" value={activeLocationName || '—'} className="break-words" />
        <Stat label="CRM contacts at location" value={crmContactsTotal?.toLocaleString()} />
        <Stat label="Linked to Glofox" value={crmContactsLinked?.toLocaleString()} />
        <Stat label="Last cron run"
              value={recentRuns === null ? null : recentRuns[0]?.started_at ? timeAgo(recentRuns[0].started_at) : 'never'} />
      </div>

      {/* GLOFOX2.7 — Mode toggle. Same Preview/Apply/Auto-paginate
          buttons drive whichever source the operator picks. */}
      <FormSection title="Source">
        <div className="grid gap-3 md:grid-cols-2">
          <SourceChoice
            on={mode === 'glofox_pull'}
            disabled={isBusy}
            onClick={() => { if (!isBusy) { setMode('glofox_pull'); reset() } }}
            title="Pull from Glofox"
          >
            Iterate every member at Stillorgan via /2.0/members. Use this for the initial backfill or to pick up new signups.
          </SourceChoice>
          <SourceChoice
            on={mode === 'crm_resync'}
            disabled={isBusy || !crmContactsLinked}
            onClick={() => { if (!isBusy) { setMode('crm_resync'); reset() } }}
            title={`Re-sync linked CRM contacts (${crmContactsLinked ?? 'not known'})`}
          >
            Iterate every CRM contact with a glofox_member_id and re-fetch their live Glofox state. Use this to validate sync changes immediately without waiting for the cron.
            {crmContactsLinked === 0 && ' No CRM contacts are linked to Glofox yet: pull some first.'}
            {crmContactsLinked == null && ' The number linked could not be read, so this is off. Reload the page to try again.'}
          </SourceChoice>
        </div>
      </FormSection>

      <FormSection title={mode === 'glofox_pull' ? 'Filter (optional)' : 'Pagination'}>
        {mode === 'glofox_pull' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div role="group" aria-labelledby="glofox-lead-status">
              <p id="glofox-lead-status" className="mb-1.5 text-sm font-medium text-un1t-text green:text-[15px]">Lead status (any)</p>
              <div className="flex flex-wrap items-center gap-2">
                {ALL_LEAD_STATUSES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={leadStatuses.includes(s)}
                    onClick={() => toggleLeadStatus(s)}
                    disabled={isBusy}
                    className={`${chipClasses(leadStatuses.includes(s))} disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-sm text-un1t-subtle">
                {leadStatuses.length === 0 && 'None picked, so every lead status is pulled. '}
                Applied client-side after fetching. Pages may show fewer members than the page size when a filter is set.
              </p>
            </div>
            <Field
              id="glofox-modified-since"
              label="Modified since (Glofox-side)"
              hint="Empty = pull every member. /2.0/members is sorted modified-DESC, so a date here is most efficient when used with Auto-paginate (we early-stop once we hit the cutoff)."
            >
              {(p) => <input {...p} type="date" value={modifiedSince} onChange={(e) => setModifiedSince(e.target.value)} disabled={isBusy} className={FULL} />}
            </Field>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 md:max-w-md">
          <Field id="glofox-skip" label="Skip">
            {(p) => (
              <input
                {...p}
                type="number"
                min={0}
                value={skip}
                onChange={(e) => setSkip(Math.max(0, parseInt(e.target.value || '0', 10)))}
                disabled={isBusy}
                className={FULL}
              />
            )}
          </Field>
          <Field id="glofox-limit" label="Limit (per page)" hint="Max 100 (Glofox API ceiling).">
            {(p) => (
              <input
                {...p}
                type="number"
                min={1}
                max={100}
                value={limit}
                onChange={(e) => setLimit(Math.min(100, Math.max(1, parseInt(e.target.value || '50', 10))))}
                disabled={isBusy}
                className={FULL}
              />
            )}
          </Field>
        </div>
        {mode === 'crm_resync' && (
          <p className="max-w-prose text-sm text-un1t-subtle">
            {crmContactsLinked} CRM contact{crmContactsLinked === 1 ? '' : 's'} linked to Glofox at this location. Each page re-fetches every contact&apos;s current Glofox state and re-applies the sync.
          </p>
        )}
      </FormSection>

      <FormSection title="Actions">
        <div className={ACTIONS}>
          <CardButton type="button" onClick={preview} loading={phase === 'previewing'} disabled={isBusy}>
            {phase === 'previewing' ? 'Previewing…' : 'Preview batch'}
          </CardButton>
          <Button type="button" onClick={applyOne} loading={phase === 'applying'} disabled={isBusy || phase !== 'previewed'}>
            {phase === 'applying' ? 'Applying…' : 'Apply this batch'}
          </Button>
          <CardButton type="button" onClick={autoPaginate} loading={phase === 'paginating'} disabled={isBusy}>
            {phase === 'paginating' ? 'Paginating…' : 'Auto-paginate (apply all)'}
          </CardButton>
          {phase === 'paginating' && (
            <CardButton type="button" onClick={() => setCancelRequested(true)}>Stop after current page</CardButton>
          )}
          <CardButton type="button" onClick={reset} disabled={isBusy} className="md:ml-auto">Reset</CardButton>
        </div>
        <p className="max-w-prose text-sm text-un1t-subtle">
          Preview a batch first to turn on Apply. Auto-paginate saves every page from the current skip to the last one, with no preview.
        </p>

        {error && <NoteStrip>{error}</NoteStrip>}

        {/* Cumulative progress (shown during/after auto-paginate) */}
        {(phase === 'paginating' || phase === 'done' || cumulative.pages_fetched > 0) && (
          <div className="space-y-3 border-t border-un1t-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium text-un1t-text">Cumulative progress</span>
              <span className="tabular-nums text-un1t-subtle">
                {cumulative.pages_fetched} page{cumulative.pages_fetched === 1 ? '' : 's'} ·{' '}
                {cumulative.leads_processed} member{cumulative.leads_processed === 1 ? '' : 's'}
                {total != null && <> · of ~{total.toLocaleString()} total</>}
              </span>
            </div>
            {share !== null && (
              <div className="h-2 overflow-hidden rounded-full bg-un1t-control-hover" aria-hidden="true">
                <div className="h-full bg-un1t-accent transition-all" style={{ width: `${share}%` }} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {Object.keys(EMPTY_SUMMARY).map((k) => <ActionTag key={k} action={k} count={cumulative[k] || 0} />)}
            </div>
          </div>
        )}
      </FormSection>

      {previewResult && <BatchResult result={previewResult} preview={phase === 'previewing' || phase === 'previewed'} />}

      <RecentRuns runs={recentRuns} zone={zone} />
    </div>
  )
}

/** One of the two places to read members from. */
function SourceChoice({ on, disabled, onClick, title, children }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      disabled={disabled}
      className={
        'flex flex-col justify-start rounded-lg border p-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent ' +
        'disabled:cursor-not-allowed disabled:opacity-60 ' +
        (on ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-un1t-bg hover:border-un1t-muted')
      }
    >
      <span className="flex items-center justify-between gap-2 font-medium text-un1t-text green:text-[15px]">
        {title}{on && <span className="shrink-0 text-sm font-semibold">Chosen</span>}
      </span>
      <span className="mt-0.5 block break-words text-un1t-subtle">{children}</span>
    </button>
  )
}

function addToCumulative(cum, json) {
  const next = { ...cum }
  next.pages_fetched = (next.pages_fetched || 0) + 1
  next.leads_processed = (next.leads_processed || 0) + (json.fetched || 0)
  for (const k of Object.keys(EMPTY_SUMMARY)) {
    next[k] = (next[k] || 0) + (json.summary?.[k] || 0)
  }
  return next
}

function timeAgo(iso) {
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return iso
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}
