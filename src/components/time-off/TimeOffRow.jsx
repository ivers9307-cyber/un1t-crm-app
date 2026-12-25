'use client'

import { AlertTriangle } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { leaveClashLabel } from '@shared/time-off'
import { cancelledAtRequestText } from '@/lib/time-off-cancel-copy'
import RejectReason from '../requests/RejectReason'
import { ROW, ROW_ACTIONS, ROW_FOCUSED, ROW_WORDS } from '../requests/row-styles'
import { TYPE_CONFIG, FALLBACK_TYPE, STATUS_TAGS } from './types'

const dayMonth = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })

// One request with its decision on the row. `rejecting` is null, or
// { error } while this row's reason panel is open.
export default function TimeOffRow({
  req, isOwn, isApprover, showName, focused, busy, rejecting, rowRef,
  onApprove, onRejectOpen, onRejectClose, onReject, onCancel, onCancelApproved, onWithdraw, onCancelDialog,
}) {
  const type = TYPE_CONFIG[req.type] || FALLBACK_TYPE
  // LEAVE.2 — an expired request (pending past its end date) can be rejected or
  // withdrawn, not approved.
  const status = STATUS_TAGS[req.effective_status] || STATUS_TAGS[req.status] || { label: req.status, tone: 'neutral' }
  const canDecide = isApprover && req.status === 'pending' && !isOwn
  const clashLabel = leaveClashLabel(req.clash_count)
  // ROSTER-FIX.6b — the same buttons repeat down the list, so each names its row.
  const requestLabel = `${type.label} request${req.profiles?.full_name ? ` from ${req.profiles.full_name}` : ''}`
  // LEAVECANCEL.1 — where a request to cancel this APPROVED leave stands. The
  // row's status still reads "Approved": it is.
  const cancelAsk = req.cancel_request_state
  const cancelledText = cancelledAtRequestText(req, { own: isOwn })
  const hasActions = canDecide || req.can_decide_cancel || req.can_withdraw_cancel || req.can_request_cancel
    || (isOwn && req.status === 'pending')

  return (
    <li ref={rowRef} className={`${ROW} ${focused ? ROW_FOCUSED : ''}`}>
      <div className={ROW_WORDS}>
        <div className="flex flex-wrap items-center gap-1.5">
          {showName && <span className="mr-1 text-base font-semibold text-un1t-text">{req.profiles?.full_name}</span>}
          <Tag tone="plum" icon={type.icon}>{type.label}</Tag>
          <Tag tone={status.tone}>{status.label}</Tag>
          {cancelAsk === 'open' && <Tag tone="apricot">Cancellation requested</Tag>}
        </div>
        <div className="text-sm text-un1t-text">
          {dayMonth(req.start_date)}
          {req.start_date !== req.end_date && ` – ${dayMonth(req.end_date)}`}
          <span className="text-un1t-subtle"> · {req.total_days} day{req.total_days !== 1 ? 's' : ''}</span>
        </div>
        {req.reason && <div className="break-words text-sm text-un1t-subtle">{req.reason}</div>}
        {clashLabel && (
          <div className="flex items-start gap-1.5 text-sm font-medium text-tone-apricot-ink">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {clashLabel}
          </div>
        )}
        {req.review_note && (
          <div className="break-words text-sm text-un1t-subtle">
            Note: {req.review_note}{req.reviewer && ` (${req.reviewer.full_name})`}
          </div>
        )}
        {cancelAsk === 'open' && (
          <div className="text-sm text-tone-apricot-ink">
            {isOwn
              ? 'Waiting for an owner to decide. Your leave is still approved.'
              : 'Asked to cancel this leave. It is still approved until an owner decides.'}
            {req.cancel_request_note ? ` Reason: "${req.cancel_request_note}"` : ''}
          </div>
        )}
        {cancelledText && <div className="text-sm text-un1t-subtle">{cancelledText}</div>}
        {cancelAsk === 'rejected' && isOwn && (
          <div className="text-sm text-un1t-subtle">
            Cancellation declined. Your leave stays approved.
            {req.cancel_decision_note ? ` Note: "${req.cancel_decision_note}"` : ''}
            {/* LEAVECANCEL.1 — the server hides the ask for 24h after a decline and says when it lifts. */}
            {req.cancel_retry_after_label ? ` You can ask again after ${req.cancel_retry_after_label}.` : ''}
          </div>
        )}
      </div>

      {canDecide && rejecting ? (
        <RejectReason
          id={`reject-${req.id}`}
          busy={busy}
          error={rejecting.error}
          onBack={onRejectClose}
          onConfirm={(note) => onReject(req.id, note)}
        />
      ) : hasActions && (
        <div className={ROW_ACTIONS}>
          {canDecide && (
            <>
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onRejectOpen(req.id)} aria-label={`Reject ${requestLabel}`}>
                Reject
              </Button>
              {!req.expired && (
                <Button type="button" size="sm" disabled={busy} onClick={() => onApprove(req.id)} aria-label={`Approve ${requestLabel}`} title="Approve">
                  Approve
                </Button>
              )}
            </>
          )}
          {req.can_decide_cancel && (
            <>
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onCancelDialog('reject', req)} aria-label={`Decline cancellation of ${requestLabel}`}>
                Decline
              </Button>
              <Button type="button" size="sm" disabled={busy} onClick={() => onCancelDialog('approve', req)} aria-label={`Approve cancellation of ${requestLabel}`}>
                Approve cancellation
              </Button>
            </>
          )}
          {req.can_withdraw_cancel && (
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onWithdraw(req.id)} aria-label={`Withdraw cancellation request for ${requestLabel}`}>
              Withdraw
            </Button>
          )}
          {req.can_request_cancel && (
            <Button
              type="button" size="sm" variant="secondary" disabled={busy}
              onClick={() => (req.cancel_needs_owner ? onCancelDialog('ask', req) : onCancelApproved(req.id))}
              aria-label={`Cancel approved ${requestLabel}`}
            >
              Cancel leave
            </Button>
          )}
          {isOwn && req.status === 'pending' && (
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => onCancel(req.id)} aria-label={`Cancel ${requestLabel}`}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </li>
  )
}
