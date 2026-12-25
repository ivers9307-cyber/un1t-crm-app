'use client'

// CLASS-TIMER PR1 — basic coach control. Pick a template, Start, then
// Pause/Resume/Skip/Stop; the live readout uses the same pure engine the TV
// banner does. PR1 ships preset templates only; the rich segment editor is PR2.

import { useEffect, useMemo, useState } from 'react'
import { Play, Pause, Square, SkipForward, SkipBack, Plus, Pencil, Trash2 } from 'lucide-react'
import { Button, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { buildTimeline, computeEffectiveElapsedMs, resolveTimerState, SEG_COLOR } from '@/lib/class-timer'
import { createBrowserClient } from '@/lib/supabase'
import TimerTemplateEditor from '@/components/TimerTemplateEditor'

const POLL_MS = 2000

// Ready-made structures so there's something to run before the PR2 editor lands.
const PRESETS = [
  { name: 'Tabata — 8 × (20/10)', structure: [
    { kind: 'segment', label: 'Get ready', type: 'prep', seconds: 10 },
    { kind: 'round', count: 8, segments: [
      { label: 'Work', type: 'work', seconds: 20 },
      { label: 'Rest', type: 'rest', seconds: 10 },
    ] },
  ] },
  { name: 'Intervals — 10 × (45/15)', structure: [
    { kind: 'segment', label: 'Get ready', type: 'prep', seconds: 10 },
    { kind: 'round', count: 10, segments: [
      { label: 'Work', type: 'work', seconds: 45 },
      { label: 'Rest', type: 'rest', seconds: 15 },
    ] },
  ] },
  { name: 'EMOM — 10 min', structure: [
    { kind: 'round', count: 10, segments: [{ label: 'Minute', type: 'work', seconds: 60 }] },
  ] },
  { name: '32 min — 2 × 16 (45/15) + water', structure: [
    { kind: 'round', count: 16, segments: [
      { label: 'Work', type: 'work', seconds: 45 },
      { label: 'Rest', type: 'rest', seconds: 15 },
    ] },
    { kind: 'segment', label: 'Water break', type: 'rest', seconds: 120 },
    { kind: 'round', count: 16, segments: [
      { label: 'Work', type: 'work', seconds: 45 },
      { label: 'Rest', type: 'rest', seconds: 15 },
    ] },
  ] },
]

export default function TimerControlClient({ locationId }) {
  const [templates, setTemplates] = useState([])
  const [listState, setListState] = useState('loading') // 'loading' | 'ready' | 'failed'
  const [ask, askDialog] = useAsk()
  const [run, setRun] = useState(null)
  const [suggestion, setSuggestion] = useState(null) // { className, template } | null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(null) // null | 'new' | template object

  async function loadTemplates() {
    try {
      const r = await fetch(`/api/timer/templates?location_id=${locationId}`, { cache: 'no-store' })
      const j = await r.json()
      if (j.success) { setTemplates(j.templates || []); setListState('ready') }
      else setListState((v) => (v === 'ready' ? v : 'failed'))
    } catch { setListState((v) => (v === 'ready' ? v : 'failed')) }
  }
  async function loadActive() {
    try {
      const r = await fetch(`/api/timer/active?location_id=${locationId}`, { cache: 'no-store' })
      const j = await r.json()
      if (j.success) {
        setRun(j.run || null)
        setSuggestion(!j.run && j.suggested_template
          ? { className: j.live_class?.class_name, template: j.suggested_template }
          : null)
      }
    } catch { /* transient */ }
  }

  useEffect(() => {
    loadTemplates()
    loadActive()
    const t = setInterval(loadActive, POLL_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId])

  // TIMER-PUSH.1 — realtime nudge: another device starting/controlling the
  // run pings `timer:<locationId>`; re-fetch immediately instead of waiting
  // out the 2s poll (which stays as the fallback).
  useEffect(() => {
    if (!locationId) return undefined
    let client
    try { client = createBrowserClient() } catch { return undefined }
    const chan = client.channel(`timer:${locationId}`)
    chan.on('broadcast', { event: 'timer' }, () => loadActive())
    chan.subscribe()
    return () => { client.removeChannel(chan) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId])

  async function createPreset(preset) {
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/timer/templates', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, name: preset.name, structure: preset.structure }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Could not create template')
      await loadTemplates()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  async function start(templateId) {
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/timer/runs', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, template_id: templateId }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Could not start')
      setRun(j.run)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  async function control(action, direction) {
    if (!run) return
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/timer/runs/${run.id}/control`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, direction }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Action failed')
      setRun(j.run?.status === 'stopped' ? null : j.run)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  async function deleteTemplate(id) {
    if (!(await ask({ title: 'Delete this timer?', confirmLabel: 'Delete the timer', cancelLabel: 'Keep it', danger: true }))) return
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/timer/templates/${id}`, { method: 'DELETE' })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Could not delete')
      await loadTemplates()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const existingNames = new Set(templates.map((t) => t.name))

  return (
    <div className="max-w-3xl space-y-8">
      {error && <NoteStrip>{error}</NoteStrip>}

      {!run && suggestion && (
        <SuggestionBanner suggestion={suggestion} busy={busy} onStart={() => start(suggestion.template.id)} />
      )}

      {run ? (
        <RunControl run={run} busy={busy} onControl={control} />
      ) : (
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-un1t-text green:font-bold">Start a timer</h2>
            <Button variant="secondary" size="sm" icon={Plus} className="max-md:h-11" onClick={() => setEditing('new')}>New timer</Button>
          </div>
          {listState === 'loading' ? (
            <Loading label="Loading the timers…" />
          ) : listState === 'failed' ? (
            <NoteStrip>
              <p>Could not load the timers.</p>
              <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={loadTemplates}>Try again</Button>
            </NoteStrip>
          ) : templates.length === 0 ? (
            <p className="text-sm text-un1t-subtle">No timers yet. Build one, or quick-add a preset below.</p>
          ) : (
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {templates.map((t) => (
                <li key={t.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-base font-semibold text-un1t-text">{t.name}</p>
                    <p className="text-sm tabular-nums text-un1t-subtle">{fmtClock((t.total_seconds || 0) * 1000)} total</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button icon={Play} className="h-11 max-sm:flex-1 sm:order-last sm:ml-1" disabled={busy} onClick={() => start(t.id)} aria-label={`Start ${t.name}`}>Start</Button>
                    <Button variant="ghost" size="icon" icon={Pencil} className="h-11 w-11" disabled={busy} onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`} />
                    <Button variant="ghost" size="icon" icon={Trash2} className="h-11 w-11" disabled={busy} onClick={() => deleteTemplate(t.id)} aria-label={`Delete ${t.name}`} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {!run && (
        <section>
          <h2 className="text-lg font-semibold text-un1t-text green:font-bold">Quick add a preset</h2>
          <p className="mt-1 text-sm text-un1t-subtle">Add a common format, then change it with the editor.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <Button key={p.name} variant="secondary" size="sm" icon={Plus} className="max-md:h-11" disabled={busy || existingNames.has(p.name)} onClick={() => createPreset(p)}>
                {p.name.replace(' — ', ': ')}{existingNames.has(p.name) ? ' (added)' : ''}
              </Button>
            ))}
          </div>
        </section>
      )}

      {editing && (
        <TimerTemplateEditor
          locationId={locationId}
          initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={() => { setEditing(null); loadTemplates() }}
        />
      )}
      {askDialog}
    </div>
  )
}

// CLASS-TIMER PR4 — "DR1VE is live → load its timer?" prompt shown when a class
// is on now and a template is tagged for it (no run active).
function SuggestionBanner({ suggestion, busy, onStart }) {
  const { className, template } = suggestion
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-tone-mint p-4 text-tone-mint-ink sm:flex-row sm:items-center sm:justify-between green:rounded-[16px]">
      <div className="min-w-0">
        <p className="text-base font-semibold">{className} is on now</p>
        <p className="mt-0.5 text-sm">
          Load “{template.name}” ({fmtClock((template.total_seconds || 0) * 1000)})?
        </p>
      </div>
      <Button icon={Play} className="h-11 shrink-0" disabled={busy} onClick={onStart}>Load timer</Button>
    </section>
  )
}

// Finger-tall at every width: a coach presses these mid-class.
const BIG = 'h-14'

function RunControl({ run, busy, onControl }) {
  const timeline = useMemo(
    () => (run?.structure_snapshot ? buildTimeline(run.structure_snapshot) : null),
    [run],
  )
  const [, force] = useState(0)
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 250)
    return () => clearInterval(t)
  }, [])
  if (!timeline) return null
  const nowMs = Date.now() // coach device clock is online + fine for control
  const st = resolveTimerState(timeline, computeEffectiveElapsedMs(run, nowMs))
  const paused = run.status === 'paused'
  const tint = st.currentStep ? (SEG_COLOR[st.currentStep.type] || '#64748B') : '#64748B'

  return (
    <section className="rounded-xl border border-un1t-border bg-un1t-surface p-4 sm:p-5 green:rounded-[16px] green:border-0">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 break-words text-lg font-semibold text-un1t-text">{run.name || 'Class timer'}</h2>
        {paused ? <Tag tone="apricot">Paused</Tag> : !st.finished && <Tag tone="mint">Running</Tag>}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-6xl font-bold tabular-nums text-un1t-text">
          {st.finished ? 'Done' : fmtClock(st.segmentRemainingMs)}
        </span>
        {!st.finished && (
          <span className="inline-flex items-center gap-2 text-xl font-semibold text-un1t-text">
            {/* The same colour the TV shows for this part. */}
            <span className="h-4 w-4 rounded-full" style={{ backgroundColor: tint }} aria-hidden="true" />
            {st.currentStep?.label}
          </span>
        )}
      </div>
      <p className="mt-2 text-sm tabular-nums text-un1t-subtle">
        {st.roundCount ? `Round ${st.roundIndex} of ${st.roundCount} · ` : ''}
        {st.nextStep && !st.finished ? `next: ${st.nextStep.label} ${fmtClock(st.nextStep.seconds * 1000)} · ` : ''}
        {fmtClock(st.totalElapsedMs)} gone, {fmtClock(st.totalRemainingMs)} left
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:items-center">
        {paused ? (
          <Button size="lg" icon={Play} className={`${BIG} max-sm:col-span-2`} disabled={busy} onClick={() => onControl('resume')}>Resume</Button>
        ) : (
          <Button size="lg" icon={Pause} className={`${BIG} max-sm:col-span-2`} disabled={busy} onClick={() => onControl('pause')}>Pause</Button>
        )}
        <Button variant="secondary" size="lg" icon={SkipBack} className={BIG} disabled={busy} onClick={() => onControl('skip', 'prev')}>Prev</Button>
        <Button variant="secondary" size="lg" icon={SkipForward} className={BIG} disabled={busy} onClick={() => onControl('skip', 'next')}>Next</Button>
        <Button variant="danger" size="lg" icon={Square} className={`${BIG} max-sm:col-span-2 sm:ml-auto`} disabled={busy} onClick={() => onControl('stop')}>Stop</Button>
      </div>
    </section>
  )
}

// ms → "m:ss"
function fmtClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
