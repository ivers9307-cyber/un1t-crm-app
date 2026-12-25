'use client'

// HIREFEE.1 — the "Venue hire" card on the staff host screen: the card on
// file (brand and last four, or none) with the consent date, a Remove card
// action, and the host's venue hire fees with Waive (with a reason), Retry
// now and Refund. Which action applies to a fee comes from the server
// (`can_waive`, `can_retry`, `refundable_cents`); the routes judge each again.
// Refund shows only to owners and masters (`canRefund`). Every action is
// confirmed in a dialog first; the list reloads after every action.
//
// The card fields arrive on the host row (HOST_COLS: display fields only);
// the fees from GET /api/hosts/[id]/hire-fees. A fee's times are shown in its
// venue studio's clock (`zone`; the browser's when it has none). The consent
// date belongs to the host, not a studio, and stays in the browser's clock.

import { useState, useEffect, useCallback } from 'react'
import { CreditCard, RefreshCw, Ban, Undo2, Trash2 } from 'lucide-react'
import { Button, Field, Loading, Modal, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { LIST, ROW, ROW_WORDS, ROW_ACTIONS } from '@/components/requests/row-styles'
import { changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { formatInZone } from '@shared/zoned-time'
import { CRASHED, NoAnswer } from './host/requests'
import { CardButton, FULL } from './host/parts'

const STATUS_TONE = {
  charging: 'apricot',
  retry_scheduled: 'apricot',
  outstanding: 'rose',
  charged: 'mint',
  refunded: 'plum',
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
  return readReply(res)
}
// An answer nobody can read, or a crash (the server's fixed 500), says nothing
// about whether money moved: never "failed", and never "done".
const readReply = async (res) => {
  const j = await res.json().catch(() => null)
  const words = j?.issues?.[0]?.message || j?.error
  if (!j || words === CRASHED || (res.status >= 500 && !words)) throw new NoAnswer()
  return { ok: res.ok && j.success !== false, status: res.status, j }
}
const errorText = (j, status) => j?.issues?.[0]?.message || j?.error || `The server refused this (HTTP ${status}).`

const NOT_KNOWN = {
  card: 'No clear answer came back, so it is not known whether the card was removed. Reload the page to check.',
  charge: "No clear answer came back, so it is not known whether the host's card was charged. Check this fee in the list, and the payment in Stripe, before trying again.",
  waive: 'No clear answer came back, so it is not known whether the fee was waived. Check this fee in the list before trying again.',
  refund: 'No clear answer came back, so it is not known whether the refund was made. Check the payment in Stripe. Pressing Refund again with nothing changed here will not refund twice.',
}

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
  const [ask, askDialog] = useAsk()

  const loadFees = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(`/api/hosts/${hostId}/hire-fees`)
      const { ok, status, j } = await readReply(res)
      if (!ok) throw new Error(errorText(j, status))
      setFees(Array.isArray(j.data?.fees) ? j.data.fees : [])
    } catch (e) {
      setLoadError(readProblem(e, 'the venue hire fees'))
    }
  }, [hostId])

  useEffect(() => { loadFees() }, [loadFees])

  const hasCard = !!host?.hire_card_last4
  const consentDate = host?.hire_consent_at ? formatDate(host.hire_consent_at) : null

  async function removeCard() {
    if (removingCard) return
    if (!(await ask({
      title: "Remove this host's saved card?",
      body: 'Nothing more is charged until the host adds a card and agrees again. Fees already paid are not affected.',
      confirmLabel: 'Remove card',
      danger: true,
    }))) return
    setRemovingCard(true)
    setNotice(null)
    try {
      const res = await fetch(`/api/hosts/${hostId}/hire-card`, { method: 'DELETE' })
      const { ok, status, j } = await readReply(res)
      if (!ok) throw new Error(errorText(j, status))
      onHostChanged?.()
      setNotice({ tone: 'ok', text: 'Card removed.' })
    } catch (e) {
      setNotice({ tone: 'warn', text: changeProblem(e, NOT_KNOWN.card) })
    } finally {
      setRemovingCard(false)
    }
  }

  async function retry(fee) {
    if (busyId) return
    const amount = formatHireMoney(fee.amount_cents, fee.currency)
    if (!(await ask({
      title: `Charge the host's card ${amount} now for ${fee.event_name || 'this event'}?`,
      body: host?.name ? `${host.name} pays, with the card they saved.` : undefined,
      confirmLabel: `Charge ${amount}`,
    }))) return
    setBusyId(fee.id)
    setNotice(null)
    try {
      const { ok, status, j } = await postJson(`/api/hosts/${hostId}/hire-fees/${fee.id}/retry`)
      if (!ok) throw new Error(errorText(j, status))
      const d = j.data || {}
      const text = d.result === 'declined' && d.decline_reason ? `${d.message} ${d.decline_reason}` : d.message
      setNotice({ tone: d.result === 'charged' ? 'ok' : 'warn', text })
    } catch (e) {
      setNotice({ tone: 'warn', text: changeProblem(e, NOT_KNOWN.charge) })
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
      setDialogError(changeProblem(err, NOT_KNOWN.waive))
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
      setDialogError(changeProblem(err, NOT_KNOWN.refund))
    } finally {
      setDialogBusy(false)
      loadFees()
    }
  }

  return (
    <FormSection
      title="Venue hire"
      action={hasCard && (
        <CardButton type="button" size="sm" icon={Trash2} loading={removingCard} onClick={removeCard}>Remove card</CardButton>
      )}
    >
      <div className="flex items-start gap-2 text-sm text-un1t-text">
        <CreditCard size={16} className="mt-0.5 shrink-0 text-un1t-subtle" aria-hidden="true" />
        {hasCard ? (
          <span>
            Card on file: <span className="capitalize">{host.hire_card_brand || 'card'}</span> ···· {host.hire_card_last4}
            {host.hire_card_exp_month && host.hire_card_exp_year
              ? ` exp ${String(host.hire_card_exp_month).padStart(2, '0')}/${String(host.hire_card_exp_year).slice(-2)}`
              : ''}
            {consentDate ? <span className="text-un1t-subtle"> · agreed {consentDate}</span> : null}
          </span>
        ) : (
          <span className="text-un1t-subtle">No card on file{consentDate ? ` · agreed ${consentDate}` : ''}</span>
        )}
      </div>

      {notice && (
        <p
          role={notice.tone === 'ok' ? 'status' : 'alert'}
          className={`rounded-lg p-3 text-sm ${notice.tone === 'ok' ? 'bg-tone-mint text-tone-mint-ink' : 'bg-tone-apricot text-tone-apricot-ink'}`}
        >
          {notice.text}
        </p>
      )}

      {loadError ? (
        <LoadProblem what="The venue hire fees could not be loaded." detail={loadError} onRetry={loadFees} />
      ) : fees === null ? (
        <Loading inline label="Loading fees…" />
      ) : fees.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No venue hire fees yet.</p>
      ) : (
        <ul className={LIST}>
          {fees.map((f) => (
            <li key={f.id} className={ROW}>
              <div className={ROW_WORDS}>
                <p className="break-words text-sm font-medium text-un1t-text">
                  {f.race_date ? <span className="tabular-nums">{f.race_date}</span> : null} {f.event_name || 'Event'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-un1t-subtle">
                  <span className="font-medium tabular-nums text-un1t-text">{formatHireMoney(f.amount_cents, f.currency)}</span>
                  <Tag tone={STATUS_TONE[f.status] || 'neutral'}>{f.state_label || f.status}</Tag>
                  {f.next_retry_at && <span>Next try {formatDateTime(f.next_retry_at, f.zone)}</span>}
                  {f.refunded_amount_cents > 0 && <span>Refunded {formatHireMoney(f.refunded_amount_cents, f.currency)}</span>}
                  {f.paid_via === 'host_paid' && f.status === 'charged' && <span>Paid by the host</span>}
                </div>
                {f.status === 'outstanding' && f.failure_message && (
                  <p className="text-sm text-un1t-subtle">{f.failure_message}</p>
                )}
                {f.status === 'waived' && f.waive_reason && (
                  <p className="text-sm text-un1t-subtle">Waived: {f.waive_reason}</p>
                )}
                {f.refunded_amount_cents > 0 && f.refund_reason && (
                  <p className="text-sm text-un1t-subtle">Refund reason: {f.refund_reason}</p>
                )}
              </div>
              <div className={ROW_ACTIONS}>
                {f.can_retry && (
                  <CardButton type="button" size="sm" icon={RefreshCw} loading={busyId === f.id} disabled={!!busyId} onClick={() => retry(f)}>
                    Retry now
                  </CardButton>
                )}
                {f.can_waive && (
                  <CardButton type="button" size="sm" icon={Ban} disabled={!!busyId} onClick={() => openWaive(f)}>
                    Waive
                  </CardButton>
                )}
                {canRefund && f.refundable_cents > 0 && (
                  <CardButton type="button" size="sm" icon={Undo2} disabled={!!busyId} onClick={() => openRefund(f)}>
                    Refund
                  </CardButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!waiving} onClose={closeDialogs} title="Waive this fee?" dismissOnBackdrop={false}>
        {waiving && (
          <form onSubmit={confirmWaive} className="space-y-4">
            <p className="text-sm text-un1t-subtle">
              {waiving.event_name || 'This event'}: {formatHireMoney(waiving.amount_cents, waiving.currency)}. The host will not be charged
              for it, and any payment still open for it is cancelled.
            </p>
            <Field id="hire-waive-reason" label="Reason" required>
              {(p) => <input {...p} value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} maxLength={500} className={FULL} />}
            </Field>
            {dialogError && <NoteStrip>{dialogError}</NoteStrip>}
            <div className="flex flex-wrap justify-end gap-2 max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1">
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
                  className={FULL}
                />
              )}
            </Field>
            <Field id="hire-refund-reason" label="Reason" required>
              {(p) => <input {...p} value={refundReason} onChange={(e) => { setRefundReason(e.target.value); setRefundRequestId(newRequestId()) }} maxLength={500} className={FULL} />}
            </Field>
            {dialogError && <NoteStrip>{dialogError}</NoteStrip>}
            <div className="flex flex-wrap justify-end gap-2 max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1">
              <Button type="button" variant="secondary" onClick={closeDialogs} disabled={dialogBusy}>Cancel</Button>
              <Button type="submit" loading={dialogBusy} disabled={!refundReason.trim()}>Refund</Button>
            </div>
          </form>
        )}
      </Modal>
      {askDialog}
    </FormSection>
  )
}
