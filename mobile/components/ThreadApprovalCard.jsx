// mobile/components/ThreadApprovalCard.jsx — INBOX-APPROVALS Wave 2.
// (Named ThreadApprovalCard to avoid colliding with the pre-existing
// mobile/components/approvals/ApprovalCard.jsx hub card.)
//
// An agent approval request rendered inline in a WA/IG thread (RN
// mirror of src/components/ApprovalActionCard.jsx). Pending: summary +
// customer note + decide buttons. Decided: status pill + decision note
// + rule-based next steps (shared/approvals-next-steps). Decisions go
// through the same PATCH route as web, via lib/inbox-approvals-api.js,
// so behaviour (Glofox execution, Mia's in-thread confirmation) is
// identical everywhere.
//
// Deliberately thinner than the web card: no book-tab / sequence-picker
// steps (mobile has no Command Centre rail or sequence surface) — next
// steps are filtered to type === 'composer' only.
import { useRef, useState } from 'react'
import { View, Pressable } from 'react-native'
import { Text, TextInput } from './ui/Text'
import Button from './ui/Button'
import Tag from './ui/Tag'
import { getNextSteps, buildDeclineDraft, DECLINE_REASONS, BOOKING_KINDS } from 'shared/approvals-next-steps'
import { approvalCardSummary, APPROVAL_KIND_LABELS } from 'shared/approval-cards'
import { decideApproval } from '../lib/inbox-approvals-api'
import { failedCardExplanation } from '../lib/approval-outcome'
import { isCleared, clearWarns, CLEARED_LABEL } from '../lib/approval-clear'
import DeclineSheet from './approvals/DeclineSheet'
import { colors } from '../lib/colors'

const STATUS_TONE = {
  pending: 'apricot', approved: 'mint', actioned: 'mint', saved: 'mint', declined: 'rose', failed: 'rose',
}
const STATUS_LABELS = {
  pending: 'Needs approval', approved: 'Approved', actioned: 'Done',
  saved: 'Saved', declined: 'Declined', failed: 'Failed',
}

/**
 * @param {object} props
 * @param {object} props.request              agent_membership_requests row
 * @param {string} [props.contactFirstName]
 * @param {(merged: object) => void} [props.onDecided]
 * @param {(draft: string) => void} [props.onPrefillComposer]
 */
