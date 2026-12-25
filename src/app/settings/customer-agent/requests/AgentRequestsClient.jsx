'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { Copy, Check } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Loading, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { FULL, ON_CARD } from '@/components/staff-form/parts'
import SettingsPage from '@/components/settings/SettingsPage'
import { NOT_KNOWN } from '@/components/money/answers'
import { ROWS, Section } from '@/components/admin/parts'
import { formatMoneyMinor } from '@/lib/money-format'
import { isStuckExecuting, retryOffered } from '@/lib/agent/request-recovery'
import { whyFlagged, customerWords, accountLineFor, lookupLabel } from '@/lib/approvals/agent-request-why'
import { approvalSummary, explainFailure } from '@/lib/approvals/event-move-card'
import { BOOKING_KINDS } from '@shared/approvals-next-steps'
import UndoClearButton from '@/components/approvals/UndoClearButton'
import { undoClearRequest } from '@/lib/approvals/undo-clear-request'
import { formatInZone, resolveZone, zonedWallClockToInstant } from '@shared/zoned-time'

// RADAR-AGENT Phase 2 — operator approval queue. Manager+ reviews the
// pause / cancellation requests the customer agent captured, and decides:
// Approve, Decline, or (for cancellations) Save (retention kept them).
// The actual Glofox change is made by staff after approving.

const KIND_LABEL = { pause: 'Pause', cancellation: 'Cancellation', class_booking: 'Class booking', consultation: 'Consultation', membership_purchase: 'Membership purchase', event_move: 'Event move' }
const STATUS_TONE = { pending: 'apricot', approved: 'mint', declined: 'neutral', saved: 'plum', actioned: 'mint', failed: 'rose' }
const inboxHref = (r) => `/communications/inbox?c=${r.conversation_id}&ch=${r.channel === 'instagram' ? 'ig' : 'wa'}`
const CONVERSATION = `inline-flex min-h-[44px] items-center text-sm md:min-h-[32px] ${TEXT_LINK}`
// The row a link from Approvals points at.
const FOCUSED = 'rounded-lg outline outline-2 outline-offset-4 outline-un1t-accent'

// APPROVALSQ.3 — every stamp renders on the studio's clock (`zone`), never the
// browser's. A bare calendar date ('2026-12-01', a pause start) is a day, not an
// instant: it is read as noon on that day in the studio zone so no zone shifts it.
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/
function fmtDate(d, zone) {
  if (!d) return null
  try {
    const instant = CALENDAR_DAY.test(d) ? zonedWallClockToInstant(d, '12:00', zone) : new Date(d)
    // An impossible day (2026-02-30) solves to null; formatting null would print the epoch.
    if (instant == null) return d
    return formatInZone(instant, zone, { day: 'numeric', month: 'short', year: 'numeric' })
  } catch { return d }
}

