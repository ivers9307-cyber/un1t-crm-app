'use client'

// RaceCheckoutPage — embedded Revolut checkout for a race signup
// (mig 084). The race_payment row + Revolut order were created by
// /api/public/events/[slug]/register; this page only mounts the SDK
// against the existing order token.
//
// Flow:
//   1. Fetch /api/public/event-payments/[paymentId] — has the race
//      details + checkout token + status.
//   2. If status='completed' → redirect to /race/[slug]/confirmed
//      (handles the case where the buyer clicked back-then-forward
//      and the webhook landed in between).
//   3. A `pending` payment mounts the provider's embedded checkout.
//   4. onSuccess → push to /race/[slug]/confirmed?registration=...
//   5. Any other status is an END STATE (`endState`, `END_COPY`): the page
//      says what happened and offers the way forward, never an empty panel.
//
// What "try again" can do. A payment row leaves `pending` only when the
// provider's own object is finished, on both rails:
//   failed     Revolut: the order itself is in its terminal `failed` state.
//              Stripe: a delayed method was refused after the Checkout Session
//              completed (checkout.session.async_payment_failed).
//   abandoned  Revolut: the order was cancelled. Stripe: the session expired.
// Neither can be paid again, so both send the buyer to the event page to
// register again: the register route clears their stale unpaid entry and
// makes a fresh one with a new checkout (`resolveRebookState`).
// A card the provider declines INSIDE the widget is different: the order or
// session is still open and the row is still `pending`, so the checkout stays
// mounted with a plain sentence above it and a "Reload checkout" button, which
// reads the payment again and lands on whichever state is now true.

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { loadStripe } from '@stripe/stripe-js'
import { Loader2, AlertCircle, CheckCircle2, Lock } from 'lucide-react'
import { loadRevolutSdk, revolutMode, revolutPublicKey } from '@/lib/revolut-embed'
import { REVOLUT_FIT_CLS } from '@/lib/revolut-fit'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'

// Sentences shown above the widget. The provider's own message is never shown:
// it is written for developers and names things a buyer cannot act on.
const PAY_ERROR_COPY = {
  declined: 'That payment did not go through. Check your details and try again, or reload the checkout.',
  unavailable: 'We could not load the payment form. Reload the checkout to try again.',
  reload: 'Reload checkout',
}
const LOAD_ERROR_COPY = {
  not_found: 'We could not find this payment. Check the link, or go back to the event page to register.',
  network: 'We could not load this payment. Wait a moment and try again.',
  retry: 'Try again',
}

// The end states of a payment that is no longer `pending`. `action` is the
// link's words; where it goes is decided in `endState`.
const END_COPY = {
  paid: { title: 'This is paid', body: 'Your payment went through. There is nothing more to pay.', action: 'View your confirmation', gapAction: 'Back to your entry' },
  failed: { title: 'Payment did not go through', body: 'This payment failed and this checkout is now closed, so your place is not booked. Register again to pay with a new checkout.', action: 'Register again' },
  expired: { title: 'Checkout expired', body: 'This checkout expired before it was paid, so your place is not booked. Register again to get a new one.', action: 'Register again' },
  // The checkout is dead but the entry stands (confirmed by a later payment or
  // the event team, or placed in a team): never tell that entrant to rebook.
  closed_confirmed: { title: 'This checkout is closed', body: 'This checkout was not paid, but your entry stands. There is nothing to pay.', action: 'View your confirmation' },
  refunded: { title: 'Payment refunded', body: 'This payment was refunded. There is nothing to pay.', action: 'Back to the event page', gapAction: 'Back to your entry' },
  other: { title: 'This checkout is closed', body: 'There is nothing to pay here.', action: 'Back to the event page' },
}

/**
 * The end state of a payment that cannot be paid here, or null while it can.
 * A price difference (`move_gap`) that failed or expired keeps its own
 * messages (EVENT-MOVE.5/.6), and a pending one is always payable: null.
 *
 * An entry payment says "your place is not booked, register again" only when
 * the read shows its entry still waiting unpaid. An old link whose entry is
 * gone (cleared and re-made by a rebook: `registration` null) or in any other
 * state cannot know what the buyer holds now, so it says only that it is
 * closed. A PENDING entry payment whose entry is gone or lapsed
 * (`entry_lapsed`) is not payable either: paying it would take money for an
 * entry that no longer exists or no longer holds a place.
 * @returns {{ key: string, title: string, body: string, action: string|null, href: string|null }|null}
 */
