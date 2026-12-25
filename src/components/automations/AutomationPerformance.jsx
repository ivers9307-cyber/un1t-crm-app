'use client'

// Performance / run-history section on the automation editor (/automations/[id]).
// Fetches /stats (funnel + per-step results) + /runs (the per-contact roster).
// Manager+ only — both endpoints 403 otherwise, in which case this section
// quietly hides. Isolated from the builder.
//
// Auto-refreshes every 30s while the tab is visible (operators sit on this
// page watching a test run move through the flow), plus a manual Refresh.
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { LogOut, Play, RefreshCw } from 'lucide-react'
import { Button, Loading, Stat, Tag } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import NoteStrip from '@/components/NoteStrip'
import { FRAME, SECTION, SECTION_TITLE } from '@/components/sequences/parts'
import { describeNode } from '@/lib/sequences/graph'
import { describeNextStep } from '@/lib/sequences/run-history'
import AutomationOutcomes from './AutomationOutcomes'

// Friendly labels for sequence_enrollments.source_type (how they got in).
const SOURCE_LABELS = {
  contact_created: 'New lead',
  un1t_account_created: 'New un1t.online account',
  un1t_paid_trial_purchased: '€39 trial bought',
  paid_trial_checkout_purchased: '€39 trial bought (checkout)',
  paid_trial_checkout_abandoned: '€39 trial checkout not paid',
  manual: 'Manual enrolment',
  booking_created: 'Booking',
  first_booking: 'First booking',
  tag_added: 'Tag added',
  pipeline_stage_change: 'Stage change',
  segment_added: 'Segment',
  segment_removed: 'Left segment',
  membership_state_change: 'Membership change',
  achievement_unlocked: 'Achievement',
  event_reminder: 'Event reminder',
  webhook: 'Webhook',
  anniversary: 'Anniversary',
  inactivity: 'Inactivity',
}
const sourceLabel = (s) => SOURCE_LABELS[s] || (s ? s.replace(/_/g, ' ') : 'Unknown start')

// Friendly labels for sequence_enrollments.exit_reason (why they left).
// The /stats route groups by this column and it is FREE TEXT, so the map
// can never be exhaustive — anything unmapped still renders legibly.
const EXIT_REASON_LABELS = {
  goal_met: 'Goal met',
  // SEQEXIT.1 — the audience filter is re-checked before every step.
  left_audience: 'No longer matched the audience',
  // SEQGAPS.1 — an operator pressed Exit on the roster below.
  manual_exit: 'Removed by staff',
  // TRIALABANDON.1 — an abandoned-checkout run ends when the person pays.
  trial_purchased: 'Bought the trial',
  unsubscribed: 'Unsubscribed',
  unspecified: 'Unspecified',
}
export const exitReasonLabel = (r) =>
  EXIT_REASON_LABELS[r] || (r ? r.replace(/_/g, ' ') : 'Unspecified')

// Where one person's run stands, in words.
const RUN_STATE = {
  active: ['Active', 'mint'],
  completed: ['Completed', 'neutral'],
  exited: ['Exited', 'neutral'],
  paused: ['Paused', 'apricot'],
}

