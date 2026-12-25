'use client'
// What a Reject button opens in its own row: an optional reason, Back and a
// confirm. Back sends nothing. A refusal is shown here and the words stay.
import { useState } from 'react'
import { Button } from '@/components/ui'
import { CARD_INPUT, CARD_NOTE, CARD_PANEL, PANEL_BUTTONS } from '../approvals/card-styles'

export default function RejectReason({
  id, label = 'Reason for rejection (optional)', confirmLabel = 'Reject', danger = false, busy = false, error, onBack, onConfirm, children,
}) {
  const [reason, setReason] = useState('')
  return (
    <form className={CARD_PANEL} onSubmit={(e) => { e.preventDefault(); if (!busy) onConfirm(reason) }}>
      {children}
      <label htmlFor={id} className="block text-sm font-medium text-un1t-text">{label}</label>
      <input
        id={id}
        type="text"
        value={reason}
        maxLength={1000}
        disabled={busy}
        autoFocus
        onChange={(e) => setReason(e.target.value)}
        className={`w-full ${CARD_INPUT}`}
      />
      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
      <div className={PANEL_BUTTONS}>
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onBack}>Back</Button>
        <Button type="submit" size="sm" variant={danger ? 'danger' : 'primary'} loading={busy}>{confirmLabel}</Button>
      </div>
    </form>
  )
}
