'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArrowLeftRight, AlertCircle, AlertTriangle } from 'lucide-react'
import { MANAGER_ROLES } from '@/lib/schemas'
import { Button, EmptyState, Loading, PageHeader, Tag } from '@/components/ui'
import { chipClasses } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import RejectReason from './requests/RejectReason'
import { LIST, ROW, ROW_ACTIONS, ROW_FOCUSED, ROW_WORDS } from './requests/row-styles'
// ROSTER-FIX.6a — one failure shape and one banner across the schedule
// screens, so no call site can quietly forget to check the response.
import ScheduleErrorBanner from './schedule/ScheduleErrorBanner'
import { readJson } from './schedule/useScheduleData'
// ROSTER-FIX.6c — the 12-hour shift label was a byte-identical local copy in
// three schedule screens. One definition now, in the lib that already owns
// schedule time formatting.
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
import { SWAP_CONFLICTS_CODE } from '@/lib/swap-lifecycle'

const canManage = (role) => MANAGER_ROLES.includes(role)

// A swap a manager can act on: an open/targeted request (pending) OR one a
// coach has already claimed/accepted (awaiting_approval — the real decision
// queue). Both are surfaced to the /approvals inbox by the shift-swaps
// provider, and resolveSwapTransition accepts a manager approve/reject from
// either, so the manager page must show the buttons for both. (Gating on
// 'pending' alone was the "claimed swap has no Approve button" bug.)
const REVIEW_STATES = ['pending', 'awaiting_approval']

const FILTERS = [
  { key: 'review', label: 'To review', match: (s) => REVIEW_STATES.includes(s) },
  { key: 'approved', label: 'Approved', match: (s) => s === 'approved' },
  { key: 'rejected', label: 'Rejected', match: (s) => s === 'rejected' },
  { key: 'all', label: 'All', match: () => true },
]

const STATUS_LABEL = {
  pending: 'Pending',
  awaiting_approval: 'Claimed',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
}

const STATUS_TONE = { pending: 'apricot', awaiting_approval: 'apricot', approved: 'mint', rejected: 'rose', cancelled: 'neutral' }

function formatDate(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-IE', {
    weekday: 'short', day: 'numeric', month: 'short'
  })
}