function fmtWhen(v) {
  if (!v) return ''
  return new Date(v).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

// What an active enrolment is doing right now. The runner ticks every 5
// minutes, so an overdue next step means "on the next tick", not stuck.
function NextStepNote({ run }) {
  if (run.state !== 'active') return null
  const d = describeNextStep(run.next_step_at, Date.now())
  if (!d) return null
  return (
    <span className="text-sm text-un1t-subtle">
      {d.overdue
        ? 'Next step due now. It runs within 5 minutes'
        : d.minutes < 60
          ? `Next step in ~${d.minutes} min`
          : `Next step ${fmtWhen(run.next_step_at)}`}
    </span>
  )
}

// GATES-2 — `canManageEnrolments` (the page's `email`-at-the-sequence's-studio
// decision, the resume/exit routes' rule) gates Resume and Exit. Defaults closed.
export default function AutomationPerformance({ sequenceId, steps = [], canManageEnrolments = false }) {
  const [stats, setStats] = useState(null)
  // SEQCOUNTERS.1 — the last /stats answer failed. Shown only while there
  // are no good numbers yet; a failed refresh keeps the last good ones.
  const [statsFailed, setStatsFailed] = useState(false)
  const [runs, setRuns] = useState(null)
  // The last /runs answer failed: said, never "no one has enrolled yet".
  const [runsFailed, setRunsFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [resumingId, setResumingId] = useState(null)
  const [resumeError, setResumeError] = useState(null)
  const [exitingId, setExitingId] = useState(null)
  const [exitError, setExitError] = useState(null)
  const [exitNote, setExitNote] = useState(null)
  const aliveRef = useRef(true)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async (isRefresh) => {
    if (isRefresh) setRefreshing(true)
    try {
      const [sRes, rRes] = await Promise.all([
        fetch(`/api/sequences/${sequenceId}/stats`),
        fetch(`/api/sequences/${sequenceId}/runs`),
      ])
      if (sRes.status === 403 || rRes.status === 403) { if (aliveRef.current) setHidden(true); return }
      const s = await sRes.json().catch(() => ({}))
      const r = await rRes.json().catch(() => ({}))
      if (!aliveRef.current) return
      if (s?.success) {
        // SEQCOUNTERS.1 — enrolments: null means the counts could not be read
        // (never "nobody enrolled"). Keep the last good counts if we have
        // them; the per-step results still update.
        setStats((prev) => (s.data?.enrolments == null && prev?.enrolments
          ? { ...s.data, enrolments: prev.enrolments, exit_reasons: prev.exit_reasons }
          : s.data))
        setStatsFailed(false)
      } else {
        setStatsFailed(true)
      }
      if (r?.success) setRuns(r.data?.runs || [])
      setRunsFailed(!r?.success)
    } catch {
      /* network error — keep whatever we have */
      if (aliveRef.current) { setStatsFailed(true); setRunsFailed(true) }
    } finally {
      if (aliveRef.current) { setLoading(false); setRefreshing(false) }
    }
  }, [sequenceId])

  // SEQ-RESUME.1 — put a paused (MAX_ERRORS) enrollment back into the flow.
  // The route CAS-es on status='paused', so a double-click or a concurrent
  // resume comes back 409 — treated as "already resumed", not an error.
  const resume = useCallback(async (enrollmentId) => {
    setResumingId(enrollmentId)
    setResumeError(null)
    try {
      const res = await fetch(`/api/sequences/${sequenceId}/enrollments/${enrollmentId}/resume`, { method: 'POST' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok && res.status !== 409 && aliveRef.current) {
        setResumeError(j?.error || 'Resume failed')
      }
    } catch {
      if (aliveRef.current) setResumeError('Resume failed: network error')
    } finally {
      if (aliveRef.current) setResumingId(null)
      await load(true)
    }
  }, [sequenceId, load])

  // SEQGAPS.1 — take one contact out of the automation by hand, for when
  // neither the goal nor the audience fires. Irreversible and there is no
  // re-entry path, so it confirms by name first. The route CAS-es on
  // status IN ('active','paused'): a 409 means someone (or the scheduler)
  // got there first, which is a fact to state plainly, not an error.
  const exitRun = useCallback(async (run) => {
    const confirmed = await ask({
      title: `Exit ${run.contact_name} from this automation?`,
      body: 'They stop receiving its steps and there is no undo: putting them back means enrolling them again. '
        + 'A step already handed to the email or WhatsApp provider may still arrive.',
      confirmLabel: `Exit ${run.contact_name}`,
      cancelLabel: 'Keep them in',
      danger: true,
    })
    if (!confirmed) return
    setExitingId(run.id)
    setExitError(null)
    setExitNote(null)
    try {
      const res = await fetch(`/api/sequences/${sequenceId}/enrollments/${run.id}/exit`, { method: 'POST' })
      const j = await res.json().catch(() => ({}))
      if (!aliveRef.current) return
      if (res.status === 409) setExitNote(j?.error || 'They had already left this sequence.')
      else if (!res.ok) setExitError(j?.error || 'Exit failed')
    } catch {
      if (aliveRef.current) setExitError('Exit failed: network error')
    } finally {
      if (aliveRef.current) setExitingId(null)
      await load(true)
    }
  }, [sequenceId, load, ask])

  useEffect(() => {
    aliveRef.current = true
    load(false)
    // Light poll so a test run visibly advances without manual reloads.
    const t = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') load(true)
    }, 30000)
    return () => { aliveRef.current = false; clearInterval(t) }
  }, [load])

  if (hidden) return null

  const stepById = new Map(steps.map((st) => [st.id, st]))
  const en = stats?.enrolments
  const exitReasons = stats?.exit_reasons || {}
  const perStep = stats?.per_step || {}

  return (
    <section className="mt-8 max-w-7xl px-4 pb-10 md:px-8" aria-labelledby="flow-performance">
      <div className={FRAME}>
        <div className={`${SECTION} flex flex-wrap items-center justify-between gap-x-6 gap-y-3`}>
          <div className="min-w-0 flex-[1_1_240px]">
            <h2 id="flow-performance" className={SECTION_TITLE}>Performance</h2>
            <p className="text-sm text-un1t-subtle">Who&apos;s in this automation and where they are. Refreshes by itself every 30 seconds.</p>
          </div>
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => load(true)} disabled={refreshing} className="max-md:h-11">Refresh</Button>
        </div>

        {loading ? <div className={SECTION}><Loading /></div> : (
          <div className={`${SECTION} space-y-8`}>
            {/* SEQCOUNTERS.1 — an unknown number is said, never shown as 0. */}
            {!stats && statsFailed && <NoteStrip>Couldn&apos;t load this automation&apos;s results. Reload to try again.</NoteStrip>}
            {stats && stats.enrolments == null && <NoteStrip>Enrolment counts couldn&apos;t load. Reload to try again.</NoteStrip>}

            {en && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
                  <Stat label="Enrolled (all time)" value={en.total} />
                  <Stat label="Active now" value={en.active} />
                  <Stat label="Completed" value={en.completed} />
                  <Stat label="Exited" value={en.exited} />
                  {en.paused > 0 && <Stat label="Paused (errors)" value={en.paused} danger />}
                </div>
                {Object.keys(exitReasons).length > 0 && (
                  <p className="text-sm text-un1t-subtle">
                    Exits: {Object.entries(exitReasons).map(([r, n]) => `${exitReasonLabel(r)} (${n})`).join(' · ')}
                  </p>
                )}
              </div>
            )}

            {/* SEQOUTCOME.1 — bookings and purchases after a click, with a control. */}
            <AutomationOutcomes sequenceId={sequenceId} />

            {/* Enrolled contacts: the per-person run log */}
            <div className="space-y-2">
              <h3 className="text-base font-semibold text-un1t-text">Enrolled contacts</h3>
              {resumeError && <NoteStrip>{resumeError}</NoteStrip>}
              {exitError && <NoteStrip>{exitError}</NoteStrip>}
              {/* A 409 is not a failure — the CAS simply lost. Say so plainly. */}
              {exitNote && <p role="status" className="rounded-lg bg-un1t-control p-3 text-sm text-un1t-text">{exitNote}</p>}
              {runsFailed && (
                // Only one alert when the results failed as a whole.
                <p className="text-sm text-tone-rose-ink">
                  {runs ? 'The list could not be refreshed, so it may be out of date.' : 'The people in this automation could not be loaded.'} Press Refresh to try again.
                </p>
              )}
              {runs?.length === 0 && (
                <p className="text-sm text-un1t-subtle">No one has enrolled yet. Contacts appear here the moment the trigger fires.</p>
              )}
              {runs?.length > 0 && (
                <ul className="divide-y divide-un1t-border border-y border-un1t-border">
                  {runs.map((r) => (
                    <RunRow key={r.id} run={r} canManage={canManageEnrolments} resuming={resumingId === r.id} exiting={exitingId === r.id} onResume={resume} onExit={exitRun} />
                  ))}
                </ul>
              )}
              {runs?.length >= 50 && <p className="text-sm text-un1t-subtle">Showing the 50 most recent.</p>}
            </div>

            {/* Per-step results */}
            {Object.keys(perStep).length > 0 && (
              <div className="space-y-2">
                <h3 className="text-base font-semibold text-un1t-text">Per-step results</h3>
                <ul className="divide-y divide-un1t-border border-y border-un1t-border">
                  {Object.entries(perStep).map(([stepId, m]) => {
                    const st = stepById.get(stepId)
                    const label = st ? describeNode({ type: st.step_type, config: st.config }).summary : 'Step'
                    const isEmail = st?.step_type === 'email'
                    return (
                      <li key={stepId} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-0.5 py-2.5 text-sm">
                        <span className="min-w-0 break-words font-medium text-un1t-text">{label}</span>
                        <span className="tabular-nums text-un1t-subtle">
                          {m.sent} sent{isEmail ? ` · ${m.opened} opened · ${m.clicked} clicked` : ''}
                          {m.failed > 0 ? ` · ${m.failed} failed` : ''}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
      {askDialog}
    </section>
  )
}

function RunRow({ run: r, canManage, resuming, exiting, onResume, onExit }) {
  const [word, tone] = RUN_STATE[r.state] || [r.state, 'neutral']
  // The outcome already begins with the state's own word ("Exited: goal met"),
  // and a run that simply finished has nothing to add to its tag.
  const detail = r.state === 'active' ? r.stepLabel : r.outcome
  return (
    <li className="grid items-center gap-x-6 gap-y-2 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_200px]">
      <div className="min-w-0">
        {r.contact_id
          ? <Link href={`/contacts/${r.contact_id}`} className="relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3 max-md:after:content-[''] break-words text-[15px] font-semibold text-un1t-text underline-offset-4 hover:underline">{r.contact_name}</Link>
          : <p className="break-words text-[15px] font-semibold text-un1t-text">{r.contact_name}</p>}
        <p className="text-sm text-un1t-subtle">{sourceLabel(r.source_type)} · enrolled {fmtWhen(r.enrolled_at)}</p>
      </div>
      <div className="min-w-0 space-y-0.5">
        <Tag tone={tone}>{word}</Tag>
        {detail && detail.toLowerCase() !== r.state && <p className="break-words text-sm text-un1t-text">{detail}</p>}
        <NextStepNote run={r} />
      </div>
      {/* SEQGAPS.1 — only a live enrolment can be exited; the route CAS-es on
          the same two statuses. */}
      {canManage && (r.state === 'active' || r.state === 'paused') && (
        <div className="flex flex-wrap gap-2 md:justify-end">
          {r.state === 'paused' && (
            <Button variant="secondary" size="sm" icon={Play} onClick={() => onResume(r.id)} disabled={resuming} className="max-md:h-11">{resuming ? 'Resuming…' : 'Resume'}</Button>
          )}
          <Button variant="secondary" size="sm" icon={LogOut} onClick={() => onExit(r)} disabled={exiting} className="max-md:h-11">{exiting ? 'Exiting…' : 'Exit'}</Button>
        </div>
      )}
    </li>
  )
}
