// src/components/ApprovalActionCard.jsx
//
// INBOX-APPROVALS — an agent approval request rendered inline in a
// WA/IG thread. Pending: summary + customer note + decide buttons.
// Decided: compact status line + rule-based next steps (playbook in
// shared/approvals-next-steps). Decisions go through the same PATCH
// route as /settings/customer-agent/requests, so behaviour (Glofox
// execution, Mia's in-thread confirmation) is identical everywhere.
'use client'

import { useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Button, Tag, buttonClasses } from '@/components/ui'
import { INPUT, TOUCH } from '@/components/inbox/styles'
import { getNextSteps, buildDeclineDraft, DECLINE_REASONS, BOOKING_KINDS } from '@shared/approvals-next-steps'
// EVENT-MOVE.7 — event_move reads from the web-only module; every other kind
// falls through to the shared helpers (the phone shows a generic card for it
// until a later OTA).
import { approvalSummary, approvalKindLabel, explainFailure } from '@/lib/approvals/event-move-card'
import SequencePicker from '@/components/SequencePicker'
import { formatInZone, resolveZone } from '@shared/zoned-time'
import UndoClearButton from '@/components/approvals/UndoClearButton'
import { undoClearRequest } from '@/lib/approvals/undo-clear-request'

const STATUS_TONE = {
  pending: 'apricot', approved: 'mint', actioned: 'mint', saved: 'mint', declined: 'neutral', failed: 'rose',
}
const STATUS_LABELS = {
  pending: 'Needs approval', approved: 'Approved', actioned: 'Done',
  saved: 'Saved', declined: 'Declined', failed: 'Failed',
}

