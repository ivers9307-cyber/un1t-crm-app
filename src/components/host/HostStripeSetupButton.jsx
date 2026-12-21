'use client'

// HOSTSETUP.1 — "Set up payments" / "Finish setting up payments" on the host
// portal home. POSTs /api/host/stripe/connect (the host's own session; the
// route makes the Stripe account once and mints the onboarding link) and
// sends the browser to the Stripe-hosted page it answers. Stripe sends the
// host back to the portal home, which reads where things stand from the
// stored row.
//
// Under view-as (`viewOnly`) there is no button: a staff member looking at
// the portal does not start a host's Stripe account, and the route refuses.

import { useState } from 'react'
import { HOST_BTN_PRIMARY, HOST_META } from '@/components/host/host-ui'

const FAILED = 'Stripe setup could not be started. Try again.'

export default function HostStripeSetupButton({ label = 'Set up payments', viewOnly = false }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  if (viewOnly) return <p className={HOST_META}>View only. The host does this from their own login.</p>

  async function start() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/host/stripe/connect', { method: 'POST' })
      const json = await res.json().catch(() => null)
      if (res.status === 429) throw new Error('Too many tries. Wait a few minutes and try again.')
      const url = json?.success ? json.data?.url : null
      if (!res.ok || !url) throw new Error(FAILED)
      // Stay busy: the page is leaving for Stripe.
      window.location.assign(url)
    } catch (err) {
      setError(err?.message || FAILED)
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" onClick={start} disabled={busy} className={HOST_BTN_PRIMARY}>
        {busy ? 'Opening Stripe…' : label}
      </button>
      {error && <span role="alert" className="text-xs text-host-bad">{error}</span>}
    </span>
  )
}