// APPROVALSQ.2 — the decided row's "by Sarah, 14 Nov 2026, 16:20". No name
// (unknown decider, or a decision made on this page whose PATCH carries none)
// shows the date and time alone; a name is never invented.
function fmtDateTime(d, zone) {
  if (!d) return null
  const dt = new Date(d)
  if (Number.isNaN(dt.getTime())) return null
  return formatInZone(dt, zone, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
function decidedByText(r, zone) {
  const when = fmtDateTime(r.decided_at, zone)
  if (r.decided_by_name && when) return `by ${r.decided_by_name}, ${when}`
  if (r.decided_by_name) return `by ${r.decided_by_name}`
  return when
}

const TITLE = 'Agent requests'

export default function AgentRequestsClient({ timezone = null }) {
  const zone = resolveZone(timezone)
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)
  const [focusId, setFocusId] = useState(null)
  // APPROVALSQ.5 — rows cleared quietly in THIS visit, id -> when the answer
  // arrived (their Undo window runs from there). A row cleared before this
  // page opened has no entry and no Undo.
  const [clearedAt, setClearedAt] = useState({})

  async function load() {
    try {
      const res = await fetch('/api/agent/membership-requests').then(r => r.json())
      if (res.success) { setRequests(res.requests || []); setLoadFailed(false) }
      else { setError(res.error || 'Could not load the requests.'); setLoadFailed(true) }
    } catch { setError('Could not load the requests. Reload the page to try again.'); setLoadFailed(true) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  // Deep-link focus: /approvals links here with ?focus=<requestId>. Read it
  // client-side (avoids a Suspense boundary) and scroll the row into view +
  // highlight it once loaded, so a one-click jump lands on the right request.
  useEffect(() => {
    try { setFocusId(new URLSearchParams(window.location.search).get('focus')) } catch { /* no-op */ }
  }, [])
  useEffect(() => {
    if (!focusId || loading) return
    const el = document.getElementById(`agent-req-${focusId}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [focusId, loading, requests])

  // APPROVALSQ.1 — `silent` is the quiet clear ("Clear, don't notify"): the
  // route closes the request and sends the customer nothing. One request per
  // click, enforced by a ref (state would lag a fast double click).
  const inFlight = useRef(false)
  async function decide(id, status, { silent = false, note = '' } = {}) {
    if (inFlight.current) return
    inFlight.current = true
    setBusyId(id)
    setError(null)
    try {
      const res = await fetch(`/api/agent/membership-requests/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(silent ? { status, silent: true, decision_note: note.trim() || null } : { status }),
      })
      const j = await res.json()
      if (j.success) {
        if (silent) setClearedAt(m => ({ ...m, [id]: Date.now() }))
        setRequests(rs => rs.map(r => r.id === id ? {
          ...r,
          status: j.request.status,
          decided_at: j.request.decided_at,
          decided_by_name: null, // the PATCH carries no name; never invent one
          // The cleared label is read off details, so take them back on a clear.
          ...(silent ? { details: j.request.details ?? r.details, decision_note: j.request.decision_note ?? null } : {}),
        } : r))
      } else setError(j.error || 'Failed to update')
    } catch { setError(NOT_KNOWN) }
    finally { inFlight.current = false; setBusyId(null) }
  }

  // APPROVALSQ.5 — take a quiet clear back: the route puts the request back to
  // the state it was cleared from, so it returns to its own list with its
  // normal buttons. A 409 means it can no longer be undone: drop the button.
  async function undo(id) {
    if (inFlight.current) return
    inFlight.current = true
    setBusyId(id)
    setError(null)
    try {
      const res = await undoClearRequest(id)
      if (res.ok) {
        setClearedAt(m => { const { [id]: _gone, ...rest } = m; return rest })
        setRequests(rs => rs.map(r => r.id === id ? {
          ...r,
          status: res.request.status,
          decided_at: res.request.decided_at ?? null,
          decision_note: res.request.decision_note ?? null,
          details: res.request.details ?? {},
        } : r))
      } else {
        setError(res.error)
        if (res.status === 409) setClearedAt(m => { const { [id]: _gone, ...rest } = m; return rest })
      }
    } finally { inFlight.current = false; setBusyId(null) }
  }

  if (loading) return <SettingsPage title={TITLE}><Loading /></SettingsPage>

  const pending = requests.filter(r => r.status === 'pending')
  // MIA-REVIEW.3 — approvals whose execution crashed mid-flight (claimed as
  // 'approved', never actioned or failed). They used to be invisible and
  // unrecoverable: the customer was told the team would confirm and nothing
  // was ever booked. Approving again retries the execution.
  const stuck = requests.filter(r => isStuckExecuting(r, Date.now()))
  // AGENT-RETRY.1 — failed executions whose retry still makes sense (class
  // not started yet, or failed recently) get their own actionable section
  // instead of dying silently in the Decided list.
  const failedRetryable = requests.filter(r => retryOffered(r, Date.now()))
  const liftedIds = new Set([...stuck, ...failedRetryable].map(r => r.id))
  const decided = requests.filter(r => r.status !== 'pending' && !liftedIds.has(r.id))

  const card = (r, extra) => (
    <RequestCard zone={zone} key={r.id} r={r} busy={busyId === r.id} onDecide={decide} focused={r.id === focusId} {...extra} />
  )
  return (
    <SettingsPage
      title={TITLE}
      context="From the customer agent and the booking flows. Approving a class booking completes it for you. For a pause or a cancellation, make the change in Glofox after approving."
    >
      {error && <NoteStrip className="mb-6">{error}</NoteStrip>}
      <div className="space-y-10">
        {stuck.length > 0 && (
          <Section title="Needs a retry" hint="These were approved but the booking never completed (the request timed out or crashed part-way). The customer has not been confirmed. Approve again to re-run it.">
            <div className={ROWS}>{stuck.map(r => card(r))}</div>
          </Section>
        )}

        {failedRetryable.length > 0 && (
          <Section title="Failed: fix and retry" hint="These were approved but Glofox rejected the action, so the customer has NOT been confirmed. Fix the problem in Glofox (each one says what went wrong), then retry.">
            <div className={ROWS}>{failedRetryable.map(r => card(r, { retryMode: true, canClear: true }))}</div>
          </Section>
        )}

        {!(loadFailed && requests.length === 0) && (
          <Section title="Waiting for you">
            {pending.length === 0
              ? <p className="text-sm text-un1t-subtle">No pending requests.</p>
              : <div className={ROWS}>{pending.map(r => card(r, { canClear: true }))}</div>}
          </Section>
        )}

        {decided.length > 0 && (
          <Section title="Decided">
            <ul className={ROWS}>
              {decided.map(r => (
                <li key={r.id} id={`agent-req-${r.id}`} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm ${r.id === focusId ? FOCUSED : ''}`}>
                  <span className="min-w-0 text-un1t-text">
                    <span className="font-medium">{r.contacts?.name || r.contacts?.first_name || 'Unknown'}</span>, {KIND_LABEL[r.kind] || r.kind}
                    {decidedByText(r, zone) && <span className="block text-un1t-subtle">{decidedByText(r, zone)}</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    <Tag tone={r.details?.cleared?.silent ? 'neutral' : STATUS_TONE[r.status]}>
                      {r.details?.cleared?.silent ? 'Cleared, customer not told' : r.status}
                    </Tag>
                    {r.conversation_id && <Link href={inboxHref(r)} className={CONVERSATION}>Open conversation</Link>}
                    {r.details?.cleared?.silent && clearedAt[r.id] != null && (
                      <UndoClearButton startedAt={clearedAt[r.id]} disabled={busyId === r.id} onClick={() => undo(r.id)} />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </SettingsPage>
  )
}

// AGENT-REQ-UX.1 — click-to-copy contact detail for the Glofox lookup.
function CopyValue({ value }) {
  const [copied, setCopied] = useState(false)
  if (!value) return null
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch { /* clipboard unavailable — the value is still visible to select */ }
      }}
      title="Copy"
      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-un1t-control px-3 text-sm text-un1t-text hover:bg-un1t-control-hover md:min-h-[32px]"
    >
      <span className="select-all">{value}</span>
      {copied ? <Check size={14} aria-label="Copied" className="text-tone-mint-ink" /> : <Copy size={14} aria-hidden="true" className="text-un1t-subtle" />}
    </button>
  )
}

function RequestCard({ zone, r, busy, onDecide, focused = false, retryMode = false, canClear = false }) {
  // APPROVALSQ.1 — the clear needs a confirm step; it never fires from one click.
  const [clearOpen, setClearOpen] = useState(false)
  const [clearNote, setClearNote] = useState('')
  const name = r.contacts?.name || r.contacts?.first_name || 'Unknown member'
  const d = r.details || {}
  const isCancel = r.kind === 'cancellation'
  // AGENT-REQ-UX.1 — machine flag codes (class bookings) become operator
  // copy; the customer's own words render as a quote, never as a code.
  const why = whyFlagged(r)
  const said = customerWords(r)
  // AGENT-RETRY.1 — what Glofox rejected and what to fix before retrying.
  const failWhy = retryMode ? explainFailure(r) : null
  // AGENT-FUNNEL-CREDITS.1 — what the account can book with.
  const account = accountLineFor(r, r.contacts)
  return (
    <div id={`agent-req-${r.id}`} className={`py-4 ${focused ? FOCUSED : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-un1t-text">{name}</span>
        <Tag tone={isCancel ? 'rose' : 'neutral'}>{KIND_LABEL[r.kind] || r.kind}</Tag>
        {d.paid && <Tag tone="mint">Paid {formatMoneyMinor(d.amount_cents, d.currency)}</Tag>}
        {isCancel && r.retention_flagged && <Tag tone="plum">Retention</Tag>}
        <span className="text-sm text-un1t-subtle">{fmtDate(r.created_at, zone)}{r.channel ? `, via ${r.channel}` : ''}</span>
      </div>

      <div className="mb-3 mt-1 space-y-1 text-sm text-un1t-subtle">
        {r.kind === 'pause' && (d.start_date || d.end_date) && (
          <p>{d.start_date ? `From ${fmtDate(d.start_date, zone)}` : ''}{d.end_date ? ` to ${fmtDate(d.end_date, zone)}` : ''}</p>
        )}
        {isCancel && d.desired_date && <p>Requested date: {fmtDate(d.desired_date, zone)}</p>}
        {isCancel && d.requested_end_date && <p>Ends: {fmtDate(d.requested_end_date, zone)}{d.result?.local_planned_end_date ? ` · Glofox: ${fmtDate(d.result.local_planned_end_date, zone)}` : ''}</p>}
        {d.source === 'cancellation_form' && <p>Submitted through the cancellation form{d.pause_taken ? ' (chose a pause instead)' : ''}.</p>}
        {/* EVENT-MOVE.7 — Mia's move request: one-line summary (web-only module). */}
        {r.kind === 'event_move' && <p>{approvalSummary(r)}</p>}
        {(r.kind === 'class_booking' || r.kind === 'consultation') && (d.class_name || d.class_time) && (
          <p>{d.class_name || (r.kind === 'consultation' ? 'Consultation' : 'Class')}{d.class_time ? ` · ${d.class_time}` : ''}</p>
        )}
        {account && (
          <p>
            <span className="font-semibold text-un1t-text">Account:</span> {account}
          </p>
        )}
        {failWhy && (
          <p className="text-un1t-danger">
            <span className="font-semibold">What went wrong:</span> {failWhy}
          </p>
        )}
        {why && (
          <p>
            <span className="font-semibold text-un1t-text">Why it needs review:</span> {why}
          </p>
        )}
        {said && (
          <p className="border-l-2 border-un1t-border pl-3">
            <span className="font-semibold text-un1t-text">Customer said:</span> “{said}”
          </p>
        )}
        {!why && !said && !d.start_date && !d.end_date && !d.desired_date && !d.class_name && !d.class_time && (
          <p>No further detail captured.</p>
        )}
        {(r.contacts?.email || r.contacts?.phone) && (
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <span className="text-un1t-subtle">{lookupLabel(r)}</span>
            <CopyValue value={r.contacts?.email} />
            <CopyValue value={r.contacts?.phone} />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" className="max-md:h-11" onClick={() => onDecide(r.id, 'approved')} disabled={busy}>
          {retryMode ? 'Fixed it, retry' : 'Approve'}
        </Button>
        {!retryMode && isCancel && (
          <Button type="button" variant="secondary" size="sm" className="max-md:h-11" onClick={() => onDecide(r.id, 'saved')} disabled={busy}>Saved (kept)</Button>
        )}
        {/* Decline on a failed row would 409 (the claim is pending-only) —
            retry mode offers only the retry. */}
        {!retryMode && (
          <Button type="button" variant="secondary" size="sm" className="max-md:h-11" onClick={() => onDecide(r.id, 'declined')} disabled={busy}>Decline</Button>
        )}
        {canClear && !clearOpen && (
          <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={() => setClearOpen(true)} disabled={busy}>Clear, don&apos;t notify</Button>
        )}
        {r.conversation_id && <Link href={inboxHref(r)} className={CONVERSATION}>Open conversation</Link>}
      </div>
      {canClear && clearOpen && (
        <div className="mt-3 max-w-md space-y-3 rounded-xl bg-un1t-surface p-4">
          {(BOOKING_KINDS.has(r.kind) || r.kind === 'consultation') && r.status !== 'failed' && (
            <p className="text-sm text-tone-apricot-ink">Mia told this customer the team would confirm. Clearing sends them nothing.</p>
          )}
          <p className="text-sm text-un1t-subtle">Closes this request. The customer is sent nothing.</p>
          <input value={clearNote} onChange={(e) => setClearNote(e.target.value)} aria-label="Note" placeholder="Note (optional)" className={FULL} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="danger" size="sm" className="max-md:h-11" disabled={busy} onClick={() => onDecide(r.id, 'declined', { silent: true, note: clearNote })}>
              {busy ? 'Clearing…' : "Clear, don't notify"}
            </Button>
            <Button type="button" variant="secondary" size="sm" className={ON_CARD} disabled={busy} onClick={() => setClearOpen(false)}>Back</Button>
          </div>
        </div>
      )}
    </div>
  )
}
