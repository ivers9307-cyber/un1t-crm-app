'use client'
// My requests — live list of the coach's own posted swap + time-off
// requests with inline Cancel actions. Replaces the two read-only
// ListCards ("Swap requests for you" + "Your time-off requests") that
// previously deep-linked to /schedule.
//
// Props (initial server data, refreshed via router.refresh() after mutations):
//   postedSwaps  — swaps the user posted that are still live (myPostedSwaps:
//                  pending OR awaiting_approval once a colleague claims it)
//   zone         — the active studio's clock, for the day a swap was posted
//   timeOff      — user's own pending time-off rows (myPendingTimeOff)
//
// Swaps OFFERED to this coach (accept/decline/claim) are handled by the
// sibling <SwapActions> component (CT-P3b) — not here.
//
// Cancel calls:
//   Swap   → PUT /api/schedule/swaps/[id]    { status: 'cancelled' }
//   Time-off → PUT /api/schedule/time-off/[id] { status: 'cancelled' }

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Tag } from '@/components/ui'
import { ActionRow, Quiet, Rows, Section } from '@/components/dashboard/Report'
import { formatRecordDay } from '@/lib/record-time'
import { LEAVE_CANCEL_NOTICES } from '@/lib/time-off-cancel-copy'

// 'awaiting_manager' is an older name for 'awaiting_approval'.
const STATUS_TAGS = {
  approved: ['mint', 'Approved'],
  rejected: ['rose', 'Rejected'],
  awaiting_manager: ['apricot', 'Awaiting manager'],
  awaiting_approval: ['apricot', 'Awaiting manager'],
}

function StatusTag({ status }) {
  const [tone, label] = STATUS_TAGS[status] || ['apricot', 'Pending']
  return <Tag tone={tone}>{label}</Tag>
}

const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long' }
const longDay = (iso) => formatRecordDay(iso, undefined, LONG_DAY) || iso
const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1)

// ── main component ────────────────────────────────────────────────────────
export default function MyRequests({ postedSwaps = [], timeOff = [], zone }) {
  const router = useRouter()
  // Track which row ids are mid-cancel-request to disable the button.
  const [cancellingSwap, setCancellingSwap] = useState(null)
  const [cancellingTimeOff, setCancellingTimeOff] = useState(null)
  // LEAVECANCEL.1 — { tone: 'info' | 'error', text } after a time-off cancel
  // that needs saying. Lives here, not on the row: the refresh removes the row.
  const [timeOffNotice, setTimeOffNotice] = useState(null)

  const totalCount = postedSwaps.length + timeOff.length
  const isEmpty = totalCount === 0

  async function handleCancelSwap(id) {
    if (cancellingSwap) return
    setCancellingSwap(id)
    try {
      const res = await fetch(`/api/schedule/swaps/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        console.error('[MyRequests] cancel swap failed:', json.error || res.status)
      } else {
        router.refresh()
      }
    } catch (e) {
      console.error('[MyRequests] cancel swap error:', e?.message || e)
    } finally {
      setCancellingSwap(null)
    }
  }

  async function handleCancelTimeOff(id) {
    if (cancellingTimeOff) return
    setCancellingTimeOff(id)
    try {
      const res = await fetch(`/api/schedule/time-off/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || json.success === false) {
        console.error('[MyRequests] cancel time-off failed:', json.error || res.status)
        setTimeOffNotice({ tone: 'error', text: json.error || 'The request was not cancelled.' })
      } else {
        // LEAVECANCEL.1 — a 2xx is not always a cancel. If the request was
        // approved while this card sat open, a manager's Cancel only ASKS an
        // owner (cancellation: 'requested') and the leave is still approved.
        // This list is pending-only, so the refresh drops the row either way,
        // which would read as "cancelled". Same words as the Time Off page.
        setTimeOffNotice(json.cancellation === 'requested' ? { tone: 'info', text: LEAVE_CANCEL_NOTICES.requested } : null)
        router.refresh()
      }
    } catch (e) {
      console.error('[MyRequests] cancel time-off error:', e?.message || e)
      setTimeOffNotice({ tone: 'error', text: 'Network error, please try again' })
    } finally {
      setCancellingTimeOff(null)
    }
  }

  // Build the flat row list in order: posted swaps → swaps for me → time-off
  const rows = []

  for (const s of postedSwaps) {
    const shiftName =
      s.requester_shift?.shift_templates?.name ||
      s.requester_shift?.shift_blocks?.shift_templates?.name ||
      'Shift'
    const shiftDate =
      s.requester_shift?.shift_blocks?.block_date ||
      s.requester_shift?.shift_date ||
      null
    rows.push({
      key: `swap-posted-${s.id}`,
      title: `Swap request, ${shiftName}`,
      subtitle: shiftDate
        ? `Posted for ${longDay(shiftDate)}`
        : `Posted ${formatRecordDay(s.created_at, zone) || 'recently'}`,
      // Render the real status so an awaiting_approval posted swap (a
      // colleague has claimed it) shows the amber chip. The requester can
      // still cancel a claimed swap — the backend allows it.
      status: s.status || 'pending',
      onCancel: () => handleCancelSwap(s.id),
      cancelling: cancellingSwap === s.id,
    })
  }

  for (const t of timeOff) {
    const dateLabel =
      t.start_date === t.end_date
        ? longDay(t.start_date)
        : `${longDay(t.start_date)} to ${longDay(t.end_date)}`
    const isPending = !t.status || t.status === 'pending'
    rows.push({
      key: `timeoff-${t.id}`,
      title: `${capital(t.type || 'Time off')} request`,
      subtitle: dateLabel,
      status: t.status || 'pending',
      onCancel: isPending ? () => handleCancelTimeOff(t.id) : null,
      cancelling: cancellingTimeOff === t.id,
    })
  }

  return (
    <Section title="My requests" count={isEmpty ? null : totalCount}>
      {timeOffNotice && (
        <div
          role={timeOffNotice.tone === 'error' ? 'alert' : 'status'}
          className={`mt-3 flex items-center gap-3 rounded-xl py-1 pl-4 pr-1 text-sm ${
            timeOffNotice.tone === 'error' ? 'bg-tone-rose text-tone-rose-ink' : 'bg-tone-apricot text-tone-apricot-ink'
          }`}
        >
          <div className="flex-1 py-2">{timeOffNotice.text}</div>
          <Button type="button" variant="ghost" onClick={() => setTimeOffNotice(null)} className="text-current green:text-current">Dismiss</Button>
        </div>
      )}
      {isEmpty ? <Quiet>No open requests.</Quiet> : (
        <Rows>
          {rows.map((row) => (
            <ActionRow
              key={row.key}
              title={row.title}
              subtitle={row.subtitle}
              tag={<StatusTag status={row.status} />}
              actions={row.onCancel ? (
                <Button type="button" variant="secondary" loading={row.cancelling} onClick={row.onCancel}>Cancel</Button>
              ) : null}
            />
          ))}
        </Rows>
      )}
    </Section>
  )
}