export function endState(d, backPath) {
  if (!d) return null
  const isGap = d.kind === GAP_PAYMENT_KIND
  if (d.status === 'pending' && (isGap || (d.registration && !d.entry_lapsed))) return null
  const slug = d.race?.slug || null
  const eventPath = slug ? `/event/${slug}` : null
  const confirmedPath = slug && d.registration?.id ? `/event/${slug}/confirmed?registration=${d.registration.id}` : null
  const gapBack = isGap && backPath ? backPath : null
  const make = (key, href, action) => ({ key, title: END_COPY[key].title, body: END_COPY[key].body, action: href ? action : null, href })
  if (d.status === 'completed') return make('paid', gapBack || confirmedPath, gapBack ? END_COPY.paid.gapAction : END_COPY.paid.action)
  if (d.status === 'refunded') return make('refunded', gapBack || eventPath, gapBack ? END_COPY.refunded.gapAction : END_COPY.refunded.action)
  if (d.status === 'pending' || d.status === 'failed' || d.status === 'abandoned') {
    if (isGap) return null
    const entry = d.registration?.status || null
    if (entry === 'confirmed' || entry === 'placed') return make('closed_confirmed', confirmedPath, END_COPY.closed_confirmed.action)
    if (entry === 'pending_payment') {
      const key = d.status === 'failed' ? 'failed' : 'expired'
      return make(key, eventPath, END_COPY[key].action)
    }
    // No entry, or one in a state this link cannot speak for: closed, no claim.
  }
  return make('other', eventPath, END_COPY.other.action)
}

const STRIPE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || ''

// loadStripe caches per (key, options) internally; we still guard so a
// re-render doesn't spin up a second loader for the same connected account.
const stripePromises = new Map()
function getStripe(pubKey, connectedAccountId) {
  const cacheKey = `${pubKey}::${connectedAccountId || ''}`
  if (!stripePromises.has(cacheKey)) {
    // Direct charge: init Stripe.js against the platform key WITH the host's
    // connected account, so the embedded widget renders on the host's account.
    stripePromises.set(cacheKey, loadStripe(pubKey, connectedAccountId ? { stripeAccount: connectedAccountId } : undefined))
  }
  return stripePromises.get(cacheKey)
}

// EVENT-MOVE.6 — a customer's own date change is paid from a link the entry
// page built: /event-pay/<id>#back=<their entry token>. The fragment never
// reaches a server; this page reads it to send them back to their entry. It
// is accepted only in the token's exact shape (base64url "payload.sig"), so
// it can only ever name a path under /event/entry/ on this origin: no open
// redirect. Anything else is ignored.
const BACK_TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

