'use client'

// HIREFEE.1 — the host's venue hire fees on the Billing page, one row per
// event, with Pay now on a fee that could not be taken. The status words come
// from the API (`state_label`); nothing here invents timing text. Props are
// plain data from the server page. Pay now asks the server for a PaymentIntent,
// has Stripe confirm it on the page, then asks the server to verify the
// payment. A 409 on confirm means Stripe took the money but the record is
// still catching up: it says so and never invites a second payment.
//
// HIREFEE.2 — two ways to pay:
//   * the saved card (`savedCard`, only when it has consent): the server makes
//     the intent on that card and the page confirms it with confirmCardPayment,
//     which runs the bank's approval step if one is needed;
//   * a different card: the Payment Element opens before any intent exists
//     (deferred mode), with "Save this card" (unticked) and the standing
//     consent wording. The tick is sent when Pay is pressed, so the server
//     makes the intent keep the card; /pay/confirm saves it from the intent.

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import HostStripeElement, { loadHostStripe } from './HostStripeElement'
import { HireConsentText } from './HostBillingCard'
import { HOST_BTN, HOST_BTN_PRIMARY_SM, HOST_EYEBROW, HOST_HINT, HOST_LIST, HOST_META, HOST_NOTICE, HOST_NOTICE_TONE } from './host-ui'
import { cardBrandLabel, formatBillingDate, formatBillingMoney } from './host-billing-format'

const IN_PROGRESS = 'A payment for this fee is already in progress. Refresh in a minute.'
const NOT_YET = 'That payment has not gone through yet. Try again in a moment.'
const RECEIVED = 'Payment received. It can take a few minutes to show as paid.'
const NOT_SAVED = 'Payment received. The card could not be saved, so add it under Card on file.'
const NO_SAVED_CARD = 'Your saved card could not be used. Use a different card.'
const START_FAILED = 'Could not start the payment. Try again in a moment.'
const CONFIRM_FAILED = 'The payment could not be confirmed. Refresh in a minute.'

const post = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
})
const readJson = (res) => res.json().catch(() => null)

