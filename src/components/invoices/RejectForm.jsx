'use client'
// The reason box a Reject button opens. The caller holds the words, so they
// are still there after a refusal.
import { Button, Field } from '@/components/ui'
import { FIELD, TOUCH } from '@/components/contact/profile-ui'

export default function RejectForm({ id, label = 'Reason', placeholder, reason, onReason, onReject, disabled, rejecting, confirmLabel = 'Confirm reject' }) {
  return (
    <div className="space-y-3 rounded-lg border border-un1t-border bg-un1t-surface p-3">
      <Field id={id} label={label}>
        {(p) => <textarea {...p} value={reason} onChange={(e) => onReason(e.target.value)} rows={2} className={FIELD} placeholder={placeholder} />}
      </Field>
      <Button variant="danger" className={TOUCH} disabled={!reason.trim() || disabled} onClick={() => onReject(reason.trim())}>
        {rejecting ? 'Rejecting…' : confirmLabel}
      </Button>
    </div>
  )
}
