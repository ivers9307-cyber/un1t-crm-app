'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { CalendarOff, CalendarX, Plus, AlertTriangle } from 'lucide-react'
import { MANAGER_ROLES } from '@/lib/schemas'
import { zoneOfLocation } from '@/lib/location-time'
import { allowanceYearIn } from '@/lib/allowance-year'
import { leaveClashPrompt, canRequestTimeOff } from '@shared/time-off'
import { Button, EmptyState, Loading, PageHeader } from '@/components/ui'
// LEAVECANCEL.1 — shared with the dashboard's My requests card.
import { LEAVE_CANCEL_NOTICES } from '@/lib/time-off-cancel-copy'
import { chipClasses } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import { LIST } from './requests/row-styles'
import { useAsk } from './use-ask'
// ROSTER-FIX.6a — one failure shape and one banner across the schedule
// screens, so no call site can quietly forget to check the response.
import ScheduleErrorBanner from './schedule/ScheduleErrorBanner'
import { readJson } from './schedule/useScheduleData'
import AllowanceSummary from './time-off/AllowanceSummary'
import LeaveCancelDialog from './time-off/LeaveCancelDialog'
import TimeOffFormModal from './time-off/TimeOffFormModal'
import TimeOffRow from './time-off/TimeOffRow'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
]