export default function HostHireFeeList({ fees, currency, viewOnly, publishableKeyPresent, savedCard = null, orgName = '', feeCents = 0 }) {
  const router = useRouter()
  // One payment at a time: { id, mode: 'saved' | 'new' } while its form is open.
  const [paying, setPaying] = useState(null)
  const [stripeBits, setStripeBits] = useState(null)
  const [saveCard, setSaveCard] = useState(false)
  const [busy, setBusy] = useState(false)
  // Fee ids paid at Stripe whose record is still catching up: Pay now stays hidden for them.
  const [received, setReceived] = useState(() => new Set())
  // Once Stripe has confirmed the payment it cannot be confirmed again: a retry of a failed confirm re-posts this id only.
  const confirmedRef = useRef(null)
  // The same fee id for the render (a ref cannot be read while rendering): its save box and card choice are locked.
  const [confirmedFeeId, setConfirmedFeeId] = useState(null)
  // Per fee id: { tone, text } shown under its row.
  const [notes, setNotes] = useState({})
  const note = (id, tone, text) => setNotes((n) => ({ ...n, [id]: text ? { tone, text } : undefined }))

  function stop() { confirmedRef.current = null; setConfirmedFeeId(null); setPaying(null); setStripeBits(null); setSaveCard(false) }

  function openPay(fee) {
    if (viewOnly || busy) return
    // Start clean: nothing from a previous fee's form (intent id, Stripe form, message) carries over.
    stop(); note(fee.id, 'bad', null)
    setPaying({ id: fee.id, mode: savedCard ? 'saved' : 'new' })
  }

  function chooseDifferentCard(fee) {
    if (viewOnly || busy) return
    confirmedRef.current = null; setConfirmedFeeId(null)
    note(fee.id, 'bad', null)
    setStripeBits(null); setSaveCard(false)
    setPaying({ id: fee.id, mode: 'new' })
  }

  function toggleSave(checked) {
    setSaveCard(checked)
    // The card form must ask for what the intent will ask for, or Stripe refuses the confirm.
    stripeBits?.elements?.update({ setupFutureUsage: checked ? 'off_session' : null })
  }

  /** Ask the server for the intent. Returns its data, or null when there is nothing to confirm (a note says why). */
  async function startIntent(fee, body) {
    const res = await post(`/api/host/billing/fees/${fee.id}/pay`, body)
    const json = await readJson(res)
    if (res.status === 409) {
      if (json?.code === 'no_saved_card') note(fee.id, 'bad', NO_SAVED_CARD)
      else note(fee.id, 'warn', IN_PROGRESS)
      return null
    }
    if (!res.ok) { note(fee.id, 'bad', START_FAILED); return null }
    if (json?.data?.already_paid) { stop(); router.refresh(); return null }
    if (!json?.data?.clientSecret) { note(fee.id, 'bad', START_FAILED); return null }
    return json.data
  }

  /** Ask the server whether the confirmed payment went through, and settle the page. */
  async function postConfirm(fee) {
    const res = await post(`/api/host/billing/fees/${fee.id}/pay/confirm`, { payment_intent_id: confirmedRef.current.intentId })
    const body = await readJson(res)
    if (res.status === 409) {
      if (body?.code === 'needs_review') {
        // Paid at Stripe, record still catching up: close the form so nothing invites a second payment.
        stop(); setReceived((r) => new Set(r).add(fee.id)); note(fee.id, 'ok', RECEIVED)
      } else {
        // Not paid yet (or an unknown 409): keep the form so a retry can re-post.
        note(fee.id, 'warn', NOT_YET)
      }
      return
    }
    if (!res.ok) {
      note(fee.id, 'bad', body?.error || CONFIRM_FAILED)
      return
    }
    stop()
    if (body?.data?.card_saved === false) {
      // The fee is paid; only keeping the card failed.
      setReceived((r) => new Set(r).add(fee.id)); note(fee.id, 'warn', NOT_SAVED)
    }
    router.refresh()
  }

  async function payWithSaved(fee) {
    if (viewOnly || busy) return
    setBusy(true); note(fee.id, 'bad', null)
    try {
      if (confirmedRef.current?.feeId !== fee.id) {
        const start = await startIntent(fee, { use_saved_card: true })
        if (!start) return
        const stripe = await loadHostStripe()
        if (!stripe) { note(fee.id, 'bad', START_FAILED); return }
        // The intent already has the saved card attached on the server.
        const result = await stripe.confirmCardPayment(start.clientSecret)
        if (result.error) { note(fee.id, 'bad', result.error.message || 'The payment did not go through.'); return }
        confirmedRef.current = { feeId: fee.id, intentId: result.paymentIntent.id }
        setConfirmedFeeId(fee.id)
      }
      await postConfirm(fee)
    } catch {
      note(fee.id, 'bad', CONFIRM_FAILED)
    } finally {
      setBusy(false)
    }
  }

  async function payWithNew(fee) {
    if (viewOnly || busy || !stripeBits) return
    setBusy(true); note(fee.id, 'bad', null)
    try {
      if (confirmedRef.current?.feeId !== fee.id) {
        const { stripe, elements } = stripeBits
        // Check the card form before an intent is made for it.
        const submitted = await elements.submit()
        if (submitted?.error) { note(fee.id, 'bad', submitted.error.message || 'Check the card details.'); return }
        const start = await startIntent(fee, { save_card: saveCard })
        if (!start) return
        const result = await stripe.confirmPayment({ elements, clientSecret: start.clientSecret, redirect: 'if_required' })
        if (result.error) { note(fee.id, 'bad', result.error.message || 'The payment did not go through.'); return }
        confirmedRef.current = { feeId: fee.id, intentId: result.paymentIntent.id }
        setConfirmedFeeId(fee.id)
      }
      await postConfirm(fee)
    } catch {
      note(fee.id, 'bad', CONFIRM_FAILED)
    } finally {
      setBusy(false)
    }
  }

  const amountLabel = (f) => formatBillingMoney(f.amount_cents, currency)
  const savedLabel = savedCard ? `${cardBrandLabel(savedCard.brand)} •••• ${savedCard.last4}` : ''

  return (
    <section className="mt-8">
      <h2 className={`${HOST_EYEBROW} mb-3`}>Venue hire fees</h2>
      {fees.length === 0 ? (
        <p className={HOST_HINT}>No venue hire fees yet.</p>
      ) : (
        <ul className={`${HOST_LIST} overflow-hidden`}>
          {fees.map((f) => {
            const n = notes[f.id]
            const open = paying?.id === f.id && f.status === 'outstanding'
            const confirmedHere = confirmedFeeId === f.id
            return (
              <li key={f.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-host-text">{f.event_name || 'Event'}</p>
                    <p className={HOST_META}>{formatBillingDate(f.race_date)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 text-sm">
                    <span className="tabular-nums text-host-text">{amountLabel(f)}</span>
                    <span className="text-host-hint">{f.state_label}</span>
                    {f.status === 'outstanding' && !open && !received.has(f.id) && publishableKeyPresent && (
                      <button type="button" className={HOST_BTN_PRIMARY_SM} disabled={viewOnly || busy} onClick={() => openPay(f)}>
                        Pay now
                      </button>
                    )}
                  </div>
                </div>
                {f.status === 'outstanding' && !publishableKeyPresent && (
                  <p className={`${HOST_HINT} mt-2`}>Card payments are not set up yet</p>
                )}
                {open && paying.mode === 'saved' && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" className={HOST_BTN_PRIMARY_SM} disabled={viewOnly || busy} onClick={() => payWithSaved(f)}>
                      {`Pay ${amountLabel(f)} with ${savedLabel}`}
                    </button>
                    <button type="button" className={HOST_BTN} disabled={viewOnly || busy || confirmedHere} onClick={() => chooseDifferentCard(f)}>
                      Use a different card
                    </button>
                    <button type="button" className={HOST_BTN} disabled={busy} onClick={stop}>Cancel</button>
                  </div>
                )}
                {open && paying.mode === 'new' && (
                  <div className="mt-4 space-y-3">
                    <HostStripeElement deferred={{ amount: f.amount_cents, currency }} onReady={setStripeBits} />
                    <label className="flex items-start gap-2 text-sm text-host-text">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={saveCard}
                        disabled={viewOnly || busy || !stripeBits || confirmedHere}
                        onChange={(e) => toggleSave(e.target.checked)}
                      />
                      <span>Save this card for future venue hire fees</span>
                    </label>
                    <p className={HOST_HINT}>
                      <HireConsentText orgName={orgName} feeCents={feeCents} currency={currency} />
                    </p>
                    <div className="flex gap-2">
                      <button type="button" className={HOST_BTN_PRIMARY_SM} disabled={viewOnly || busy || !stripeBits} onClick={() => payWithNew(f)}>
                        {`Pay ${amountLabel(f)}`}
                      </button>
                      <button type="button" className={HOST_BTN} disabled={busy} onClick={stop}>Cancel</button>
                    </div>
                    <p className={HOST_HINT}>This pays this fee only.</p>
                  </div>
                )}
                {n && <div role={n.tone === 'ok' ? 'status' : 'alert'} className={`${HOST_NOTICE} ${HOST_NOTICE_TONE[n.tone]} mt-3`}>{n.text}</div>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