export default function ThreadApprovalCard({ request, contactFirstName, onDecided, onPrefillComposer }) {
  const [busy, setBusy] = useState(null)          // 'approved' | 'declined' | 'saved' | null
  const [declineOpen, setDeclineOpen] = useState(false)
  const [reason, setReason] = useState(BOOKING_KINDS.has(request.kind) ? 'class_full' : 'other')
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)

  // reason reflects local state; after a remount the decline reason resets
  // to the default — accepted tradeoff (mirrors web), don't re-parse decision_note.
  const ctx = { firstName: contactFirstName, details: request.details, reason }

  const [notified, setNotified] = useState(null)
  // APPROVALSQ.2 — quiet clear: confirmed in the shared sheet, never one tap.
  const [clearOpen, setClearOpen] = useState(false)
  const [clearedHere, setClearedHere] = useState(false)
  // A ref, not state: a second tap before the re-render must not send a second PATCH.
  const clearInFlight = useRef(false)

  async function clearRequest(note) {
    if (busy || clearInFlight.current) return
    clearInFlight.current = true
    setClearOpen(false)
    setBusy('declined')
    setError(null)
    try {
      const res = await decideApproval(request.id, 'declined', note || null, { silent: true })
      if (!res.success) {
        setError(res.error || 'Could not clear')
        return
      }
      setClearedHere(true)
      onDecided?.({ ...request, ...res.request })
    } catch {
      setError('Network error, try again')
    } finally {
      clearInFlight.current = false
      setBusy(null)
    }
  }

  async function decide(status) {
    if (busy) return
    setBusy(status)
    setError(null)
    try {
      const reasonLabel = (DECLINE_REASONS.find(([k]) => k === reason) || [])[1]
      const decision_note = status === 'declined'
        ? [reasonLabel, note.trim() || null].filter(Boolean).join(' — ')
        : (note.trim() || null)
      const res = await decideApproval(request.id, status, decision_note)
      if (!res.success) {
        setError(res.error || 'Decision failed')
        return
      }
      onDecided?.({ ...request, ...res.request })
      // CANCEL-FORM.6 — whether the member heard about a pause/cancellation decision.
      if (res.customer_notified) setNotified(res.customer_notified)
      if (status === 'declined') {
        // An empty draft (a refund_request: Mia already answered) must not
        // overwrite what staff are typing.
        const draft = buildDeclineDraft(request.kind, reason, ctx)
        if (draft) onPrefillComposer?.(draft)
      }
    } catch {
      setError('Network error — try again')
    } finally {
      setBusy(null)
    }
  }

  const status = request.status
  const decided = status !== 'pending'
  const cleared = clearedHere || (status === 'declined' && isCleared(request))
  // C85 (c) — a failed execution in the operator's words (what went wrong and
  // what to fix), not the raw `(CODE)` it used to print.
  const failWhy = failedCardExplanation(request)
  // A cleared request told the customer nothing: no explanation to send.
  const steps = decided && !cleared
    ? getNextSteps(request.kind, status, ctx).filter(s => s.type === 'composer')
    : []
  const kindLabel = APPROVAL_KIND_LABELS[request.kind] || 'Agent request'
  // class_full / already_booked only make sense for booking-shaped requests.
  const reasonOptions = BOOKING_KINDS.has(request.kind)
    ? DECLINE_REASONS
    : DECLINE_REASONS.filter(([k]) => k === 'not_eligible' || k === 'other')
  const tone = cleared ? 'neutral' : (STATUS_TONE[status] || STATUS_TONE.pending)

  return (
    <View className="items-center my-2">
      <View className="w-full max-w-md bg-un1t-bg border border-un1t-border rounded-2xl p-4">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-base font-semibold text-un1t-text">{kindLabel}</Text>
          <Tag tone={tone}>{cleared ? CLEARED_LABEL : (STATUS_LABELS[status] || status)}</Tag>
        </View>
        <Text className="text-[15px] text-un1t-text mt-1">{approvalCardSummary(request)}</Text>
        {request.customer_note ? (
          <Text className="text-[15px] text-un1t-subtle mt-1 border-l-2 border-un1t-border pl-2">
            "{request.customer_note}"
          </Text>
        ) : null}

        {/* The buttons grow to fill a line and wrap when large text needs it. */}
        {!decided && !declineOpen && (
          <View className="flex-row flex-wrap items-center gap-2 mt-3">
            <Button
              size="sm"
              label="Approve"
              loading={busy === 'approved'}
              disabled={!!busy}
              onPress={() => decide('approved')}
              className="grow"
            />
            <Button
              size="sm"
              variant="quietDanger"
              label="Decline"
              disabled={!!busy}
              onPress={() => { setDeclineOpen(true); setError(null) }}
              className="grow"
            />
            <Button
              size="sm"
              variant="secondary"
              label="Clear"
              disabled={!!busy}
              onPress={() => { setClearOpen(true); setError(null) }}
              className="grow"
            />
            {request.retention_flagged && request.kind === 'cancellation' && (
              <Button
                size="sm"
                variant="secondary"
                label="Saved the member"
                loading={busy === 'saved'}
                disabled={!!busy}
                onPress={() => decide('saved')}
                className="grow"
              />
            )}
          </View>
        )}

        {!decided && declineOpen && (
          <View className="mt-3 gap-3">
            <View className="flex-row flex-wrap gap-2">
              {reasonOptions.map(([key, label]) => {
                const active = reason === key
                return (
                  <Pressable
                    key={key}
                    onPress={() => setReason(key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className={`min-h-[44px] justify-center rounded-[10px] px-3 py-2 ${active ? 'bg-un1t-accent' : 'bg-un1t-control'}`}
                  >
                    <Text className={`text-[15px] font-medium ${active ? 'text-white' : 'text-un1t-text'}`}>{label}</Text>
                  </Pressable>
                )
              })}
            </View>
            <TextInput
              value={note}
              onChangeText={setNote}
              accessibilityLabel="Note (optional)"
              placeholder="Note (optional)"
              placeholderTextColor={colors.subtle}
              className="w-full min-h-[46px] bg-un1t-bg border border-un1t-border rounded-[10px] px-3 py-2 text-base text-un1t-text"
            />
            <View className="flex-row flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="danger"
                label="Confirm decline"
                loading={busy === 'declined'}
                disabled={!!busy}
                onPress={() => decide('declined')}
              />
              <Button size="sm" variant="ghost" label="Back" onPress={() => { setDeclineOpen(false); setError(null) }} />
            </View>
          </View>
        )}

        {decided && (request.decision_note || failWhy) && (
          <View className="mt-1.5">
            {request.decision_note ? (
              <Text className="text-[13px] text-un1t-subtle">{request.decision_note}</Text>
            ) : null}
            {failWhy ? (
              <Text className="text-[13px] text-tone-rose-ink">{failWhy}</Text>
            ) : null}
          </View>
        )}

        {notified && notified.reason !== 'not_applicable' && notified.reason !== 'not_executed' ? (
          <Text className={`text-[13px] mt-1 ${notified.sent ? 'text-tone-mint-ink' : 'text-tone-apricot-ink'}`}>
            {notified.sent
              ? `Member ${notified.channel === 'email' ? 'emailed' : 'messaged'}.`
              : 'Member NOT told, please follow up.'}
          </Text>
        ) : null}

        {steps.length > 0 && (
          <View className="flex-row flex-wrap items-center gap-2 mt-3 pt-3 border-t border-un1t-border">
            <Text className="text-[13px] text-un1t-subtle w-full">Next steps</Text>
            {steps.map(step => (
              <Button key={step.id} size="sm" variant="secondary" label={step.label} onPress={() => onPrefillComposer?.(step.draft)} />
            ))}
          </View>
        )}

        {error ? <Text className="text-[13px] text-tone-rose-ink mt-1.5">{error}</Text> : null}
        <DeclineSheet
          mode="clear"
          visible={clearOpen}
          warn={clearWarns({ kind: request.kind, failed: false })}
          onConfirm={clearRequest}
          onClose={() => setClearOpen(false)}
        />
      </View>
    </View>
  )
}