// APPROVALSQ.2 — "by Sarah, 14 Nov 2026, 16:20" (name unknown: just the time).
// APPROVALSQ.3 — rendered on the studio's clock (`zone`), never the browser's.
function decidedByLine(request, zone) {
  let when = null
  if (request.decided_at) {
    const d = new Date(request.decided_at)
    if (!Number.isNaN(d.getTime())) {
      when = formatInZone(d, zone, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    }
  }
  const name = request.decided_by_name || null
  if (name && when) return `by ${name}, ${when}`
  if (name) return `by ${name}`
  return when
}

export default function ApprovalActionCard({
  request: requestProp, contactId, locationId, contactFirstName, timezone = null,
  onDecided, onPrefillComposer, onOpenBookTab,
}) {
  const zone = resolveZone(timezone)
  // APPROVALSQ.5 — what an undo put back, laid over the prop so the card
  // reads the request as restored even if the parent has not caught up.
  // It is dropped when the prop's own status moves away from the status it had
  // at the undo (someone else decided it, the parent caught up) and on every
  // successful decision here; until then a prop that has not caught up keeps
  // reading as restored. Derived, never set during render.
  const [restored, setRestored] = useState(null) // { data, base } | null
  const overlayLive = restored && requestProp.status === restored.base
  const request = overlayLive ? { ...requestProp, ...restored.data } : requestProp
  // When this card's quiet clear answered (the Undo window runs from here), and
  // whether the route said the clear can no longer be undone.
  const [clearedAt, setClearedAt] = useState(null)
  const [undoBusy, setUndoBusy] = useState(false)
  const [undoGone, setUndoGone] = useState(false)
  const [busy, setBusy] = useState(null)          // 'approved' | 'declined' | 'saved' | null
  const [declineOpen, setDeclineOpen] = useState(false)
  // APPROVALSQ.1 — "Clear, don't notify": a confirm step, then one silent PATCH.
  const [clearOpen, setClearOpen] = useState(false)
  const inFlight = useRef(false)
  const [clearedHere, setClearedHere] = useState(false)
  const [reason, setReason] = useState(BOOKING_KINDS.has(request.kind) ? 'class_full' : 'other')
  // APPROVALSQ.3 — separate notes: text typed for a decline never reaches a clear, and the reverse.
  const [declineNote, setDeclineNote] = useState('')
  const [clearNote, setClearNote] = useState('')
  const [error, setError] = useState(null)
  const [showSequencePicker, setShowSequencePicker] = useState(false)
  const [suggestion, setSuggestion] = useState(null)
  const [suggestLoading, setSuggestLoading] = useState(false)

  // reason reflects local state; after a remount the decline reason resets to the default — accepted tradeoff (see plan Known non-goals), don't re-parse decision_note.
  const ctx = { firstName: contactFirstName, details: request.details, reason }

  // Wave 3: fire-and-forget after a successful decide — its own try/catch so
  // any failure (no key, timeout, HTTP error, empty text) leaves `suggestion`
  // null and never surfaces an error. Decide-time only, never on mount.
  async function fetchSuggestion() {
    try {
      setSuggestLoading(true)
      const res = await fetch(`/api/agent/membership-requests/${request.id}/suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const data = await res.json()
      if (data.success && data.suggestion) {
        setSuggestion(data.suggestion)
      }
    } catch {
      // silent — playbook steps already rendered; the AI suggestion is a bonus.
    } finally {
      setSuggestLoading(false)
    }
  }

  const [notified, setNotified] = useState(null)

  async function decide(status, { silent = false } = {}) {
    if (inFlight.current || busy) return
    inFlight.current = true
    setBusy(silent ? 'cleared' : status)
    setError(null)
    try {
      const reasonLabel = (DECLINE_REASONS.find(([k]) => k === reason) || [])[1]
      const decision_note = silent
        ? (clearNote.trim() || null)
        : status === 'declined'
        ? [reasonLabel, declineNote.trim() || null].filter(Boolean).join(' — ')
        : null
      const res = await fetch(`/api/agent/membership-requests/${request.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...(silent ? { silent: true } : {}), decision_note }),
      })
      const data = await res.json()
      if (!data.success) {
        setError(data.error || 'Decision failed')
        return
      }
      setClearOpen(false)
      setRestored(null)
      if (silent) {
        setClearedHere(true) // show the result even before the parent re-renders us
        setClearedAt(Date.now())
        setUndoGone(false)
      }
      onDecided?.({ ...request, ...data.request })
      // CANCEL-FORM.5 — whether the member heard about a pause/cancellation decision.
      if (data.customer_notified) setNotified(data.customer_notified)
      // A quiet clear closes the request and nothing else: no suggestion
      // fetch, no composer draft (the customer is not being written to).
      if (silent) return
      fetchSuggestion() // fire-and-forget — never blocks the decision UX
      if (status === 'declined') {
        // An empty draft (a refund_request: Mia already answered) must not
        // overwrite what staff are typing.
        const draft = buildDeclineDraft(request.kind, reason, ctx)
        if (draft) onPrefillComposer?.(draft)
      }
    } catch {
      setError('That did not go through. Check your connection and try again.')
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  // APPROVALSQ.5 — take a quiet clear back. The route puts the request back to
  // the state it was cleared from; the card shows its buttons again and the
  // parent's copy of the request is put back through onDecided, the same
  // "replace this request" hook a decision uses.
  async function undoClear() {
    if (inFlight.current || undoBusy || clearedAt == null) return
    inFlight.current = true
    setUndoBusy(true)
    setError(null)
    try {
      const res = await undoClearRequest(request.id)
      if (!res.ok) {
        setError(res.error)
        if (res.status === 409) setUndoGone(true)
        return
      }
      setRestored({ data: res.request, base: requestProp.status })
      setClearedHere(false)
      setClearedAt(null)
      setNotified(null)
      onDecided?.({ ...request, ...res.request })
    } finally {
      inFlight.current = false
      setUndoBusy(false)
    }
  }

  function runStep(step) {
    if (step.type === 'composer') onPrefillComposer?.(step.draft)
    else if (step.type === 'book') onOpenBookTab?.()
    else if (step.type === 'sequence') setShowSequencePicker(true)
  }

  const status = clearedHere ? 'declined' : request.status
  const decided = status !== 'pending'
  const wasCleared = decided && (clearedHere || !!request.details?.cleared?.silent || notified?.reason === 'cleared')
  const steps = decided && !wasCleared ? getNextSteps(request.kind, status, ctx) : []
  const kindLabel = approvalKindLabel(request.kind) || 'Agent request'
  // C117 APPROVALCODEWEB.1 — a failed card explains its code in the
  // operator's words (it printed the raw code, e.g. TRIAL_GRANT_FAILED).
  // Same rule as the phone's failedCardExplanation (mobile/lib/approval-outcome.js):
  // only a FAILED card whose execution recorded a result gets a line.
  const failedLine = status === 'failed' && request.details?.result ? explainFailure(request) : null
  // class_full / already_booked only make sense for booking-shaped requests.
  const reasonOptions = BOOKING_KINDS.has(request.kind)
    ? DECLINE_REASONS
    : DECLINE_REASONS.filter(([k]) => k === 'not_eligible' || k === 'other')

  return (
    <div className="my-3 flex justify-center">
      <div className="relative w-full max-w-lg rounded-2xl border border-un1t-border bg-un1t-bg p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-base font-bold text-un1t-text">{kindLabel}</p>
          <Tag tone={STATUS_TONE[status] || 'apricot'}>{wasCleared ? 'Cleared' : (STATUS_LABELS[status] || status)}</Tag>
        </div>
        {/* Every request this card renders came from Mia (see file header). */}
        <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-mia"><Sparkles size={13} aria-hidden="true" />From Mia</p>
        <p className="mt-2 break-words text-un1t-text">{approvalSummary(request)}</p>
        {request.customer_note && (
          <p className="mt-1.5 break-words border-l-2 border-un1t-border pl-2.5 text-un1t-subtle">“{request.customer_note}”</p>
        )}

        {!decided && !declineOpen && !clearOpen && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={!!busy} onClick={() => decide('approved')} className={TOUCH}>
              {busy === 'approved' ? 'Approving…' : 'Approve'}
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={!!busy} onClick={() => { setDeclineOpen(true); setError(null) }} className={TOUCH}>
              Decline
            </Button>
            {request.retention_flagged && request.kind === 'cancellation' && (
              <Button type="button" size="sm" variant="secondary" disabled={!!busy} onClick={() => decide('saved')} className={TOUCH}>
                {busy === 'saved' ? 'Saving…' : 'Saved the member'}
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" disabled={!!busy} onClick={() => { setClearOpen(true); setError(null) }} className={TOUCH}>
              Clear, don&apos;t notify
            </Button>
          </div>
        )}

        {!decided && declineOpen && (
          <div className="mt-3 space-y-2">
            <select value={reason} onChange={e => setReason(e.target.value)} aria-label="Reason" className={INPUT}>
              {reasonOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <input value={declineNote} onChange={e => setDeclineNote(e.target.value)} placeholder="Note (optional)" className={INPUT} />
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="danger" disabled={!!busy} onClick={() => decide('declined')} className={TOUCH}>
                {busy === 'declined' ? 'Declining…' : 'Confirm decline'}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setDeclineOpen(false); setError(null) }} className={TOUCH}>
                Back
              </Button>
            </div>
          </div>
        )}

        {!decided && clearOpen && (
          <div className="mt-3 space-y-2">
            {(BOOKING_KINDS.has(request.kind) || request.kind === 'consultation') && request.status !== 'failed' && (
              <p className="text-tone-apricot-ink">Mia told this customer the team would confirm. Clearing sends them nothing.</p>
            )}
            <p className="text-un1t-subtle">Closes this request. The customer is sent nothing.</p>
            <input value={clearNote} onChange={e => setClearNote(e.target.value)} placeholder="Note (optional)" className={INPUT} />
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="danger" disabled={!!busy} onClick={() => decide('declined', { silent: true })} className={TOUCH}>
                {busy === 'cleared' ? 'Clearing…' : "Clear, don't notify"}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={!!busy} onClick={() => { setClearOpen(false); setError(null) }} className={TOUCH}>
                Back
              </Button>
            </div>
          </div>
        )}

        {decided && (
          <div className="mt-2 text-un1t-subtle">
            {wasCleared && <span>{`Cleared, customer not told${decidedByLine(request, zone) ? ` · ${decidedByLine(request, zone)}` : ''}.`}</span>}
            {wasCleared && clearedAt != null && !undoGone && (
              <span className="ml-2"><UndoClearButton startedAt={clearedAt} disabled={undoBusy} onClick={undoClear} /></span>
            )}
            {request.decision_note && <span> {request.decision_note}</span>}
            {failedLine && <span className="font-semibold text-un1t-danger"> {failedLine}</span>}
            {/* A quiet clear told nobody on purpose: never nag staff to follow up. */}
            {notified && !wasCleared && notified.reason !== 'cleared' && (
              <span className={notified.sent ? 'text-tone-mint-ink' : 'font-semibold text-tone-apricot-ink'}>
                {notified.sent
                  ? ` Member ${notified.channel === 'email' ? 'emailed' : 'messaged'}.`
                  : notified.reason === 'not_applicable' || notified.reason === 'not_executed' ? '' : ' Member NOT told, please follow up.'}
              </span>
            )}
          </div>
        )}

        {(steps.length > 0 || suggestion || suggestLoading) && (
          <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-3 border-t border-un1t-border">
            <span className="w-full text-sm font-semibold text-un1t-text">Next steps</span>
            {steps.map(step => step.type === 'note' ? (
              // UN1TWRITE.8 — plain guidance for staff (a refund done by hand), not an action.
              <span key={step.id} className="text-un1t-subtle">{step.label}</span>
            ) : (
              <button key={step.id} type="button" onClick={() => runStep(step)}
                className={buttonClasses({ variant: 'secondary', size: 'sm', className: `${TOUCH} ${step.type === 'book' ? 'hidden xl:inline-flex' : ''}` })}>
                {step.label}
              </button>
            ))}
            {suggestion && (
              <button type="button" title={suggestion} onClick={() => onPrefillComposer?.(suggestion)}
                className={buttonClasses({ variant: 'secondary', size: 'sm', className: `${TOUCH} !text-mia` })}>
                Mia suggests
              </button>
            )}
          </div>
        )}
        {suggestLoading && (
          <p className="mt-2 text-xs text-un1t-subtle">Mia is thinking…</p>
        )}

        {error && <p role="alert" className="mt-2 font-semibold text-un1t-danger">{error}</p>}

        {/* opens upward — the card usually sits at the bottom of a scroll-clipped thread */}
        {showSequencePicker && contactId && (
          <div className="absolute left-0 right-0 bottom-full z-10 mb-1">
            <SequencePicker
              contactIds={[contactId]}
              locationId={locationId}
              variant="popover"
              onClose={() => setShowSequencePicker(false)}
              onSuccess={() => setShowSequencePicker(false)}
            />
          </div>
        )}
      </div>
    </div>
  )
}