// LEAVE.5 — `canApprove` is resolved by the page against the per-location
// time-off approval permission at the active studio. Without it (older
// callers, tests) the role at the active studio decides, as before.
//
// LEAVECANCEL.1 — `canDecideCancellations`: an owner at the active studio or a
// master (resolved by the page, ROLE-based). It only widens who gets the Team
// tab: the approvals queue links owners to a colleague's row there, and an
// owner whose time-off approval permission was removed would otherwise have no
// way to reach it. What each row offers comes from the server's per-row flags.
export default function TimeOffManager({ user, canApprove, canDecideCancellations = false }) {
  // BOOKKEEPER-APPROVALS-FIX — `?focus=<id>` arrives when the user
  // drilled in from /approvals. Default to the 'team' tab (the
  // request being approved belongs to someone else, not the
  // viewer) and 'pending' filter (the only status that needs
  // action). Otherwise we'd land on 'my' + 'all' and they'd see
  // their own holidays instead of the request they clicked.
  const searchParams = useSearchParams()
  const focusId = searchParams?.get('focus') || null
  const isManager = typeof canApprove === 'boolean' ? canApprove : MANAGER_ROLES.includes(user.role)
  const showTeam = isManager || canDecideCancellations
  const hasFocus = !!focusId && showTeam
  // LEAVECANCEL.1 — from the Leave cancellations queue. The row is APPROVED
  // leave (the ask is not a status), so the usual focus landing (Pending)
  // would not contain it.
  const focusCancellations = hasFocus && searchParams?.get('view') === 'cancellations'

  const [requests, setRequests] = useState([])
  const [allowance, setAllowance] = useState(null)
  const [loading, setLoading] = useState(true)
  // The last load failed: say so instead of an empty list or the rows of the
  // filter before it.
  const [loadFailed, setLoadFailed] = useState(false)
  // ROSTER-FIX.6a — fetchData had no try/catch and cleared `loading` on the
  // happy path only, so a dropped network or a 500 left this screen on
  // "Loading requests..." forever with nothing said. Every failure now names
  // itself and offers a retry (memory: discarded-error defect class).
  //
  // ROSTER-FIX.6a-8 — the same state carries load failures AND action
  // failures, so a hard-coded "Could not load time off" title sat over a
  // refused approve and its Retry re-ran the LOAD, which "succeeds" and hides
  // the fact that the approval never happened. The failure now carries its own
  // title and says whether retrying means anything: { title, message, retry }.
  const [error, setError] = useState(null)
  // Single-flight guard: approve/reject/cancel are one-shot decisions, and
  // double-clicking used to fire two PUTs.
  const [actingId, setActingId] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [filter, setFilter] = useState(focusCancellations ? 'approved' : hasFocus ? 'pending' : 'all') // 'all', 'pending', 'approved'
  // LEAVE.5 — approvers land on the team's requests; their own allowance
  // moves to a smaller section below.
  const [tab, setTab] = useState(showTeam ? 'team' : 'my') // 'my' or 'team' (team only for managers)
  // LEAVE.1 — after an approval that left the person rostered:
  // { requestId, name, prompt } until "Unassign them" or "Keep them".
  const [clashFollowUp, setClashFollowUp] = useState(null)
  const [notice, setNotice] = useState(null)
  // LEAVECANCEL.1 — { mode: 'ask' | 'approve' | 'reject', req } while the
  // cancel dialog is open.
  const [cancelDialog, setCancelDialog] = useState(null)
  // { id, error } while a row's reject panel is open.
  const [rejecting, setRejecting] = useState(null)
  const [ask, askDialog] = useAsk()
  // Ref-map of request id → DOM node so we can scroll the focused
  // row into view once it lands in the result set.
  const rowRefs = useRef(new Map())
  const focusScrolled = useRef(false)

  // APPROVALS-LOCATION-SCOPE — drop the old override-location-id
  // plumbing. The /approvals provider now filters by activeLocation
  // so the drill-in always lands on the right list.
  const locationId = user.activeLocation?.id
  // TZ.17 — the active studio's zone (a string), for the allowance year below.
  const studioZone = zoneOfLocation(user.activeLocation)

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    if (locationId) params.set('location_id', locationId)
    if (filter !== 'all') params.set('status', filter)
    if (tab === 'my') params.set('profile_id', user.id)
    // LEAVE.1 — each open request carries how many live shifts it clashes with.
    params.set('with_clashes', '1')

    try {
      const [reqRes, allowRes] = await Promise.all([
        readJson(`/api/schedule/time-off?${params}`),
        // TZ.17 — the allowance year on the active studio's calendar (it was the
        // browser's clock: a viewer in another zone, or anyone at New Year
        // away from the studio, asked for the wrong year's allowance).
        readJson(`/api/schedule/allowances?profile_id=${user.id}&year=${allowanceYearIn(studioZone)}`),
      ])
      setRequests(reqRes.data || [])
      setAllowance(allowRes.data || null)
      setLoadFailed(false)
    } catch (e) {
      setLoadFailed(true)
      setError({ title: 'Could not load time off', message: e?.message || 'The request failed.', retry: true })
    } finally {
      setLoading(false)
    }
  }, [locationId, filter, tab, user.id, studioZone])

  useEffect(() => { fetchData() }, [fetchData])

  // BOOKKEEPER-APPROVALS-FIX — after data lands, two things:
  //   1. If we expected the focused row on this tab but it isn't
  //      there, flip the tab once and re-fetch (covers the rare
  //      case where the user clicked their OWN pending request in
  //      /approvals — initial guess of 'team' is wrong).
  //   2. Once the focused row IS in the result set, scroll it
  //      into view + highlight it. Only fires once so subsequent
  //      re-fetches don't yank the scroll position.
  const fallbackTried = useRef(false)
  useEffect(() => {
    if (!focusId || loading) return
    const inResults = requests.some((r) => r.id === focusId)
    if (!inResults && !fallbackTried.current) {
      fallbackTried.current = true
      // Initial guess (team) was wrong — try 'my'. Also broaden
      // filter so 'pending' isn't excluding it.
      setTab((t) => (t === 'team' ? 'my' : 'team'))
      setFilter('all')
      return
    }
    if (focusScrolled.current) return
    const node = rowRefs.current.get(focusId)
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' })
      focusScrolled.current = true
    }
  }, [focusId, loading, requests])

  // One wrapped review action for all three decisions. Each used to check
  // `data.success` alone, so a 500 that returned an HTML error page threw a
  // JSON parse error into a discarded promise and the click did nothing
  // visible at all.
  // ROSTER-FIX.6a-8 — `title` names the ACTION that failed, not the screen, so
  // a refused approve reads "Could not approve". retry:false because retrying
  // a failed approve by re-running the load would report success while the
  // request is still sitting there pending.
  // `onFail` shows the failure somewhere closer than the banner.
  async function reviewRequest(id, body, title, onFail = (message) => setError({ title, message, retry: false })) {
    if (actingId) return null
    setActingId(id)
    setError(null)
    try {
      const res = await fetch(`/api/schedule/time-off/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        onFail(data.error || 'The request was not updated.')
        return null
      }
      await fetchData()
      return data
    } catch {
      onFail('Network error, please try again')
      return null
    } finally {
      setActingId(null)
    }
  }

  async function handleApprove(id) {
    setClashFollowUp(null)
    setNotice(null)
    const result = await reviewRequest(id, { status: 'approved' }, 'Could not approve')
    // LEAVE.1 — approval never touches the roster. Show what it clashes with
    // and let the approver decide.
    const prompt = leaveClashPrompt(result?.clashes)
    if (prompt) {
      setClashFollowUp({ requestId: id, name: result?.data?.profiles?.full_name || null, prompt })
    } else if (result?.clashes_error) {
      setNotice(`Approved. ${result.clashes_error}.`)
    }
  }

  async function handleUnassignClashes() {
    if (!clashFollowUp || actingId) return
    const { requestId, prompt } = clashFollowUp
    setActingId(requestId)
    setError(null)
    try {
      const res = await fetch(`/api/schedule/time-off/${requestId}/unassign-clashes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_ids: prompt.assignmentIds }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError({ title: 'Could not unassign', message: data.error || 'The shifts were not changed.', retry: false })
        return
      }
      // REPLACENITS.1 — a double submit answers success with the rows the first
      // request already took off (already_removed). The coach is off them either way.
      const removed = (data.data?.removed?.length || 0) + (data.data?.already_removed?.length || 0)
      const skipped = data.data?.skipped?.length || 0
      setClashFollowUp(null)
      setNotice(
        `Unassigned from ${removed} shift${removed === 1 ? '' : 's'}.` +
        (skipped ? ` ${skipped} at a studio you don't manage ${skipped === 1 ? 'was' : 'were'} left on the roster.` : ''),
      )
      await fetchData()
    } catch {
      setError({ title: 'Could not unassign', message: 'Network error, please try again', retry: false })
    } finally {
      setActingId(null)
    }
  }

  async function handleReject(id, note) {
    setRejecting({ id, error: null })
    const done = await reviewRequest(
      id, { status: 'rejected', review_note: note || null }, 'Could not reject',
      (error) => setRejecting({ id, error }),
    )
    if (done) setRejecting(null)
  }

  async function handleCancel(id) {
    if (!(await ask({ title: 'Cancel this time-off request?', confirmLabel: 'Cancel request', cancelLabel: 'Keep it' }))) return
    await reviewRequest(id, { status: 'cancelled' }, 'Could not cancel')
  }

  // LEAVECANCEL.1 — ask (PUT), decide (POST) or withdraw (DELETE). Returns the
  // failure message for the dialog to show in place, or null when it worked.
  // The notice is worded from the server's `cancellation`, never assumed: a
  // master's PUT cancels outright, a manager's only asks. The words are
  // LEAVE_CANCEL_NOTICES, shared with the dashboard's My requests card.
  async function sendCancelAction(id, method, path, body) {
    if (actingId) return 'Another action is still in progress.'
    setActingId(id)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) return data.error || 'The request was not updated.'
      setNotice(LEAVE_CANCEL_NOTICES[data.cancellation] || 'Leave cancelled.')
      await fetchData()
      return null
    } catch {
      return 'Network error, please try again'
    } finally {
      setActingId(null)
    }
  }

  async function submitCancelDialog(note) {
    const { mode, req } = cancelDialog
    const failed = mode === 'ask'
      ? await sendCancelAction(req.id, 'PUT', `/api/schedule/time-off/${req.id}`, { status: 'cancelled', cancel_request_note: note || null })
      : await sendCancelAction(req.id, 'POST', `/api/schedule/time-off/${req.id}/cancel-request`, { decision: mode, note: note || null })
    if (!failed) setCancelDialog(null)
    return failed
  }

  async function handleWithdrawCancel(id) {
    if (!(await ask({ title: 'Withdraw your cancellation request?', body: 'Your leave stays approved.', confirmLabel: 'Withdraw request', cancelLabel: 'Not now' }))) return
    const failed = await sendCancelAction(id, 'DELETE', `/api/schedule/time-off/${id}/cancel-request`)
    if (failed) setError({ title: 'Could not withdraw', message: failed, retry: false })
  }

  // A master's own approved leave: the PUT cancels it outright, no owner asked.
  async function handleCancelApproved(id) {
    if (!(await ask({ title: 'Cancel this approved leave?', body: 'Any holiday days go back to your allowance.', confirmLabel: 'Cancel leave', cancelLabel: 'Keep my leave' }))) return
    const failed = await sendCancelAction(id, 'PUT', `/api/schedule/time-off/${id}`, { status: 'cancelled' })
    if (failed) setError({ title: 'Could not cancel', message: failed, retry: false })
  }

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Time off"
        context={`${user.activeLocation?.name ? `${user.activeLocation.name}. ` : ''}Holidays and other leave.`}
        action={!isManager && !canRequestTimeOff(user.employment_type) ? (
          // AVAIL.3 — a contractor who is not an approver has nothing to
          // request ("unavailable" moved into My availability). An approver
          // keeps the button: they record leave for colleagues.
          <Button as={Link} href="/schedule/availability" icon={CalendarX}>My availability</Button>
        ) : (
          <Button type="button" icon={Plus} onClick={() => setShowForm(true)}>Request time off</Button>
        )}
      />

      {/* Allowance — the viewer's own. Coaches see it first; approvers see
          the team's requests first and their own allowance below (LEAVE.5). */}
      {!isManager && <AllowanceSummary allowance={allowance} />}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {showTeam && (
          <div className="flex gap-2">
            <button type="button" aria-pressed={tab === 'my'} onClick={() => setTab('my')} className={chipClasses(tab === 'my')}>My requests</button>
            <button type="button" aria-pressed={tab === 'team'} onClick={() => setTab('team')} className={chipClasses(tab === 'team')}>Team requests</button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className={chipClasses(filter === f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <ScheduleErrorBanner
          title={error.title}
          message={error.message}
          onRetry={error.retry ? fetchData : undefined}
          busy={loading}
          onDismiss={() => setError(null)}
        />
      )}

      {notice && (
        <div role="status" className={`mb-4 flex items-start gap-3 ${CARD_NOTE.ok}`}>
          <div className="flex-1">{notice}</div>
          <button type="button" onClick={() => setNotice(null)} className="underline underline-offset-4">Dismiss</button>
        </div>
      )}

      {clashFollowUp && (
        <div role="alert" className={`mb-4 ${CARD_NOTE.warn}`}>
          <div className="flex items-start gap-2.5 py-1">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="flex-1">
              <div className="font-semibold">
                {clashFollowUp.name ? `${clashFollowUp.name}: ` : ''}{clashFollowUp.prompt.title}
              </div>
              <div className="mt-1 whitespace-pre-line">{clashFollowUp.prompt.message}</div>
              <div className="mt-3 flex flex-wrap gap-2 max-md:[&>button]:min-h-[44px]">
                <Button type="button" size="sm" variant="secondary" disabled={!!actingId} onClick={() => setClashFollowUp(null)}>Keep them</Button>
                <Button type="button" size="sm" disabled={!!actingId} onClick={handleUnassignClashes}>Unassign them</Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <Loading label="Loading requests…" />
      ) : loadFailed ? (
        // The banner above says why, until it is dismissed.
        !error && (
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="The requests did not load"
            action={<Button type="button" variant="secondary" onClick={fetchData}>Try again</Button>}
          />
        )
      ) : requests.length === 0 ? (
        <EmptyState icon={<CalendarOff size={24} />} title="No time-off requests found" />
      ) : (
        <ul className={LIST}>
          {requests.map((req) => (
            <TimeOffRow
              key={req.id}
              req={req}
              isOwn={req.profile_id === user.id}
              isApprover={isManager}
              showName={tab === 'team'}
              focused={req.id === focusId}
              busy={!!actingId}
              rejecting={rejecting?.id === req.id ? rejecting : null}
              rowRef={(node) => {
                if (node) rowRefs.current.set(req.id, node)
                else rowRefs.current.delete(req.id)
              }}
              onApprove={handleApprove}
              onRejectOpen={(id) => setRejecting({ id, error: null })}
              onRejectClose={() => setRejecting(null)}
              onReject={handleReject}
              onCancel={handleCancel}
              onCancelApproved={handleCancelApproved}
              onWithdraw={handleWithdrawCancel}
              onCancelDialog={(mode, row) => setCancelDialog({ mode, req: row })}
            />
          ))}
        </ul>
      )}

      {isManager && allowance && !allowance.not_applicable && (
        <section className="mt-8" aria-labelledby="own-allowance-heading">
          <h2 id="own-allowance-heading" className="mb-2 text-base font-semibold text-un1t-text">Your allowance</h2>
          <AllowanceSummary allowance={allowance} compact />
        </section>
      )}

      {askDialog}

      {cancelDialog && (
        <LeaveCancelDialog
          mode={cancelDialog.mode}
          req={cancelDialog.req}
          onClose={() => setCancelDialog(null)}
          onSubmit={submitCancelDialog}
        />
      )}

      {showForm && (
        <TimeOffFormModal
          user={user}
          canRecordForOthers={isManager}
          allowance={allowance}
          onClose={() => setShowForm(false)}
          onSubmit={(result) => {
            setShowForm(false)
            // LEAVE.5 — recorded leave is approved on the spot, so it can
            // clash with the roster exactly like an approval (LEAVE.1).
            const prompt = leaveClashPrompt(result?.clashes)
            if (prompt && result?.data?.id) {
              setClashFollowUp({ requestId: result.data.id, name: result.data.profiles?.full_name || null, prompt })
            }
            fetchData()
          }}
        />
      )}
    </div>
  )
}
