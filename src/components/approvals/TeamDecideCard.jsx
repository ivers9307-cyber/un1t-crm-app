'use client'

// APPROVALSQ.4 — one card for a team-and-money item that is decided in place on
// /approvals. The provider's TEAM_ACTIONS entry says which route each button
// calls; this component owns only the presses: one request per press (in-flight
// ref), Decline always through a small panel, an optional confirm before an
// approve that gives something back, and the route's own words on failure.
// No <form>: every button is type="button".
import { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { TEAM_ACTIONS } from '@/lib/approvals/team-actions'
import { studioChip, metaIsPlace } from '@/lib/approvals/studio-request'
import { CARD_INPUT, CARD_NOTE, CARD_PANEL, PANEL_BUTTONS } from './card-styles'
import CustomerCardShell from './CustomerCardShell'
import StudioLink from './StudioLink'
import { formatApprovalDateTime } from './format-date-time'
import { formatAmount } from './format-amount'

// An action may define approvedTextWithWarnings / declinedTextWithWarnings: the
// outcome shown when the success answer carried warnings, so the sentence never
// asserts what a warning denies. Default is the bare word.
function outcomeText(cfg, kind, warned) {
  if (kind === 'other') return cfg.other.doneText
  if (kind === 'approve') return warned ? (cfg.approvedTextWithWarnings || 'Approved.') : cfg.approvedText
  return warned ? (cfg.declinedTextWithWarnings || 'Declined.') : cfg.declinedText
}

// Every warning a success answer carries: `warnings` (array) and/or `warning`.
function answerWarnings(body) {
  const out = []
  if (Array.isArray(body?.warnings)) for (const w of body.warnings) if (typeof w === 'string' && w.trim()) out.push(w)
  if (typeof body?.warning === 'string' && body.warning.trim()) out.push(body.warning)
  return out
}

export default function TeamDecideCard({
  item, providerKey, providerLabel, timezone = null, onDecided, extra, activeStudioId = null,
  approveDisabledReason, afterApprove, onApproveFailure, startingReason = '',
}) {
  const cfg = TEAM_ACTIONS[providerKey]
  const [mode, setMode] = useState('idle') // 'idle' | 'confirm' | 'decline' | 'other'
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null) // { text, node, warnings }
  const [failureNode, setFailureNode] = useState(null) // set by onApproveFailure
  const inFlight = useRef(false)

  // `perform` is the request this press makes; it returns a Result. Shared by
  // the Approve and Decline buttons and by a follow-up step (approveAgain).
  async function settle(kind, perform) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await perform()
      if (!result?.ok) {
        // A card may take over a failed approve with its own step (a swap
        // conflict). The node replaces the generic error line; it gets the
        // result and controls to run another approve or go back.
        const node = kind === 'approve' && onApproveFailure
          ? onApproveFailure(result, { approveAgain, dismiss: () => setFailureNode(null) })
          : null
        if (node) {
          setFailureNode(node)
        } else {
          setFailureNode(null)
          setError(result?.error || 'Something went wrong. Please try again.')
        }
        if (kind === 'approve') setMode('idle')
        return
      }
      setFailureNode(null)
      const warnings = answerWarnings(result.body)
      setDone({
        text: outcomeText(cfg, kind, warnings.length > 0),
        warnings,
        node: kind === 'approve' && afterApprove ? afterApprove(result) : null,
      })
      onDecided?.()
    } catch (e) {
      setError(e?.message || 'Something went wrong. Please try again.')
      if (kind === 'approve') setMode('idle')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function approveAgain(perform) { return settle('approve', perform) }

  const blocked = typeof approveDisabledReason === 'string' && approveDisabledReason.length > 0

  function run(kind) {
    if (kind === 'approve' && blocked) return undefined
    return settle(kind, () => (kind === 'approve' ? cfg.approve(item) : cfg.decline(item, reason.trim() || null)))
  }

  // `other` is an action's third answer, always behind its own confirm.
  const pressOther = () => settle('other', () => cfg.other.run(item))

  function pressApprove() {
    if (blocked) return
    if (cfg.approveConfirm) { setError(null); setMode('confirm'); return }
    run('approve')
  }

  const reasonMissing = cfg.reasonRequired && !reason.trim()
  const amount = formatAmount(item.amount, item.currency)

  let actions
  if (done) {
    actions = done.node || null
  } else if (failureNode) {
    actions = null
  } else if (mode === 'confirm') {
    actions = (
      <div className={CARD_PANEL}>
        <p className="text-sm text-un1t-text">{cfg.approveConfirm}</p>
        <div className={PANEL_BUTTONS}>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setMode('idle')}>Back</Button>
          <Button type="button" size="sm" variant="primary" loading={busy} disabled={busy} onClick={() => run('approve')}>Confirm</Button>
        </div>
      </div>
    )
  } else if (mode === 'other') {
    actions = (
      <div className={CARD_PANEL}>
        <p className="text-sm text-un1t-text">{cfg.other.confirm}</p>
        <div className={PANEL_BUTTONS}>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => { setMode('idle'); setError(null) }}>Back</Button>
          <Button type="button" size="sm" variant="primary" loading={busy} disabled={busy} onClick={pressOther}>Confirm</Button>
        </div>
      </div>
    )
  } else if (mode === 'decline') {
    const inputId = `decline-reason-${providerKey}-${item.id}`
    actions = (
      <div className={CARD_PANEL}>
        {/* An action with declineConfirm takes no note: the route stores none. */}
        {cfg.declineConfirm ? <p className="text-sm text-un1t-text">{cfg.declineConfirm}</p> : (
          <>
            <label htmlFor={inputId} className="block text-sm font-medium text-un1t-text">{cfg.reasonLabel}</label>
            <input
              id={inputId}
              type="text"
              value={reason}
              maxLength={1000}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              className={`w-full ${CARD_INPUT}`}
            />
          </>
        )}
        <div className={PANEL_BUTTONS}>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => { setMode('idle'); setError(null) }}>Back</Button>
          <Button type="button" size="sm" variant="primary" loading={busy} disabled={busy || reasonMissing} onClick={() => run('decline')}>Confirm</Button>
        </div>
      </div>
    )
  } else {
    actions = (
      <>
        {cfg.other && (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setError(null); setMode('other') }}>{cfg.other.label}</Button>
        )}
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => { setError(null); setReason((r) => r || startingReason); setMode('decline') }}>{cfg.declineLabel}</Button>
        <Button type="button" size="sm" variant="primary" loading={busy} disabled={busy || blocked} onClick={pressApprove}>{cfg.approveLabel}</Button>
        {blocked && <span className="w-full text-sm text-un1t-subtle md:text-right">{approveDisabledReason}</span>}
      </>
    )
  }

  return (
    <CustomerCardShell
      source={providerLabel}
      sourceTone="plum"
      name={item.title}
      studio={studioChip(item, activeStudioId)}
      meta={item.meta}
      metaIsPlace={metaIsPlace(providerKey)}
      when={`Submitted ${formatApprovalDateTime(item.submittedAt, timezone)}`}
      amount={amount}
      summary={item.subtitle}
      links={item.reviewUrl && <StudioLink item={item} activeStudioId={activeStudioId} href={item.reviewUrl}>Open in {cfg.pageLabel}</StudioLink>}
      outcome={done ? { tone: 'ok', text: done.text } : null}
      error={error}
      actions={actions}
    >
      {item.warning && <div className={CARD_NOTE.warn}>{item.warning}</div>}
      {done?.warnings?.map((w, i) => (
        <div key={i} className={CARD_NOTE.warn}>{w}</div>
      ))}
      {extra}
      {!done && failureNode}
    </CustomerCardShell>
  )
}