export function backPathFromHash(hash) {
  const m = /(?:^#|&)back=([^&]*)/.exec(String(hash || ''))
  if (!m) return null
  let token
  try { token = decodeURIComponent(m[1]) } catch { return null }
  return BACK_TOKEN.test(token) ? `/event/entry/${token}` : null
}

// Where a paid (or already-paid) payment goes: back to the entry page for a
// price difference that came with one, else the event's confirmed page.
function doneUrl(d, backPath) {
  if (backPath && d?.kind === GAP_PAYMENT_KIND) return backPath
  return `/event/${d?.race?.slug}/confirmed?registration=${d?.registration?.id || ''}`
}

export default function RaceCheckoutPage({ paymentId }) {
  const router = useRouter()
  // Read once, client-side (the fragment is not sent with the request).
  const [backPath] = useState(() => (typeof window === 'undefined' ? null : backPathFromHash(window.location.hash)))
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [phaseError, setPhaseError] = useState(null)
  // "Try again" on a payment that could not be loaded reads it again.
  const [loadAttempt, setLoadAttempt] = useState(0)
  // phase: loading | ready | paying | error. We track it for the
  // setters to drive UI internally even though the current render
  // doesn't read it explicitly — keeping the state machine intact
  // makes adding a dedicated "paying…" overlay trivial later.
  const [, setPhase] = useState('loading')

  const targetRef = useRef(null)
  const instanceRef = useRef(null)

  // Load payment + race info.
  useEffect(() => {
    let cancelled = false
    fetch(`/api/public/event-payments/${paymentId}`)
      .then(async (r) => ({ status: r.status, j: await r.json() }))
      .then(({ status, j }) => {
        if (cancelled) return
        if (!j.success) {
          // A payment that does not exist has nothing to retry; any other
          // refusal (a rate limit, a server fault) may pass, so it can be.
          setLoadError(status === 404
            ? { message: LOAD_ERROR_COPY.not_found, retry: false }
            : { message: LOAD_ERROR_COPY.network, retry: true })
          setPhase('error')
          return
        }
        setData(j.data)
        if (j.data?.status === 'completed') {
          // Already paid — webhook landed. Redirect to confirmation (or, for
          // a customer's date change, back to their entry page).
          const goesBack = !!backPath && j.data.kind === GAP_PAYMENT_KIND
          if (goesBack || j.data.race?.slug) router.replace(doneUrl(j.data, backPath))
          return
        }
        // Both providers now render inline below: Revolut via its embed SDK,
        // Stripe Connect via Stripe Embedded Checkout — no off-site redirect.
      })
      .catch(() => {
        // A dropped connection, or an answer that is not JSON.
        if (!cancelled) {
          setLoadError({ message: LOAD_ERROR_COPY.network, retry: true })
          setPhase('error')
        }
      })
    return () => { cancelled = true }
  }, [paymentId, router, backPath, loadAttempt])

  // Mount the SDK once we have data + a target div.
  useEffect(() => {
    if (!data) return
    if (data.status !== 'pending') return
    // A pending payment whose entry is gone or lapsed is not payable.
    if (endState(data, backPath)) return
    // EVENT-MOVE.5 — a difference settled by hand: nothing to pay.
    if (data.settled) return
    if (!targetRef.current || instanceRef.current) return

    // ─── Stripe Connect: mount Stripe Embedded Checkout inline ───────
    if (data.provider === 'stripe_connect') {
      if (!STRIPE_PUBLISHABLE_KEY) {
        setPhase('error')
        setPhaseError(PAY_ERROR_COPY.unavailable)
        return
      }
      const clientSecret = data.checkout?.token
      const connectedAccountId = data.checkout?.connected_account_id
      if (!clientSecret) {
        setPhase('error')
        setPhaseError(PAY_ERROR_COPY.unavailable)
        return
      }

      let destroyed = false
      setPhase('paying')
      getStripe(STRIPE_PUBLISHABLE_KEY, connectedAccountId)
        .then(async (stripe) => {
          if (destroyed) return
          if (!stripe) throw new Error('Could not load payment widget')
          const checkout = await stripe.createEmbeddedCheckoutPage({
            clientSecret,
            onComplete: () => {
              if (destroyed) return
              router.push(doneUrl(data, backPath))
            },
          })
          if (destroyed) { try { checkout.destroy() } catch {} ; return }
          checkout.mount(targetRef.current)
          instanceRef.current = checkout
          setPhase('ready')
        })
        .catch(() => {
          if (destroyed) return
          setPhase('error')
          setPhaseError(PAY_ERROR_COPY.unavailable)
        })

      return () => {
        destroyed = true
        try { instanceRef.current?.destroy?.() } catch {}
        instanceRef.current = null
      }
    }

    // ─── Revolut: mount the Revolut embed SDK ────────────────────────
    if (!revolutPublicKey()) {
      setPhase('error')
      setPhaseError(PAY_ERROR_COPY.unavailable)
      return
    }
    if (!data.checkout?.token) {
      setPhase('error')
      setPhaseError(PAY_ERROR_COPY.unavailable)
      return
    }

    let destroyed = false
    setPhase('paying')

    loadRevolutSdk(revolutMode())
      .then((RC) => {
        if (destroyed) return
        const instance = RC.embeddedCheckout({
          publicToken: revolutPublicKey(),
          mode: revolutMode(),
          locale: 'auto',
          target: targetRef.current,
          // Order already exists — just hand back its token.
          createOrder: async () => ({ publicId: data.checkout.token }),
          onSuccess: () => {
            if (destroyed) return
            router.push(doneUrl(data, backPath))
          },
          // The order is still open after a declined attempt (the row stays
          // `pending`), so the widget stays mounted under a plain sentence.
          onError: () => {
            if (destroyed) return
            setPhase('error')
            setPhaseError(PAY_ERROR_COPY.declined)
          },
          onCancel: () => {
            if (destroyed) return
            setPhase('ready')
            setPhaseError(null)
          },
        })
        instanceRef.current = instance
        setPhase('ready')
      })
      .catch(() => {
        if (destroyed) return
        setPhase('error')
        setPhaseError(PAY_ERROR_COPY.unavailable)
      })

    return () => {
      destroyed = true
      try { instanceRef.current?.destroy?.() } catch {}
      instanceRef.current = null
    }
  }, [data, router, backPath])

  if (loadError) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="lp-card-glow rounded-2xl p-8 max-w-sm text-center">
          <AlertCircle size={32} className="mx-auto text-red-300 mb-3" />
          <p className="text-white/70">{loadError.message}</p>
          {loadError.retry && (
            <button
              type="button"
              onClick={() => { setLoadError(null); setLoadAttempt((n) => n + 1) }}
              className="inline-block mt-4 text-sm font-semibold underline underline-offset-4 text-white/90 hover:text-white"
            >
              {LOAD_ERROR_COPY.retry}
            </button>
          )}
        </div>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <Loader2 size={28} className="animate-spin text-white/40" />
      </div>
    )
  }

  // EVENT-MOVE.5 — a moved entry's price difference: say so, list no roster.
  const isGap = data.kind === GAP_PAYMENT_KIND

  // A difference link that can no longer be paid: say why, mount nothing.
  const closedMessage = isGap && data.settled
    ? 'This difference is already settled, nothing to pay.'
    : isGap && data.expired
      // EVENT-MOVE.6 — a customer's own date change can simply be started again.
      ? (backPath
          ? 'This payment link has expired. Go back to your entry to choose your date again.'
          : 'This payment link has expired. Ask the event team for a new one.')
      : null
  if (closedMessage) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="lp-card-glow rounded-2xl p-8 max-w-sm text-center">
          <AlertCircle size={32} className="mx-auto text-white/50 mb-3" />
          <p className="font-semibold mb-1">{data.race?.name || 'Your event'}</p>
          <p className="text-white/70">{closedMessage}</p>
          {isGap && backPath && (
            <a href={backPath} className="inline-block mt-4 text-sm font-semibold underline underline-offset-4 text-white/90 hover:text-white">
              Back to your entry
            </a>
          )}
        </div>
      </div>
    )
  }

  // Every status but `pending` ends here: what happened, and the way forward.
  const end = endState(data, backPath)
  if (end) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="lp-card-glow rounded-2xl p-8 max-w-sm text-center" role="status">
          {end.key === 'paid' || end.key === 'closed_confirmed'
            ? <CheckCircle2 size={32} className="mx-auto text-emerald-400 mb-3" />
            : <AlertCircle size={32} className="mx-auto text-white/50 mb-3" />}
          <p className="text-[11px] uppercase tracking-[0.2em] text-white/45 font-semibold mb-2">{data.race?.name || 'Your event'}</p>
          <h1 className="font-bold text-lg mb-1">{end.title}</h1>
          <p className="text-white/70">{end.body}</p>
          {end.href && (
            <a href={end.href} className="inline-block mt-4 text-sm font-semibold underline underline-offset-4 text-white/90 hover:text-white">
              {end.action}
            </a>
          )}
        </div>
      </div>
    )
  }

  const fmt = (cents, currency) => {
    const major = (cents / 100).toFixed(2)
    if (currency === 'EUR') return `€${major}`
    if (currency === 'GBP') return `£${major}`
    return `${major} ${currency}`
  }

  return (
    <div className="min-h-screen bg-black text-white py-14 px-4">
      {/* Narrow single column on mobile; roomier two-column on desktop so
          the booking summary sits alongside the payment widget (which the
          provider SDK sizes to fill its container) instead of above it. */}
      <div className="max-w-md lg:max-w-4xl mx-auto">
        <p className="text-[11px] uppercase tracking-[0.2em] text-white/45 font-semibold mb-4">
          Checkout
        </p>

        <div className="lg:grid lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-6 lg:items-start">
          {/* Booking summary — ticket stub. Sticky on desktop so it stays
              in view while a tall payment form scrolls. */}
          <div className="lp-card-glow rounded-2xl overflow-hidden lg:sticky lg:top-14">
            {/* top: event + team */}
            <div className="px-6 pt-6 pb-5">
              <h1 className="font-bold text-lg leading-snug">{data.race?.name || 'Your race'}</h1>
              {isGap && (
                <p className="text-sm text-white/60 mt-1">Price difference</p>
              )}
              {!isGap && data.registration?.team_name && (
                <p className="text-sm text-white/60 mt-1">
                  Team <strong className="text-white font-semibold">{data.registration.team_name}</strong>
                </p>
              )}
              {!isGap && data.registration?.team_size > 1 && (
                <p className="text-xs text-white/45 mt-1 tabular-nums">{data.registration.team_size} people</p>
              )}
            </div>

            {/* Perforated divider with punched notches */}
            <div className="relative h-0 border-t border-dashed border-white/15">
              <span className="absolute -left-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black" />
              <span className="absolute -right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-black" />
            </div>

            {/* bottom: itemised breakdown + total. When there's a booking
                fee we spell out entry + fee so the buyer sees what they're
                paying for here, rather than under Stripe's collapsed
                "View details". No fee (Revolut/internal) → just the total. */}
            <div className="px-6 pt-5 pb-6">
              {data.booking_fee_cents > 0 && (
                <div className="space-y-2 text-sm mb-4">
                  <div className="flex items-baseline justify-between text-white/70">
                    <span>{isGap ? 'Price difference' : 'Entry'}</span>
                    <span className="tabular-nums text-white/90">
                      {fmt(data.amount_cents - data.booking_fee_cents, data.currency)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between text-white/70">
                    <span>Booking fee</span>
                    <span className="tabular-nums text-white/90">
                      {fmt(data.booking_fee_cents, data.currency)}
                    </span>
                  </div>
                  <div className="border-t border-dashed border-white/15 pt-3" />
                </div>
              )}
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] uppercase tracking-[0.16em] text-white/55 font-semibold">
                  Total
                </span>
                <span className="text-3xl font-bold tabular-nums">
                  {fmt(data.amount_cents, data.currency)}
                </span>
              </div>
            </div>
          </div>

          {/* Payment widget */}
          <div className="lp-card-glow rounded-2xl p-4 sm:p-5 mt-4 lg:mt-0">
            {phaseError && (
              <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 text-red-300 text-sm rounded-lg flex items-start gap-2">
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                <div>
                  <p role="alert">{phaseError}</p>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="mt-1 font-semibold underline underline-offset-4 text-red-200 hover:text-white"
                  >
                    {PAY_ERROR_COPY.reload}
                  </button>
                </div>
              </div>
            )}

            {/* Embedded Checkout (Revolut or Stripe) mounts here — ref + min-height must remain.
                WHITE panel: the Revolut widget ships a light theme (dark labels/inputs) with no
                dark mode, so on the old bg-white/[0.03] its text was unreadable — the same defect
                fixed on /offers in OFFERS.8d (PR #1293). */}
            <div className="rounded-xl bg-white p-3">
              <div ref={targetRef} className={`min-h-[280px] ${REVOLUT_FIT_CLS}`} />
            </div>

            <div className="text-white/45 text-[11px] mt-4 flex items-center justify-center gap-1.5 w-full">
              <Lock size={11} /> Secure payment by {data.provider === 'stripe_connect' ? 'Stripe' : 'Revolut'}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
