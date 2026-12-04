'use client'

// HIREFEE.1 — mounts Stripe's Payment Element for the host Billing page, on the
// platform account (no connected account). Hands the stripe + elements pair
// back through `onReady` so the caller confirms a SetupIntent or a payment.
// Stripe.js is loaded with the platform publishable key only.
//
// HIREFEE.2 — `deferred` ({ amount, currency }) mounts it before any intent
// exists (Stripe's deferred intent mode, card only), so Pay now can create
// the PaymentIntent when the host presses Pay, with or without keeping the
// card. `loadHostStripe` is the same Stripe.js instance for a payment that
// needs no form (the saved card).

import { useEffect, useRef, useState } from 'react'
import { loadStripe } from '@stripe/stripe-js'
import { HOST_HINT } from './host-ui'

let stripePromise = null
export function loadHostStripe() {
  if (!stripePromise) stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '')
  return stripePromise
}

export default function HostStripeElement({ clientSecret, deferred, onReady }) {
  const amount = deferred?.amount
  const currency = deferred?.currency ? String(deferred.currency).toLowerCase() : undefined
  const boxRef = useRef(null)
  const onReadyRef = useRef(onReady)
  const [failed, setFailed] = useState(false)

  useEffect(() => { onReadyRef.current = onReady }, [onReady])

  useEffect(() => {
    let destroyed = false
    let element = null
    loadHostStripe()
      .then((stripe) => {
        if (destroyed) return
        if (!stripe) throw new Error('stripe unavailable')
        const elements = clientSecret
          ? stripe.elements({ clientSecret })
          : stripe.elements({ mode: 'payment', amount, currency, paymentMethodTypes: ['card'] })
        element = elements.create('payment')
        element.mount(boxRef.current)
        onReadyRef.current?.({ stripe, elements })
      })
      .catch(() => { if (!destroyed) setFailed(true) })
    return () => {
      destroyed = true
      try { element?.destroy() } catch { /* already gone */ }
    }
  }, [clientSecret, amount, currency])

  if (failed) return <p className={HOST_HINT}>The card form could not load. Refresh the page and try again.</p>
  return <div ref={boxRef} />
}
