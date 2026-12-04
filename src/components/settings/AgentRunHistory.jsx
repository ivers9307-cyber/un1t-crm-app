'use client'

// MCPAGENT.2 — a job's history on the Agent access card (spec 2.6): the last
// 30 runs (when, outcome, cost, people emailed, with those skipped and those
// whose email could not be sent) and, per run, the tools it called (tool,
// worked or the error code, duration). Loaded when it opens.
// The stored brief never comes here: the route answers the outcome, the cost
// and the tool names only.
//
// BRIEFRESEND.1 — an open run that made a brief offers "Send again": the same
// stored brief, emailed to one person picked from the job's list.
//
// This is the leaf of the three job components, so it also holds what they
// share: the request helper, the status labels and how a time and a cost read.

import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

/** How a run's status reads, on the job row and in the history. */
export const RUN_STATUS_LABELS = Object.freeze({
  ok: 'Sent',
  plain: 'Sent as a plain list',
  failed: 'Failed',
  missed: 'Missed (more than 3 hours late)',
  skipped_cap: 'Skipped: spend ceiling reached',
  skipped_off: 'Skipped: Agent access is off',
  running: 'Running',
})

/**
 * What a run came to, in words. A brief that was built and emailed to nobody
 * (an empty day, or a list with nobody on it) is not "Sent".
 */
export function runOutcomeLabel(run) {
  const label = RUN_STATUS_LABELS[run?.status] || run?.status || ''
  const built = run?.status === 'ok' || run?.status === 'plain'
  if (built && !(Number(run?.emailed_count) > 0)) {
    return run.status === 'plain' ? 'Plain list ready, nobody emailed' : 'Ready, nobody emailed'
  }
  return label
}

const REQUEST_FAILED = 'Could not reach the server just now.'

/**
 * One request to the org-agents routes. Never throws: `{ ok, data, error }`.
 * The server's own sentence is shown as given; `fallback` covers an answer
 * that could not be read.
 */
