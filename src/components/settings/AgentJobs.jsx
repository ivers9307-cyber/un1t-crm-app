'use client'

// MCPAGENT.2 — the jobs of one agent, shown under its row on the Agent access
// card (spec 2.6): each job's kind, time, days and how many people it is
// emailed to, an on/off switch, Run now, the last run's outcome and cost,
// History, Edit and Remove. Loaded when the panel opens. Reads and writes go
// through /api/settings/org-agents/[id]/jobs (organisation admins only).
//
// Kind labels come from the GET: nothing here imports the job kinds, which
// carry the model's instructions and stay on the server.

import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import AgentJobDialog, { DAY_LABELS } from './AgentJobDialog'
import AgentRunHistory, { runOutcomeLabel, callAgentApi, formatWhen, formatCost, ErrorLine } from './AgentRunHistory'

const SAVE_FAILED = 'Could not save the job just now.'

/** ISO weekdays as words: a run of three or more is "Mon to Fri", anything else a list. */
export function formatDays(days) {
  const sorted = [...new Set(days || [])].filter((d) => DAY_LABELS[d - 1]).sort((a, b) => a - b)
  if (sorted.length === 0) return ''
  const consecutive = sorted.every((day, index) => index === 0 || day === sorted[index - 1] + 1)
  if (consecutive && sorted.length >= 3) return `${DAY_LABELS[sorted[0] - 1]} to ${DAY_LABELS[sorted.at(-1) - 1]}`
  return sorted.map((day) => DAY_LABELS[day - 1]).join(', ')
}

const peopleCount = (n) => (n === 1 ? '1 person' : `${n} people`)
const jobLine = (job) => [job.kind_label, job.local_time, formatDays(job.days), peopleCount(job.recipients?.length || 0)].join(' · ')
const lastRunLine = (run) => (run
  ? `${runOutcomeLabel(run)}, ${formatWhen(run.started_at)}, ${formatCost(run.cost_cents)}`
  : 'Not run yet')

