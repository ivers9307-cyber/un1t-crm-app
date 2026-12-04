'use client'
// REFUNDCANCEL.2 — the host's Refund dialog, opened from an entry on the
// attendee list. Richard, 1 Dec 2026: refunds for a host's event are issued
// by the host. The money comes back from the host's own Stripe account.
//
// One payment at a time: an entry usually has one (the entry itself), and a
// second when the person paid a price difference to change date. A full
// refund of an upcoming entry cancels the booking; on a partial refund the
// host must choose "Cancel the booking" or "Keep the booking" (neither starts
// selected). A date change's price difference never cancels and never asks.
//
// The server decides everything (POST /api/host/orders/[id]/refund → the
// shared refund core); this form only words it, with the same lines the
// Orders page uses (src/lib/refund-booking-copy.js, audience 'host').
// Host portal tokens only, so it follows the host's light or dark theme.
import { useId, useRef, useState } from 'react'
import { HOST_BTN, HOST_BTN_PRIMARY, HOST_HINT, HOST_INPUT, HOST_LABEL, HOST_NOTICE, HOST_NOTICE_TONE } from '@/components/host/host-ui'
import { refundBookingPrompt, refundOutcomeText, refundOutcomeNeedsAction, refundAmountNote, CHOICE_REQUIRED_TEXT, CANCEL_LABEL, KEEP_LABEL } from '@/lib/refund-booking-copy'

function money(cents, currency = 'EUR') {
  try { return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format((Number(cents) || 0) / 100) } catch { return `${((Number(cents) || 0) / 100).toFixed(2)} ${currency}` }
}
const euros = (cents) => ((Number(cents) || 0) / 100).toFixed(2)
// True because the retry carries the same request id (see requestRef below).
const NO_ANSWER = 'No answer came back, so the refund may or may not have gone through. Press Refund again to check: the same refund is never paid twice.'

/**
 * @param {{ entry: { id: string, label: string },
 *   refundables: Array<{ order_id: string, label: string, remaining_cents: number, currency: string, booking_state: string|null }>,
 *   onClose: () => void, onRefunded: () => void }} props
 *   onRefunded is called when the host closes the dialog AFTER a refund went
 *   through (so the outcome stays readable first).
 */
