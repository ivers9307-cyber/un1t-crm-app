'use client'

// Client component for the per-roster approve / reject buttons on
// /schedule/approvals. Calls POST /api/schedule/rosters/[id]/approve or
// .../reject and refreshes on success.
//
// `canApprove` is decided server-side — non-owners get a
// disabled-style button explaining they can't sign off here. The same
// flag gates Reject: approving and rejecting are the same decision.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, ConfirmDialog, Modal } from '@/components/ui'
import RejectReason from './requests/RejectReason'
import { CARD_NOTE } from './approvals/card-styles'
import { ROW_ACTIONS } from './requests/row-styles'
import { rosterErrorMessage, approveNextStep } from '@/lib/roster-overlap-message'

// ROSTER-FIX.4 — approving runs the publish overlap guard, so approve can come
// back with `overlapping_roster`. That is a code, not copy: turn it into the
// sentence the operator can act on rather than showing a raw error key. The
// wording is shared with the publish modal — only the closing instruction
// differs, because from here the way out is to reject the draft.
//
// ROSTER-TRIM.1 — the instruction now names the period that would actually
// work (`approveNextStep` reads the server's `suggested_period`), because
// "re-publish that range" named the range that had already been published.

function eur(n) {
  if (n == null) return 'no budget'
  return new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(n)
}

// BUDGETAPPROVE.1 — exported for the test. No em dashes (house style).
export function projectionChangedMessage(data) {
  const before = data.previous_projection || {}
  const after = data.current_projection || {}
  const lines = [
    'Approved. The figures were re-checked at approval and have changed since this draft was submitted:',
    `This period: ${eur(after.projected_contractor_eur)} (submitted as ${eur(before.projected_contractor_eur)})`,
  ]
  if (before.budget_at_publish_eur !== after.budget_at_publish_eur) {
    lines.push(`Monthly budget: ${eur(after.budget_at_publish_eur)} (was ${eur(before.budget_at_publish_eur)})`)
  }
  for (const m of data.impact?.months || []) {
    if (m.overrunEur > 0) lines.push(`${m.monthStart.slice(0, 7)}: ${eur(m.overrunEur)} over budget`)
  }
  return lines.join('\n')
}

export default function RosterApprovalActions({ rosterId, canApprove }) {
  const router = useRouter()
  const [step, setStep] = useState(null) // null | 'approve' | 'reject'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // What to read after a successful approval. The page is refreshed (and this
  // row leaves it) only once it is closed.
  const [told, setTold] = useState(null)

  function open(next) {
    setError(null)
    setStep(next)
  }

  async function handleApprove() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/schedule/rosters/${rosterId}/approve`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError(rosterErrorMessage(data, { nextStep: approveNextStep(data), fallback: 'Approval failed' }))
        return
      }
      setStep(null)
      // BUDGETAPPROVE.1 — approval re-projects the budget. If the numbers
      // moved since the draft was submitted, say what they are now: the
      // approval stands (the approver is the budget authority), but the
      // approver should know which figure they signed.
      // ROSTER-FIX.4 — a partial success (roster approved, block tagging
      // failed) is a 200 with a warning; show it rather than a silent refresh.
      const messages = [data.projection_changed && projectionChangedMessage(data), data.warning].filter(Boolean)
      if (messages.length) setTold(messages)
      else router.refresh()
    } catch {
      // ROSTER-FIX.4 — on this screen a button that only un-busies itself reads
      // as "approved" while the roster is still sitting in the queue.
      setError('Network error, the roster was not approved.')
    } finally {
      setBusy(false)
    }
  }

  // ROSTER-FIX.4 — D5: rejecting DELETES the draft, so the panel says so
  // plainly. The note is optional and goes to the manager who submitted it.
  async function handleReject(note) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/schedule/rosters/${rosterId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: note || null }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError(data.error || 'Rejection failed')
        return
      }
      setStep(null)
      router.refresh()
    } catch {
      setError('Network error, the roster was not rejected.')
    } finally {
      setBusy(false)
    }
  }

  if (!canApprove) {
    return <span className="text-sm text-un1t-subtle">Owner approval required</span>
  }

  if (step === 'reject') {
    return (
      <RejectReason
        id={`reject-${rosterId}`}
        label="Why? Optional, and the manager sees this."
        confirmLabel="Reject and delete draft"
        danger
        busy={busy}
        error={error}
        onBack={() => open(null)}
        onConfirm={handleReject}
      >
        <p className={CARD_NOTE.warn}>The draft is deleted and the manager will be told to adjust and publish again.</p>
      </RejectReason>
    )
  }

  return (
    <div className={ROW_ACTIONS}>
      <Button type="button" size="sm" variant="secondary" onClick={() => open('reject')}>Reject</Button>
      <Button type="button" size="sm" onClick={() => open('approve')}>Approve &amp; publish</Button>
      <ConfirmDialog
        open={step === 'approve'}
        title="Approve this roster?"
        confirmLabel="Approve & publish"
        busy={busy}
        error={error}
        onConfirm={handleApprove}
        onClose={() => open(null)}
      >
        Staff will see their shifts as soon as you confirm.
      </ConfirmDialog>
      <Modal
        open={Boolean(told)}
        onClose={() => { setTold(null); router.refresh() }}
        title="Roster approved"
        footer={<Button type="button" onClick={() => { setTold(null); router.refresh() }}>Close</Button>}
      >
        <div className="space-y-3 text-sm text-un1t-text">
          {(told || []).map((m) => <p key={m} className="whitespace-pre-line">{m}</p>)}
        </div>
      </Modal>
    </div>
  )
}