function Switch({ checked, onClick, disabled, labelledBy }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-emerald-600' : 'bg-un1t-border'
      }`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </button>
  )
}

/**
 * @param {object} props
 * @param {string} props.agentId
 * @param {string} [props.agentName]  names the panel for a screen reader
 */
export default function AgentJobs({ agentId, agentName }) {
  const [jobs, setJobs] = useState(null)
  const [kinds, setKinds] = useState([])
  const [loadError, setLoadError] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // null = closed, 'new' = adding, else the id of the job being edited.
  const [dialog, setDialog] = useState(null)
  const [removingId, setRemovingId] = useState(null)
  const [historyId, setHistoryId] = useState(null)

  useEffect(() => {
    let live = true
    callAgentApi('GET', `/${agentId}/jobs`, undefined, 'Could not load the jobs just now.').then((out) => {
      if (!live) return
      if (out.ok) { setJobs(out.data?.jobs || []); setKinds(out.data?.kinds || []) } else setLoadError(out.error)
    })
    return () => { live = false }
  }, [agentId])

  const replace = (job) => setJobs((list) => list.map((j) => (j.id === job.id ? job : j)))
  const editing = dialog && dialog !== 'new' ? jobs?.find((j) => j.id === dialog) || null : null
  const removing = jobs?.find((j) => j.id === removingId) || null

  async function toggle(job) {
    setError(null)
    setBusy(true)
    const out = await callAgentApi('PATCH', `/${agentId}/jobs/${job.id}`, { enabled: !job.enabled }, SAVE_FAILED)
    setBusy(false)
    if (out.ok && out.data?.job) replace(out.data.job)
    else setError(out.error || SAVE_FAILED)
  }

  async function runNow(job) {
    setError(null)
    setBusy(true)
    const out = await callAgentApi('POST', `/${agentId}/jobs/${job.id}/run`, undefined, 'Could not queue the run just now.')
    setBusy(false)
    if (!out.ok) { setError(out.error); return }
    replace({ ...job, run_requested_at: out.data?.queued_at || new Date().toISOString() })
  }

  async function remove(job) {
    setBusy(true)
    const out = await callAgentApi('DELETE', `/${agentId}/jobs/${job.id}`, undefined, 'Could not remove the job just now.')
    setBusy(false)
    setRemovingId(null)
    if (!out.ok) { setError(out.error); return }
    setError(null)
    if (historyId === job.id) setHistoryId(null)
    setJobs((list) => list.filter((j) => j.id !== job.id))
  }

  function saved(job) {
    setJobs((list) => (list.some((j) => j.id === job.id) ? list.map((j) => (j.id === job.id ? job : j)) : [...list, job]))
    setDialog(null)
  }

  return (
    <section aria-label={agentName ? `Jobs of ${agentName}` : 'Jobs'} className="flex flex-col gap-2 rounded-lg bg-un1t-surface p-3">
      <h5 className="text-xs font-semibold text-un1t-text">Jobs</h5>

      {loadError ? (
        <ErrorLine>{loadError}</ErrorLine>
      ) : jobs === null ? (
        <p className="text-xs text-un1t-subtle">Loading the jobs.</p>
      ) : (
        <>
          {jobs.length === 0 && <p className="text-xs text-un1t-subtle">No jobs yet.</p>}

          {jobs.length > 0 && (
            <ul className="flex flex-col divide-y divide-un1t-border rounded-lg border border-un1t-border bg-white">
              {jobs.map((job) => {
                const lineId = `agent-job-${job.id}`
                const onId = `agent-job-on-${job.id}`
                const historyOpen = historyId === job.id
                const skipped = (job.recipients || []).filter((person) => !person.qualifies)
                return (
                  <li key={job.id} className="flex flex-col gap-2 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <div className="min-w-40 flex-1">
                        <p id={lineId} className="text-sm font-medium text-un1t-text break-words">{jobLine(job)}</p>
                        <p className="text-xs text-un1t-muted">{lastRunLine(job.last_run)}</p>
                        {job.run_requested_at && <p className="text-xs text-emerald-700">Queued. It starts within 5 minutes.</p>}
                        {skipped.map((person) => (
                          <p key={person.id} className="text-xs text-amber-700">
                            <span>{`${person.full_name || 'Unnamed person'}: `}</span>
                            <span>No longer qualifies, will be skipped</span>
                          </p>
                        ))}
                      </div>
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => runNow(job)}>Run now</Button>
                      <Button variant="ghost" size="sm" aria-expanded={historyOpen} onClick={() => setHistoryId(historyOpen ? null : job.id)}>History</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setError(null); setDialog(job.id) }}>Edit</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setError(null); setRemovingId(job.id) }}>Remove</Button>
                      <span className="inline-flex items-center gap-1.5">
                        <span id={onId} className="text-xs text-un1t-muted">{job.enabled ? 'On' : 'Off'}</span>
                        <Switch checked={job.enabled} disabled={busy} onClick={() => toggle(job)} labelledBy={`${onId} ${lineId}`} />
                      </span>
                    </div>
                    {historyOpen && <AgentRunHistory agentId={agentId} jobId={job.id} recipients={job.recipients || []} />}
                  </li>
                )
              })}
            </ul>
          )}

          <ErrorLine>{error}</ErrorLine>

          <div>
            <Button variant="secondary" size="sm" icon={Plus} onClick={() => { setError(null); setDialog('new') }}>Add job</Button>
          </div>
        </>
      )}

      {(dialog === 'new' || editing) && (
        <AgentJobDialog agentId={agentId} job={editing} kinds={kinds} onSaved={saved} onClose={() => setDialog(null)} />
      )}

      <Modal
        open={Boolean(removing)}
        onClose={() => setRemovingId(null)}
        title="Remove job"
        size="sm"
        footer={(
          <>
            <Button variant="secondary" size="sm" onClick={() => setRemovingId(null)}>Cancel</Button>
            <Button variant="danger" size="sm" loading={busy} onClick={() => remove(removing)}>Remove job</Button>
          </>
        )}
      >
        <p className="text-sm text-un1t-text">Remove this job? Its past briefs are kept.</p>
      </Modal>
    </section>
  )
}