export default function HostRefundDialog({ entry, refundables, onClose, onRefunded }) {
  const list = Array.isArray(refundables) ? refundables : []
  const uid = useId()
  const [orderId, setOrderId] = useState(list[0]?.order_id || null)
  const payment = list.find((p) => p.order_id === orderId) || list[0]
  const [amount, setAmount] = useState(() => euros(list[0]?.remaining_cents))
  const [reason, setReason] = useState('')
  const [choice, setChoice] = useState(null) // null = not chosen yet
  const [serverWantsChoice, setServerWantsChoice] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null) // { text, warn } once the refund went through
  // The id of this refund REQUEST. A retry of the same payment and amount
  // carries the same one, so when the answer to a refund is lost the server
  // can say "that already went through" instead of paying again (mig 888).
  // A different payment or amount is a different request.
  const requestRef = useRef({ key: null, id: null })

  if (!payment) return null
  const cents = Math.round((Number(amount) || 0) * 100)
  const isPartial = cents > 0 && cents < payment.remaining_cents
  const bookingState = serverWantsChoice ? 'upcoming' : payment.booking_state
  const prompt = refundBookingPrompt({ bookingState, isPartial, audience: 'host' })

  function pick(p) {
    setOrderId(p.order_id)
    setAmount(euros(p.remaining_cents))
    setChoice(null)
    setServerWantsChoice(false)
    setError(null)
  }

  async function submit() {
    if (busy) return
    if (!reason.trim()) return setError('Give a reason for the refund.')
    if (!Number.isFinite(Number(amount)) || cents <= 0) return setError('Enter an amount above zero.')
    if (cents > payment.remaining_cents) return setError(`You can refund up to ${money(payment.remaining_cents, payment.currency)}.`)
    const needsChoice = prompt.kind === 'choice'
    if (needsChoice && choice === null) return setError(CHOICE_REQUIRED_TEXT)
    const requestKey = `${payment.order_id}:${cents}`
    if (requestRef.current.key !== requestKey || !requestRef.current.id) requestRef.current = { key: requestKey, id: crypto.randomUUID() }
    const request_id = requestRef.current.id
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/host/orders/${payment.order_id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // No amount means "everything that is left": the server then always
        // cancels an upcoming booking. The choice rides only when it was asked.
        body: JSON.stringify(isPartial
          ? { amount_cents: cents, reason: reason.trim(), ...(needsChoice ? { cancel_booking: choice } : {}), request_id }
          : { reason: reason.trim(), request_id }),
      })
      // An answer that cannot be read (a timeout page, a dropped connection)
      // is NOT a refusal: the refund may have gone through.
      const j = await res.json().catch(() => null)
      if (!j) return setError(NO_ANSWER)
      if (!res.ok || j.success === false) {
        if (j.code === 'booking_choice_required') setServerWantsChoice(true)
        setError(j.error || 'The refund could not be made. Try again.')
        return
      }
      requestRef.current = { key: null, id: null }
      const note = refundAmountNote(cents, j.data, (c) => money(c, payment.currency))
      setDone({ text: `${refundOutcomeText(j.data, 'host') || 'Refunded.'}${note}`, warn: refundOutcomeNeedsAction(j.data?.booking_outcome) })
    } catch {
      setError(NO_ANSWER)
    } finally {
      setBusy(false)
    }
  }

  const title = `Refund ${entry?.label || 'entry'}`
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-md rounded-xl border border-host-border bg-host-panel p-5 text-left whitespace-normal">
        <h2 className="text-[17px] font-semibold text-host-text">{title}</h2>

        {done ? (
          <>
            <p role="status" className={`mt-4 ${HOST_NOTICE} ${done.warn ? HOST_NOTICE_TONE.warn : HOST_NOTICE_TONE.ok}`}>{done.text}</p>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={onRefunded} className={HOST_BTN_PRIMARY}>Done</button>
            </div>
          </>
        ) : (
          <>
            <p className={`mt-1 ${HOST_HINT}`}>The money goes back to the card it was paid with, from your Stripe account.</p>

            {list.length > 1 && (
              <fieldset className="mt-4">
                <legend className={HOST_LABEL}>Which payment</legend>
                <div className="mt-2 space-y-2">
                  {list.map((p) => (
                    <label key={p.order_id} className="flex items-center gap-2 text-sm text-host-text">
                      <input type="radio" name={`${uid}-payment`} checked={p.order_id === payment.order_id} onChange={() => pick(p)} aria-label={`${p.label}, ${money(p.remaining_cents, p.currency)} left`} />
                      <span>{p.label}</span>
                      <span className="text-host-hint">{money(p.remaining_cents, p.currency)} left</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="mt-4">
              <label htmlFor={`${uid}-amount`} className={HOST_LABEL}>Amount</label>
              <input id={`${uid}-amount`} type="number" inputMode="decimal" min="0.01" step="0.01" max={euros(payment.remaining_cents)} value={amount}
                onChange={(e) => { setAmount(e.target.value); setError(null) }} className={`mt-1 ${HOST_INPUT}`} />
              <p className={`mt-1 ${HOST_HINT}`}>Up to {money(payment.remaining_cents, payment.currency)}. Lower it for a partial refund.</p>
            </div>

            <div className="mt-4">
              <label htmlFor={`${uid}-reason`} className={HOST_LABEL}>Reason</label>
              <input id={`${uid}-reason`} type="text" maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); setError(null) }} className={`mt-1 ${HOST_INPUT}`} />
            </div>

            {prompt.kind === 'note' && <p className={`mt-4 ${HOST_NOTICE} ${HOST_NOTICE_TONE.info}`}>{prompt.text}</p>}
            {prompt.kind === 'choice' && (
              <fieldset className="mt-4">
                <legend className={HOST_LABEL}>What happens to the booking</legend>
                <div className="mt-2 space-y-2">
                  <label className="flex items-center gap-2 text-sm text-host-text">
                    <input type="radio" name={`${uid}-booking`} checked={choice === true} onChange={() => { setChoice(true); setError(null) }} />
                    {CANCEL_LABEL}
                  </label>
                  <label className="flex items-center gap-2 text-sm text-host-text">
                    <input type="radio" name={`${uid}-booking`} checked={choice === false} onChange={() => { setChoice(false); setError(null) }} />
                    {KEEP_LABEL}
                  </label>
                </div>
              </fieldset>
            )}

            {error && <p role="alert" className={`mt-4 ${HOST_NOTICE} ${HOST_NOTICE_TONE.bad}`}>{error}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={onClose} disabled={busy} className={HOST_BTN}>Cancel</button>
              <button type="button" onClick={submit} disabled={busy} className={HOST_BTN_PRIMARY}>{busy ? 'Refunding…' : 'Refund'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
