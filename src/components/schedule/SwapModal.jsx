'use client'

import { useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { TOUCH } from './rota-styles'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'

export default function SwapModal({ shift, onSubmit, onClose, restoreFocusRef }) {
  const [reason, setReason] = useState('')
  const tmpl = shift.shift_templates || {}

  return (
    <Modal open onClose={onClose} title="Request a shift swap" dismissOnBackdrop={!reason.trim()} restoreFocusRef={restoreFocusRef}>
      <div>
        <div className="mb-4 rounded-xl bg-un1t-surface px-4 py-3 text-sm text-un1t-text">
          <div className="font-semibold">{tmpl.name}, {new Date(shift.shift_date + 'T00:00:00').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <div className="mt-0.5 text-un1t-subtle">
            {formatTime(shift.start_time_override || tmpl.start_time)}–{formatTime(shift.end_time_override || tmpl.end_time)}
            {shift.role_label && ` · ${shift.role_label}`}
          </div>
        </div>
        <div>
          <label htmlFor="swap-reason" className="mb-1 block text-sm font-medium text-un1t-text">Reason (optional)</label>
          <textarea
            id="swap-reason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            rows={3}
            placeholder="Why do you need to swap this shift?"
            className={`w-full resize-none ${INPUT}`}
          />
        </div>
        <Button
          onClick={() => onSubmit(shift.id, reason)}
          className={`mt-4 w-full ${TOUCH}`}
        >
          Submit swap request
        </Button>
      </div>
    </Modal>
  )
}
