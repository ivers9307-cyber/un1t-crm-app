'use client'

// EVENTS-HOST.2 — event host detail: editable profile (name / email /
// booking fee), the Stripe Connect "Connect with Stripe" flow, live
// status badges, and the ?stripe=return → sync-on-load behaviour.
//
// Data comes from the /api/hosts/[id] routes (session cookies ride
// along; standard { success, data?, error? } envelope). Stripe's hosted
// onboarding returns the browser to /settings/hosts/<id>?stripe=return —
// when we see that flag on mount we POST .../stripe/sync to re-pull the
// live account status, then strip the flag from the URL so a refresh
// doesn't re-sync.

import { useState, useEffect, useCallback } from 'react'
import { Loading, PageHeader } from '@/components/ui'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { readProblem } from '@/components/money/answers'
import HostVenueHireCard from './HostVenueHireCard'
import HostStripeFeeBackfill from './HostStripeFeeBackfill'
import PaymentsCard from './host/PaymentsCard'
import RevenueCard, { useHostRevenue } from './host/RevenueCard'
import DetailsCard from './host/DetailsCard'
import EmailSendingCard from './host/EmailSendingCard'
import SenderDefaultsCard from './host/SenderDefaultsCard'
import PortalCard, { useHostMembers } from './host/PortalCard'
import DeleteHostCard from './host/DeleteHostCard'
import { read, send, problem } from './host/requests'

// W1.S2 — `brand` is the organisation's resolved brand name (the server page
// resolves it from the active location); it labels the org's own staff logins.
// HIREFEE.1 — `canRefund`: the caller is an owner or a master (who may refund
// a venue hire fee); the Refund action shows only then.
export default function HostDetail({ hostId, canBackfill = false, brand = '', canRefund = false }) {
  const [host, setHost] = useState(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false) // ?stripe=return sync-on-load
  const [loadError, setLoadError] = useState(null)

  const [syncing, setSyncing] = useState(false)
  const [actionError, setActionError] = useState(null)

  // The row a load, a save or a Stripe check brought: it refills the details form.
  const [loaded, setLoaded] = useState(null)
  const applyHost = useCallback((h) => {
    setHost(h)
    setLoaded(h)
  }, [])

  const loadHost = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      applyHost(await read(`/api/hosts/${hostId}`))
    } catch (e) {
      setLoadError(readProblem(e, 'the host'))
    } finally {
      setLoading(false)
    }
  }, [hostId, applyHost])

  // HIREFEE.1 — re-read the host row after the Venue hire card changed it
  // (card removed), without the full-page loading state and without
  // resetting any half-typed edits in the details form.
  const refreshHostQuietly = useCallback(async () => {
    try {
      setHost(await read(`/api/hosts/${hostId}`))
    } catch { /* non-fatal: the next load shows it */ }
  }, [hostId])

  // POST .../stripe/sync — re-pulls live status from Stripe. `initial`
  // is the on-return path (shows the "Checking your Stripe status…"
  // full state); otherwise it's the manual "Refresh status" button.
  const syncHost = useCallback(async ({ initial = false } = {}) => {
    setActionError(null)
    if (initial) { setChecking(true); setLoading(true) } else { setSyncing(true) }
    try {
      applyHost(await send(`/api/hosts/${hostId}/stripe/sync`))
    } catch (e) {
      const words = problem(e, 'Try again: checking Stripe changes nothing there.')
      if (initial) setLoadError(words)
      else setActionError(words)
    } finally {
      setChecking(false)
      setSyncing(false)
      setLoading(false)
    }
  }, [hostId, applyHost])

  // On mount: if Stripe bounced the operator back with ?stripe=return,
  // sync first; otherwise just load. Strip the flag so a refresh is a
  // plain load, not another sync.
  useEffect(() => {
    let returned = false
    try {
      const params = new URLSearchParams(window.location.search)
      returned = params.get('stripe') === 'return'
    } catch { /* no window search — treat as normal load */ }
    if (returned) {
      try { window.history.replaceState(null, '', window.location.pathname) } catch { /* ignore */ }
      syncHost({ initial: true })
    } else {
      loadHost()
    }
    // loadHost / syncHost are stable (useCallback keyed on hostId), so this
    // runs once per host — the intended mount behaviour.
  }, [loadHost, syncHost])

  const money = useHostRevenue(hostId)
  const members = useHostMembers(hostId)

  if (loading) {
    return <Loading label={checking ? 'Checking your Stripe status…' : 'Loading host…'} />
  }

  if (loadError || !host) {
    return <LoadProblem what="This host could not be loaded." detail={loadError || 'Host not found.'} onRetry={loadHost} />
  }

  return (
    <div className="space-y-4">
      <PageHeader title={host.name} />

      <PaymentsCard hostId={hostId} host={host} syncHost={syncHost} syncing={syncing} actionError={actionError} setActionError={setActionError} />
      <RevenueCard {...money} />
      <DetailsCard hostId={hostId} loaded={loaded} applyHost={applyHost} />

      {/* Venue hire (HIREFEE.1) — the card on file and the host's venue hire
          fees, with Waive, Retry now and Refund. */}
      <HostVenueHireCard hostId={hostId} host={host} canRefund={canRefund} onHostChanged={refreshHostQuietly} />

      {/* FEEBACKFILL.1 — an organisation-admin job, like the Postmark back-fill
          below; only a host paid through Stripe has fees to fill in. */}
      {canBackfill && host.stripe_connected_account_id && (
        <HostStripeFeeBackfill hostId={hostId} />
      )}

      {/* Email sending (HOST-EMAIL.2) — the host's dedicated Postmark sending
          domain: provision, DNS records, verification, kill switch. Keyed on
          the domain id so a fresh provision remounts with the new state. */}
      <EmailSendingCard key={host.postmark_domain_id || 'unprovisioned'} hostId={hostId} host={host} canBackfill={canBackfill} />

      {/* Sender defaults (HOST-EMAIL.5) — from-address, sender name, reply-to. */}
      <SenderDefaultsCard
        key={`sender-${host.sender_email || ''}-${host.reply_to_email || ''}-${host.postmark_stream_id || ''}`}
        hostId={hostId}
        host={host}
        applyHost={applyHost}
      />

      <PortalCard hostId={hostId} host={host} brand={brand} {...members} />
      <DeleteHostCard hostId={hostId} name={host.name || ''} />
    </div>
  )
}
