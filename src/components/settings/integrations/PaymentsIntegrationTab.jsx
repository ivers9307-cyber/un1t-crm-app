'use client'

// PaymentsIntegrationTab — per-location payment rail for the class funnel
// (PAID-INTRO-P3C.4). Writes locations.settings.payments =
// { provider, stripe_connected_account_id }.
//
// Revolut = the platform is the merchant on the intro-offer charge (works out of
// the box, no extra setup). Stripe = a direct charge on THIS location's
// own Stripe Connect account — onboarding must finish (charges_enabled)
// before the location can be switched over. Follows the same
// read-merge-write-into-locations.settings pattern as GlofoxIntegrationTab.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { Box, ErrorNote, Group, HINT, noAnswer, SavedNote, SaveRow, TOUCH } from './parts'
import { PLATFORM_NAME } from '@/lib/brand-name'

export default function PaymentsIntegrationTab({ location, canEdit }) {
  const router = useRouter()
  const initial = location.settings?.payments || {}
  const hasStripeAccount = !!initial.stripe_connected_account_id

  const [provider, setProvider] = useState(initial.provider || 'revolut')
  const [status, setStatus] = useState(null)
  const [statusLoading, setStatusLoading] = useState(false)
  // REVIEWNITS.1 (D5): the status read failed, so whether onboarding finished
  // is unknown. Never read that as "not finished".
  const [statusFailed, setStatusFailed] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  useEffect(() => {
    if (!hasStripeAccount) return
    let cancelled = false
    async function load() {
      setStatusLoading(true)
      try {
        const r = await fetch(`/api/locations/${location.id}/stripe-connect/status`, { cache: 'no-store' })
        const j = await r.json().catch(() => ({}))
        if (cancelled) return
        if (r.ok && j.success) { setStatus(j.data); setStatusFailed(false) } else setStatusFailed(true)
      } catch {
        if (!cancelled) setStatusFailed(true)
      } finally {
        if (!cancelled) setStatusLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [location.id, hasStripeAccount])

  async function save() {
    // The rail routes real money, so the write goes through a LOCATION-SCOPED
    // server route (not a raw client settings write, which the broad locations
    // RLS would let an operator aim at any location). The route also re-checks
    // charges_enabled server-side before committing Stripe.
    setSaving(true); setError(null); setSavedAt(null)
    try {
      const r = await fetch(`/api/locations/${location.id}/stripe-connect/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      }).catch(noAnswer())
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.success) { setError(j.error || 'Could not save.'); return }
      setSavedAt(new Date())
      router.refresh()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  async function connectStripe() {
    setConnecting(true); setError(null)
    try {
      const r = await fetch(`/api/locations/${location.id}/stripe-connect/connect`, { method: 'POST' })
        .catch(noAnswer('No answer came back, so Stripe was not opened. Check your connection and try again.'))
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.success) throw new Error(j.error || 'Could not start Stripe onboarding')
      window.open(j.data.url, '_blank', 'noopener')
    } catch (e) {
      setError(e.message)
    } finally {
      setConnecting(false)
    }
  }

  async function refreshStatus() {
    setStatusLoading(true)
    try {
      const r = await fetch(`/api/locations/${location.id}/stripe-connect/status`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (r.ok && j?.success) { setStatus(j.data); setStatusFailed(false) } else setStatusFailed(true)
    } catch {
      setStatusFailed(true)
    } finally {
      setStatusLoading(false)
    }
  }

  if (!canEdit) return <p className={HINT}>Only owners and masters can edit payment settings.</p>

  const ready = !!status?.charges_enabled
  const unread = hasStripeAccount && statusFailed && !status

  return (
    <div className="space-y-5">
      <p className={`max-w-prose ${HINT}`}>
        Who takes the class-funnel intro payment for this location. Revolut charges to the {PLATFORM_NAME} merchant
        account and needs no extra setup. Stripe charges straight to this location&apos;s own connected account, and its
        setup must be finished (charges enabled) before it can be saved here.
      </p>
      <Box as="select" id="payments-provider" label="Payment rail" className="max-w-sm" value={provider} onChange={(e) => setProvider(e.target.value)}>
        <option value="revolut">Revolut ({PLATFORM_NAME})</option>
        <option value="stripe_connect">Stripe (this location)</option>
      </Box>

      {provider === 'stripe_connect' && (
        <Group
          title="Stripe Connect"
          tag={(
            <Tag tone={ready ? 'mint' : hasStripeAccount ? 'apricot' : 'neutral'}>
              {ready ? 'Ready' : unread ? 'Could not check' : hasStripeAccount ? 'Not finished' : 'Not connected'}
            </Tag>
          )}
          hint={ready
            ? 'Ready — charges enabled.'
            : unread
              ? "Couldn't check the Stripe status just now. Refresh to try again."
              : hasStripeAccount
                ? 'Onboarding not finished — charges not yet enabled.'
                : 'Not connected yet.'}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" icon={ExternalLink} loading={connecting} onClick={connectStripe} className={TOUCH}>
              {connecting ? 'Opening…' : hasStripeAccount ? 'Finish setup' : 'Connect Stripe'}
            </Button>
            {hasStripeAccount && (
              <Button variant="ghost" icon={RefreshCw} loading={statusLoading} onClick={refreshStatus} className={TOUCH}>
                {statusLoading ? 'Checking…' : 'Refresh status'}
              </Button>
            )}
          </div>
        </Group>
      )}

      <ErrorNote>{error}</ErrorNote>
      <SaveRow onSave={save} saving={saving} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>} />
    </div>
  )
}