export async function callAgentApi(method, path, body, fallback = REQUEST_FAILED) {
  try {
    const res = await fetch(`/api/settings/org-agents${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) return { ok: false, error: json?.error || fallback }
    return { ok: true, data: json.data }
  } catch {
    return { ok: false, error: fallback }
  }
}

/** An instant as a date and a time, as the other settings cards show one. */
export function formatWhen(iso) {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })
}

/** A cost in cents (it may be a fraction of a cent) as euro. */
export function formatCost(cents) {
  const n = Number(cents)
  return `€${((Number.isFinite(n) ? n : 0) / 100).toFixed(2)}`
}

export const ErrorLine = ({ children }) => (children
  ? <p role="alert" className="text-xs text-red-700 bg-red-500/10 rounded px-2 py-1">{children}</p>
  : null)

const cell = 'px-2 py-1.5 align-top'

/** One stored brief, sent again to one person on the job's list. */
function SendAgain({ agentId, jobId, runId, people }) {
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  const [error, setError] = useState(null)
  const selectId = `brief-send-again-${runId}`

  if (people.length === 0) return <p className="text-un1t-subtle">Nobody on this job&apos;s list can be sent the brief.</p>

  const send = async () => {
    setBusy(true)
    setNote(null)
    setError(null)
    const out = await callAgentApi('POST', `/${agentId}/jobs/${jobId}/runs/${runId}/resend`, { profile_id: picked }, 'Could not send the brief just now.')
    setBusy(false)
    if (!out.ok) return setError(out.error)
    const name = out.data?.sent_to || people.find((person) => person.id === picked)?.full_name || 'them'
    setNote(`Sent to ${name}.`)
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="text-un1t-muted">Send this brief again to</label>
        <select
          id={selectId}
          value={picked}
          onChange={(event) => { setPicked(event.target.value); setNote(null); setError(null) }}
          className="rounded border border-un1t-border bg-white px-2 py-1 text-xs text-un1t-text"
        >
          <option value="">Choose a person</option>
          {people.map((person) => <option key={person.id} value={person.id}>{person.full_name || 'Unnamed person'}</option>)}
        </select>
        <button
          type="button"
          disabled={!picked || busy}
          onClick={send}
          className="rounded border border-un1t-border px-2 py-1 font-medium text-un1t-text hover:bg-un1t-surface disabled:opacity-50"
        >
          {busy ? 'Sending' : 'Send again'}
        </button>
      </div>
      <p className="text-un1t-subtle">Only that person is emailed. The brief is the one already written.</p>
      {note && <p role="status" className="text-emerald-700">{note}</p>}
      <ErrorLine>{error}</ErrorLine>
    </div>
  )
}

/** "3 (1 skipped, 1 failed)": the people emailed, then only the counts above zero. */
function emailed(run) {
  const sent = run.emailed_count ?? 0
  const notes = [
    run.skipped_recipients > 0 ? `${run.skipped_recipients} skipped` : null,
    run.failed_recipients > 0 ? `${run.failed_recipients} failed` : null,
  ].filter(Boolean)
  return notes.length > 0 ? `${sent} (${notes.join(', ')})` : String(sent)
}

/**
 * @param {object} props
 * @param {string} props.agentId
 * @param {string} props.jobId
 * @param {Array<{ id: string, full_name: string | null, qualifies: boolean }>} [props.recipients] the job's list;
 *        those who qualify can be sent a stored brief again
 */
export default function AgentRunHistory({ agentId, jobId, recipients = [] }) {
  const sendable = recipients.filter((person) => person.qualifies)
  const [runs, setRuns] = useState(null)
  const [error, setError] = useState(null)
  const [openId, setOpenId] = useState(null)

  useEffect(() => {
    let live = true
    callAgentApi('GET', `/${agentId}/jobs/${jobId}/runs`, undefined, 'Could not load the history just now.').then((out) => {
      if (!live) return
      if (out.ok) setRuns(out.data?.runs || [])
      else setError(out.error)
    })
    return () => { live = false }
  }, [agentId, jobId])

  if (error) return <ErrorLine>{error}</ErrorLine>
  if (runs === null) return <p className="text-xs text-un1t-subtle">Loading the history.</p>
  if (runs.length === 0) return <p className="text-xs text-un1t-subtle">No runs yet.</p>

  return (
    <div className="overflow-x-auto rounded-md border border-un1t-border bg-white">
      <table className="w-full text-left text-xs text-un1t-text">
        <thead className="text-un1t-muted">
          <tr className="border-b border-un1t-border">
            <th scope="col" className={`${cell} font-medium`}>When</th>
            <th scope="col" className={`${cell} font-medium`}>Outcome</th>
            <th scope="col" className={`${cell} font-medium`}>Cost</th>
            <th scope="col" className={`${cell} font-medium`}>People emailed</th>
          </tr>
        </thead>
        {runs.map((run) => {
          const open = openId === run.id
          const Chevron = open ? ChevronDown : ChevronRight
          return (
            <tbody key={run.id} className="border-b border-un1t-border last:border-b-0">
              <tr>
                <td className={cell}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : run.id)}
                    className="inline-flex items-center gap-1 text-left hover:underline"
                  >
                    <Chevron className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {formatWhen(run.started_at)}
                  </button>
                </td>
                <td className={cell}>
                  <span>{runOutcomeLabel(run)}</span>
                  {run.status === 'failed' && run.error_code && (
                    <span className="ml-1.5 font-mono text-[11px] text-un1t-muted">{run.error_code}</span>
                  )}
                </td>
                <td className={cell}>{formatCost(run.cost_cents)}</td>
                <td className={cell}>{emailed(run)}</td>
              </tr>
              {open && (
                <tr>
                  <td colSpan={4} className="px-2 pb-2 pl-6">
                    {run.calls?.length > 0 ? (
                      <ul className="flex flex-col gap-0.5 text-un1t-muted">
                        {run.calls.map((call, index) => (
                          <li key={index}>{`${call.tool} · ${call.ok ? 'Worked' : (call.error_code || 'Failed')} · ${call.duration_ms ?? 0} ms`}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-un1t-subtle">No tool calls.</p>
                    )}
                    {run.has_brief && <div className="mt-2"><SendAgain agentId={agentId} jobId={jobId} runId={run.id} people={sendable} /></div>}
                  </td>
                </tr>
              )}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}
