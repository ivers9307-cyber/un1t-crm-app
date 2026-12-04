'use client'

// HIREFEE.1 — the "Venue hire" card on the staff host screen: the card on
// file (brand and last four, or none) with the consent date, a Remove card
// action, and the host's venue hire fees with Waive (with a reason), Retry
// now and Refund. Which action applies to a fee comes from the server
// (`can_waive`, `can_retry`, `refundable_cents`); the routes judge each again.
// Refund shows only to owners and masters (`canRefund`). Waive and Refund are
// confirmed in a dialog, Retry now and Remove card with a confirm prompt; the
// list reloads after every action.
//
// The card fields arrive on the host row (HOST_COLS: display fields only);
// the fees from GET /api/hosts/[id]/hire-fees. A fee's times are shown in its
// venue studio's clock (`zone`; the browser's when it has none). The consent
// date belongs to the host, not a studio, and stays in the browser's clock.

import { useState, useEffect, useCallback } from 'react'
import { CreditCard, RefreshCw, AlertTriangle, Ban, Undo2, Trash2 } from 'lucide-react'
import { Button, Card, Field, Modal } from '@/components/ui'
import { formatInZone } from '@shared/zoned-time'

const INPUT_CLASS =
  'w-full bg-un1t-bg border border-un1t-border rounded-lg px-3 py-2 text-sm ' +
  'text-un1t-text placeholder:text-un1t-muted focus:outline-none focus:border-un1t-muted'

// Light-theme status chips (bg-<c>-500/10 text-<c>-700).
const STATUS_CHIP = {
  pending: 'bg-blue-500/10 text-blue-700',
  charging: 'bg-blue-500/10 text-blue-700',
  retry_scheduled: 'bg-amber-500/10 text-amber-700',
  outstanding: 'bg-red-500/10 text-red-700',
  charged: 'bg-green-500/10 text-green-700',
  refunded: 'bg-purple-500/10 text-purple-700',
  waived: 'bg-gray-500/10 text-gray-700',
  skipped: 'bg-gray-500/10 text-gray-700',
}

export function formatHireMoney(cents, currency = 'EUR') {
  const n = Number(cents)
  const safe = Number.isFinite(n) ? n : 0
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency: currency || 'EUR' }).format(safe / 100)
  } catch {
    return `€${(safe / 100).toFixed(2)}`
  }
}

const formatDate = (iso) => {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })
}
const DATE_TIME_OPTIONS = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
/**
 * A fee's time in its venue studio's clock (`zone`, from the server); the
 * browser's clock when the fee has no zone (HIREFEE.2).
 */
const formatDateTime = (iso, zone) => {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  if (zone) {
    try { return formatInZone(ms, zone, DATE_TIME_OPTIONS) } catch { /* an unknown zone: the browser's clock */ }
  }
  return new Date(ms).toLocaleString('en-IE', DATE_TIME_OPTIONS)
}

const postJson = async (url, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const j = await res.json().catch(() => ({}))
  return { ok: res.ok && j.success !== false, status: res.status, j }
}
const errorText = (j, status) => j?.issues?.[0]?.message || j?.error || `HTTP ${status}`

/** Parse "150", "150.5", "150,50" to whole cents; null when not a positive amount. */
function eurosToCents(text) {
  const n = parseFloat(String(text).replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100)
}

function newRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? null
}