// ROSTER-FIX.8e — created_at is a full timestamp, not the 'YYYY-MM-DD' string
// formatDate() takes, so a detached swap needs its own formatter. Returns ''
// rather than 'Invalid Date' so the caller can drop the clause entirely.
function formatPostedOn(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function SwapRequestsManager({ user }) {
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('review')
  const [actingId, setActingId] = useState(null)
  // ROSTER-FIX.6a — the load cleared `loading` on the happy path only, so a
  // refused or dropped request left this screen on "Loading requests..."
  // forever with nothing said.
  //
  // ROSTER-FIX.6a-8 — one state serves load failures AND approve/reject
  // failures, so the banner's hard-coded "Could not load swap requests" title
  // sat over a refused approve and its Retry re-ran the LOAD, which succeeds
  // and hides the fact the swap was never approved. Each failure now carries
  // its own title and whether a retry means anything: { title, message, retry }.
  const [error, setError] = useState(null)
  // SWAPS.2 — an approval the server refused because a coach is on leave or
  // already on an overlapping shift that day: { id, messages }. The card shows
  // the sentences with "Approve anyway", which re-sends with
  // confirm_conflicts. Nothing is approved until the manager says so.
  const [confirmFor, setConfirmFor] = useState(null)
  // { id, error } while a row's reject panel is open.
  const [rejecting, setRejecting] = useState(null)
  // The last load failed: say so instead of an empty list or old rows.
  const [loadFailed, setLoadFailed] = useState(false)
  const searchParams = useSearchParams()
  const focusId = searchParams.get('focus')
  const locationId = user.activeLocation?.id
  const isManager = canManage(user.role)

  // Fetch every swap for the location once and filter client-side. Volume is
  // low (the approvals provider caps at 50), and the previous server-side
  // ?status=pending filter silently hid awaiting_approval rows — the reason a
  // claimed swap drilled in from /approvals showed an empty list.
  const fetchRequests = useCallback(async () => {
    if (!locationId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await readJson(`/api/schedule/swaps?location_id=${locationId}`)
      setRequests(data.data || [])
      setLoadFailed(false)
    } catch (e) {
      setLoadFailed(true)
      setError({ title: 'Could not load swap requests', message: e?.message || 'The request failed.', retry: true })
    } finally {
      setLoading(false)
    }
  }, [locationId])

  useEffect(() => { fetchRequests() }, [fetchRequests])

  // Drill-in from the /approvals inbox lands here with ?focus=<id> — scroll
  // it into view + ring-highlight so the manager sees exactly which one.
  useEffect(() => {
    if (!focusId || loading) return
    const el = document.getElementById(`swap-${focusId}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [focusId, loading, filter])

  async function handleAction(id, status, note, { confirmConflicts = false, onFail } = {}) {
    if (actingId) return
    setActingId(id)
    setError(null)
    setConfirmFor(null)
    const verb = status === 'approved' ? 'approve' : status === 'rejected' ? 'reject' : 'update'
    // retry:false — re-running the LOAD would report success while the swap
    // sits exactly where it was.
    const title = `Could not ${verb}`
    const fail = onFail || ((message) => setError({ title, message, retry: false }))
    try {
      const res = await fetch(`/api/schedule/swaps/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(confirmConflicts
          ? { status, review_note: note, confirm_conflicts: true }
          : { status, review_note: note }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 409 && data.code === SWAP_CONFLICTS_CODE) {
        const messages = (data.conflicts || []).map((c) => c.message).filter(Boolean)
        setConfirmFor({ id, messages: messages.length ? messages : [data.error || 'This swap has a conflict.'] })
        return
      }
      if (!res.ok || !data.success) {
        fail(data.error || 'Unknown error')
        return
      }
      setRejecting(null)
      await fetchRequests()
    } catch {
      // ROSTER-FIX.6a — a thrown fetch used to reject into a discarded
      // promise: the row un-busied and the swap looked handled.
      fail(`Network error, the swap was not ${status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : 'updated'}. Please try again.`)
    } finally {
      setActingId(null)
    }
  }

  const activeFilter = FILTERS.find(f => f.key === filter) || FILTERS[0]
  const visible = requests.filter(r => activeFilter.match(r.status))

  function handleReject(id, note) {
    setRejecting({ id, error: null })
    return handleAction(id, 'rejected', note || null, { onFail: (error) => setRejecting({ id, error }) })
  }

  return (
    <div className="max-w-5xl">
      <PageHeader title="Swap requests" context="Review and manage shift swap requests">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className={chipClasses(filter === f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </PageHeader>

      {error && (
        <ScheduleErrorBanner
          title={error.title}
          message={error.message}
          onRetry={error.retry ? fetchRequests : undefined}
          busy={loading}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <Loading label="Loading requests…" />
      ) : loadFailed ? (
        // The banner above says why, until it is dismissed.
        !error && (
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="The swap requests did not load"
            action={<Button type="button" variant="secondary" onClick={fetchRequests}>Try again</Button>}
          />
        )
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<ArrowLeftRight size={24} />}
          title="No swap requests"
          description={filter === 'review' ? 'Nothing to review right now' : 'No requests match this filter'}
        />
      ) : (
        <ul className={LIST}>
          {visible.map((req) => (
            <SwapRow
              key={req.id}
              req={req}
              canReview={isManager && REVIEW_STATES.includes(req.status)}
              canCancelOwn={!isManager && req.requester_id === user.id && REVIEW_STATES.includes(req.status)}
              focused={Boolean(focusId) && req.id === focusId}
              busy={actingId === req.id}
              confirming={confirmFor?.id === req.id ? confirmFor : null}
              rejecting={rejecting?.id === req.id ? rejecting : null}
              onApprove={() => handleAction(req.id, 'approved')}
              onApproveAnyway={() => handleAction(req.id, 'approved', undefined, { confirmConflicts: true })}
              onConfirmClose={() => setConfirmFor(null)}
              onRejectOpen={() => { setConfirmFor(null); setRejecting({ id: req.id, error: null }) }}
              onRejectClose={() => setRejecting(null)}
              onReject={(note) => handleReject(req.id, note)}
              onCancel={() => handleAction(req.id, 'cancelled')}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

const Aside = ({ children }) => (
  <div className="flex items-start gap-1.5 text-sm text-un1t-subtle">
    <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
    <span>{children}</span>
  </div>
)

function SwapRow({
  req, canReview, canCancelOwn, focused, busy, confirming, rejecting,
  onApprove, onApproveAnyway, onConfirmClose, onRejectOpen, onRejectClose, onReject, onCancel,
}) {
  const reqShift = req.requester_shift
  const reqTmpl = reqShift?.shift_templates || {}
  const tgtShift = req.target_shift
  // ROSTER-FIX.8e — the only date a detached swap still has.
  const postedOn = formatPostedOn(req.created_at)

  return (
    <li id={`swap-${req.id}`} className={`${ROW} ${focused ? ROW_FOCUSED : ''}`}>
      <div className={ROW_WORDS}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-base font-semibold text-un1t-text">{req.requester?.full_name}</span>
          {req.target?.full_name && <span className="text-sm text-un1t-subtle">↔ {req.target.full_name}</span>}
          <Tag tone={STATUS_TONE[req.status] || 'neutral'}>{STATUS_LABEL[req.status] || req.status}</Tag>
        </div>

        {/* ROSTER-FIX.8e — a swap row OUTLIVES the assignment it was about: mig
            603 made requester_shift_id ON DELETE SET NULL so an approved drop
            keeps its history. Such a row arrives with requester_shift null: say
            what happened and date it from the request itself. */}
        {reqShift ? (
          <div className="text-sm">
            <span className="text-un1t-subtle">Wants to swap: </span>
            <span className="font-medium">{reqTmpl.name}</span>
            <span className="text-un1t-subtle">
              {' '}on {formatDate(reqShift.shift_date)} ({formatTime(reqShift.start_time_override || reqTmpl.start_time)}–{formatTime(reqShift.end_time_override || reqTmpl.end_time)})
            </span>
          </div>
        ) : (
          <Aside>Shift no longer on the roster{postedOn && <span> (requested {postedOn})</span>}</Aside>
        )}

        {tgtShift && (
          <div className="text-sm">
            <span className="text-un1t-subtle">For: </span>
            <span className="font-medium">{req.target?.full_name}&apos;s {tgtShift.shift_templates?.name}</span>
            <span className="text-un1t-subtle"> on {formatDate(tgtShift.shift_date)}</span>
          </div>
        )}

        {/* ROSTER-FIX.8e — the other side of the same hole: an id that is still
            set while the embed resolved to nothing. A detached target usually
            nulls the id too, and then reads as "no swap" below. */}
        {req.target_shift_id && !tgtShift && (
          <Aside>Their shift is no longer on the roster{postedOn && <span> (requested {postedOn})</span>}</Aside>
        )}

        {/* Only when no reciprocal shift was ever named. */}
        {!tgtShift && !req.target_shift_id && <Aside>Requesting to drop this shift (no swap)</Aside>}

        {req.reason && <div className="break-words text-sm text-un1t-subtle">&ldquo;{req.reason}&rdquo;</div>}
        {req.review_note && <div className="break-words text-sm text-un1t-subtle">Manager note: {req.review_note}</div>}

        {/* SWAPS.2 — the confirm step for a conflicting approval. */}
        {canReview && confirming && (
          <div role="alert" className={CARD_NOTE.warn}>
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertCircle size={14} aria-hidden="true" /> Check before approving
            </div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {confirming.messages.map((m, i) => <li key={i}>{m}</li>)}
            </ul>
            <div className="mb-1 mt-3 flex flex-wrap gap-2 max-md:[&>button]:min-h-[44px]">
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onConfirmClose}>Cancel</Button>
              <Button type="button" size="sm" disabled={busy} onClick={onApproveAnyway}>Approve anyway</Button>
            </div>
          </div>
        )}
      </div>

      {canReview && rejecting ? (
        <RejectReason id={`reject-${req.id}`} busy={busy} error={rejecting.error} onBack={onRejectClose} onConfirm={onReject} />
      ) : canReview && !confirming ? (
        <div className={ROW_ACTIONS}>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onRejectOpen}>Reject</Button>
          <Button type="button" size="sm" disabled={busy} onClick={onApprove}>Approve</Button>
        </div>
      ) : canCancelOwn && (
        // Staff can cancel their own request while it is still open.
        <div className={ROW_ACTIONS}>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      )}
    </li>
  )
}