export default function HostVenueHireCard({ hostId, host, canRefund = false, onHostChanged }) {
  const [fees, setFees] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [notice, setNotice] = useState(null) // { tone: 'ok' | 'warn', text }
  const [removingCard, setRemovingCard] = useState(false)

  // The waive and refund dialogs: { fee } while open.
  const [waiving, setWaiving] = useState(null)
  const [waiveReason, setWaiveReason] = useState('')
  const [refunding, setRefunding] = useState(null)
  const [refundEuros, setRefundEuros] = useState('')
  const [refundReason, setRefundReason] = useState('')
  const [refundRequestId, setRefundRequestId] = useState(null)
  const [dialogError, setDialogError] = useState(null)
  const [dialogBusy, setDialogBusy] = useState(false)

  const loadFees = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(`/api/hosts/${hostId}/hire-fees`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) throw new Error(errorText(j, res.status))
      setFees(Array.isArray(j.data?.fees) ? j.data.fees : [])
    } catch (e) {
      setLoadError(e.message || 'Could not load the venue hire fees')
    }
  }, [hostId])

  useEffect(() => { loadFees() }, [loadFees])

  const hasCard = !!host?.hire_card_last4
  const consentDate = host?.hire_consent_at ? formatDate(host.hire_consent_at) : null

  async function removeCard() {
    if (removingCard) return
    if (!window.confirm('Remove this host\'s saved card?\n\nNothing more is charged until the host adds a card and agrees again. Fees already paid are not affected.')) return
    setRemovingCard(true)
    setNotice(null)
    try {
      const res = await fetch(`/api/hosts/${hostId}/hire-card`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) throw new Error(errorText(j, res.status))
      onHostChanged?.()
      setNotice({ tone: 'ok', text: 'Card removed.' })
    } catch (e) {
      setNotice({ tone: 'warn', text: e.message || 'Could not remove the card' })
    } finally {
      setRemovingCard(false)
    }
  }

  async function retry(fee) {
    if (busyId) return
    if (!window.confirm(`Charge the host's card ${formatHireMoney(fee.amount_cents, fee.currency)} now for ${fee.event_name || 'this event'}?`)) return
    setBusyId(fee.id)
    setNotice(null)
    try {
      const { ok, status, j } = await postJson(`/api/hosts/${hostId}/hire-fees/${fee.id}/retry`)
      if (!ok) throw new Error(errorText(j, status))
      const d = j.data || {}
      const text = d.result === 'declined' && d.decline_reason ? `${d.message} ${d.decline_reason}` : d.message
      setNotice({ tone: d.result === 'charged' ? 'ok' : 'warn', text })
    } catch (e) {
      setNotice({ tone: 'warn', text: e.message || 'Retry failed' })
    } finally {
      setBusyId(null)
      loadFees()
    }
  }

  function openWaive(fee) {
    setWaiving(fee)
    setWaiveReason('')
    setDialogError(null)
  }
  function openRefund(fee) {
    setRefunding(fee)
    setRefundEuros((fee.refundable_cents / 100).toFixed(2))
    setRefundReason('')
    // One id per request as typed: a double click, or Refund pressed again
    // after a failure with nothing changed, is the same Stripe refund. Editing
    // the amount or the reason mints a new one (Stripe refuses a key reused
    // with different values).
    setRefundRequestId(newRequestId())
    setDialogError(null)
  }
  function closeDialogs() {
    if (dialogBusy) return
    setWaiving(null)
    setRefunding(null)
  }

  async function confirmWaive(e) {
    e.preventDefault()
    if (!waiving || dialogBusy || !waiveReason.trim()) return
    setDialogBusy(true)
    setDialogError(null)
    try {
      const { ok, status, j } = await postJson(`/api/hosts/${hostId}/hire-fees/${waiving.id}/waive`, { reason: waiveReason.trim() })
      if (!ok) throw new Error(errorText(j, status))
      setNotice({ tone: 'ok', text: 'Fee waived.' })
      setWaiving(null)
    } catch (err) {
      setDialogError(err.message || 'Could not waive the fee')
    } finally {
      setDialogBusy(false)
      loadFees()
    }
  }

  async function confirmRefund(e) {
    e.preventDefault()
    if (!refunding || dialogBusy || !refundReason.trim()) return
    const cents = eurosToCents(refundEuros)
    if (cents === null || cents > refunding.refundable_cents) {
      setDialogError(`Enter an amount up to ${formatHireMoney(refunding.refundable_cents, refunding.currency)}.`)
      return
    }
    if (!refundRequestId) {
      setDialogError('This browser cannot make a refund request id. Use an up-to-date browser.')
      return
    }
    setDialogBusy(true)
    setDialogError(null)
    try {
      // The amount is always sent, so a request id fixes the whole request:
      // a repeat under the same key carries the same values.
      const body = { amount_cents: cents, reason: refundReason.trim(), request_id: refundRequestId }
      const { ok, status, j } = await postJson(`/api/hosts/${hostId}/hire-fees/${refunding.id}/refund`, body)
      // A refund found already made (now recorded): no money moved in this
      // request. Close the dialog so the next one opens with the fresh amount.
      if (!ok && j?.code === 'already_part_refunded') {
        setNotice({ tone: 'warn', text: errorText(j, status) })
        setRefunding(null)
        return
      }
      if (!ok) throw new Error(errorText(j, status))
      if (j.data?.already_refunded) setNotice({ tone: 'warn', text: 'This fee was already refunded in full. Nothing more was refunded.' })
      else if (j.data?.recorded === false) setNotice({ tone: 'warn', text: j.data.message || 'Refund sent. Press Refund on this fee again to update the record; no second refund will be made.' })
      else setNotice({ tone: 'ok', text: `Refunded ${formatHireMoney(cents, refunding.currency)}.` })
      setRefunding(null)
    } catch (err) {
      setDialogError(err.message || 'Could not refund the fee')
    } finally {
      setDialogBusy(false)
      loadFees()
    }
  }

  return (
    <Card title="Venue hire">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-un1t-text flex items-center gap-2">
          <CreditCard size={16} className="text-un1t-muted" />
          {hasCard ? (
            <span>
              Card on file: <span className="capitalize">{host.hire_card_brand || 'card'}</span> ···· {host.hire_card_last4}
              {host.hire_card_exp_month && host.hire_card_exp_year
                ? ` exp ${String(host.hire_card_exp_month).padStart(2, '0')}/${String(host.hire_card_exp_year).slice(-2)}`
                : ''}
              {consentDate ? <span className="text-un1t-muted"> · agreed {consentDate}</span> : null}
            </span>
          ) : (
            <span className="text-un1t-subtle">No card on file{consentDate ? ` · agreed ${consentDate}` : ''}</span>
          )}
        </div>
        {hasCard && (
          <Button type="button" variant="secondary" size="sm" icon={Trash2} loading={removingCard} onClick={removeCard}>
            Remove card
          </Button>
        )}
      </div>

      {notice && (
        <p role={notice.tone === 'ok' ? 'status' : 'alert'} className={`mt-3 text-xs ${notice.tone === 'ok' ? 'text-green-700' : 'text-amber-700'}`}>
          {notice.text}
        </p>
      )}

      <div className="mt-4">
        {loadError ? (
          <p className="text-xs text-stage-lost flex items-center gap-1"><AlertTriangle size={12} /> {loadError}</p>
        ) : fees === null ? (
          <p className="text-sm text-un1t-muted">Loading fees…</p>
        ) : fees.length === 0 ? (
          <p className="text-sm text-un1t-muted">No venue hire fees yet.</p>
        ) : (
          <ul className="divide-y divide-un1t-border">
            {fees.map((f) => (
              <li key={f.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-un1t-text">
                    {f.race_date ? <span className="tabular-nums">{f.race_date}</span> : null} {f.event_name || 'Event'}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-un1t-subtle">
                    <span className="tabular-nums text-un1t-text">{formatHireMoney(f.amount_cents, f.currency)}</span>
                    <span className={`inline-flex rounded-full px-2 py-0.5 font-medium ${STATUS_CHIP[f.status] || STATUS_CHIP.skipped}`}>
                      {f.state_label || f.status}
                    </span>
                    {f.next_retry_at && <span>Next try {formatDateTime(f.next_retry_at, f.zone)}</span>}
                    {f.refunded_amount_cents > 0 && <span>Refunded {formatHireMoney(f.refunded_amount_cents, f.currency)}</span>}
                    {f.paid_via === 'host_paid' && f.status === 'charged' && <span>Paid by the host</span>}
                  </p>
                  {f.status === 'outstanding' && f.failure_message && (
                    <p className="mt-1 text-xs text-un1t-muted">{f.failure_message}</p>
                  )}
                  {f.status === 'waived' && f.waive_reason && (
                    <p className="mt-1 text-xs text-un1t-muted">Waived: {f.waive_reason}</p>
                  )}
                  {f.refunded_amount_cents > 0 && f.refund_reason && (
                    <p className="mt-1 text-xs text-un1t-muted">Refund reason: {f.refund_reason}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {f.can_retry && (
                    <Button type="button" variant="secondary" size="sm" icon={RefreshCw} loading={busyId === f.id} disabled={!!busyId} onClick={() => retry(f)}>
                      Retry now
                    </Button>
                  )}
                  {f.can_waive && (
                    <Button type="button" variant="secondary" size="sm" icon={Ban} disabled={!!busyId} onClick={() => openWaive(f)}>
                      Waive
                    </Button>
                  )}
                  {canRefund && f.refundable_cents > 0 && (
                    <Button type="button" variant="secondary" size="sm" icon={Undo2} disabled={!!busyId} onClick={() => openRefund(f)}>
                      Refund
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal open={!!waiving} onClose={closeDialogs} title="Waive this fee?" dismissOnBackdrop={false}>
        {waiving && (
          <form onSubmit={confirmWaive} className="space-y-4">
            <p className="text-sm text-un1t-subtle">
              {waiving.event_name || 'This event'}: {formatHireMoney(waiving.amount_cents, waiving.currency)}. The host will not be charged
              for it, and any payment still open for it is cancelled.
            </p>
            <Field id="hire-waive-reason" label="Reason" required>
              {(p) => <input {...p} value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} maxLength={500} className={INPUT_CLASS} />}
            </Field>
            {dialogError && <p role="alert" className="text-xs text-stage-lost">{dialogError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={closeDialogs} disabled={dialogBusy}>Cancel</Button>
              <Button type="submit" loading={dialogBusy} disabled={!waiveReason.trim()}>Waive fee</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!refunding} onClose={closeDialogs} title="Refund this fee?" dismissOnBackdrop={false}>
        {refunding && (
          <form onSubmit={confirmRefund} className="space-y-4">
            <p className="text-sm text-un1t-subtle">
              {refunding.event_name || 'This event'}: up to {formatHireMoney(refunding.refundable_cents, refunding.currency)} can be
              refunded to the host&apos;s card. The event is not changed.
            </p>
            <Field id="hire-refund-amount" label="Amount (€)" required>
              {(p) => (
                <input
                  {...p}
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={refundEuros}
                  onChange={(e) => { setRefundEuros(e.target.value); setRefundRequestId(newRequestId()) }}
                  className={INPUT_CLASS}
                />
              )}
            </Field>
            <Field id="hire-refund-reason" label="Reason" required>
              {(p) => <input {...p} value={refundReason} onChange={(e) => { setRefundReason(e.target.value); setRefundRequestId(newRequestId()) }} maxLength={500} className={INPUT_CLASS} />}
            </Field>
            {dialogError && <p role="alert" className="text-xs text-stage-lost">{dialogError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={closeDialogs} disabled={dialogBusy}>Cancel</Button>
              <Button type="submit" loading={dialogBusy} disabled={!refundReason.trim()}>Refund</Button>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  )
}
