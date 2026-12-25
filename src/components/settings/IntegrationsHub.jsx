'use client'

// INTEG-B1 — the Integrations hub (master-only rollout, phase B).
//
// Faithful product-code reproduction of the approved hub mockup
// (2026-07-19): page header with a location scope switcher, the
// status-model legend, a "Needs attention" strip, and a card grid in
// three tiers — Your integrations / Managed by the platform / Master
// view. Data comes pre-assembled from src/lib/integrations-hub.js
// (registry + xero_connections + whatsapp_numbers + ad_accounts);
// this component only filters by scope and renders.
//
// INTEG-C4 adds the plan & wallet strip at the top: pinned tier +
// wallet balance/expiry (with the late-month lapse warning) + MTD
// meter bars vs allowance. Read-only and pinning-gated — an unpinned
// scope (every UN1T location today) renders one quiet "No platform
// plan" line. The strip carries a "Manage plan" deep-link into the D1
// billing page (/settings/billing).
//
// The Email-delivery card reflects each org's tenant sending-domain
// state (INTEG-B3, tenant_email_domains): no row → platform email (the
// default for every org today), live → the custom domain, pending/
// verifying → setup in progress, failed/disabled → attention. It
// deep-links into the B3 wizard (/settings/email-domain). TikTok stays
// a static coming-soon card.
//
// SHELLY-UI.7 adds the Shelly plugs card (tier 1, after Meta Ads): the
// per-location connection grade plus adopted/online plug counts, read
// from shelly_connections + shelly_devices by the assembler. It is a
// pure DEEP LINK to /automations/shelly — no drawer, because the auth
// key is pasted on that page and a second connect form for it would be
// a second place to get the key wrong.
//
// INTEGONE.1 — the hub is the ONLY integrations surface. Every per-location
// card's Manage opens the drawer (IntegrationsHubDrawer), which hosts that
// provider's FULL tab (the ones that used to live only on
// /settings/locations/<id>); nothing links back out to it. Two cards joined
// for the settings that existed only there: Membership source (first in tier
// 1, since Glofox and un1t.online hang off it) and Payments. A drawer is also
// a URL, /settings/integrations-hub?manage=<cardKey>&location=<id>
// (hubManageHref): the hub opens it on load when that card is on screen for
// this viewer, ignores it otherwise, and clears it on close. The email-domain
// wizard, billing and Shelly stay deep links into the surface that owns them.

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { PageHeader, Tabs } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { PAGE } from './SettingsPage'
import IntegrationsHubDrawer from './IntegrationsHubDrawer'
import XeroCallbackNotice from './XeroCallbackNotice'
import BillingStrip from './integrations-hub/BillingStrip'
import NeedsAttention from './integrations-hub/NeedsAttention'
import YourCards from './integrations-hub/YourCards'
import PlatformCards from './integrations-hub/PlatformCards'
import MasterCards from './integrations-hub/MasterCards'
import { RetryContext, StatusChip, isUnread } from './integrations-hub/parts'
import { canOpenFromUrl, pickManagedOrg } from './integrations-hub/open-from-url'
import { HUB_PATH, hubViewHref } from '@/lib/integrations-hub-links'

export { canOpenFromUrl, pickManagedOrg }

// canManageBilling — C18 ORGROLE.1: "Manage plan" opens /settings/billing,
// which is for organisation admins only; the page passes isActiveOrgAdmin.
//
// INTEGONE.3 — `view` ('overview' | 'health' | 'zoom'): any other view renders
// this header and the view switcher around `viewPanel` (a server-rendered node
// the page supplies) INSTEAD of the cards. `showZoom` shows the Zoom tab (the
// page mirrors the panel's own organisation gate). `managedOrgs` are the
// organisations the viewer administers, each { id, name, locations }: the
// WhatsApp card offers an "Organisation numbers" button for each.
export default function IntegrationsHub({
  data: initialData,
  isMaster = false,
  canManageBilling = false,
  view = 'overview',
  viewPanel = null,
  showZoom = false,
  managedOrgs = [],
}) {
  const [scope, setScope] = useState('all')
  // The hub payload is held in state so a save inside the Manage drawer can
  // re-grade in place: after connect/disconnect the drawer's onChanged fires
  // one scoped GET /api/integrations/hub (the same org-scoped route that seeded
  // this page) and swaps the payload — updating every card chip + the attention
  // strip without a full navigation. Last-good is kept on a failed refetch.
  const [data, setData] = useState(initialData)
  // The per-card Manage drawer. Keyed by (cardKey, locationId) — Ads/IG are
  // per-location, so the drawer always targets one location's connection —
  // except `whatsapp-numbers`, which is organisation-level: { cardKey, orgId }.
  const [managing, setManaging] = useState(null)

  // INTEGONE.1 — a hosted tab that saves with router.refresh() re-renders this
  // force-dynamic page, which hands a NEW `data` prop down. Take it (the card
  // chips re-grade) and bump refreshKey so an open drawer re-reads its context.
  const [refreshKey, setRefreshKey] = useState(0)
  const seenInitial = useRef(initialData)
  useEffect(() => {
    if (seenInitial.current === initialData) return
    seenInitial.current = initialData
    setData(initialData)
    setRefreshKey((k) => k + 1)
  }, [initialData])

  // INTEGONE.1 — ?manage=<cardKey>&location=<id> opens that drawer (on load,
  // and on an in-page link such as an attention row's Open). A card this
  // viewer cannot open there is ignored. Each param pair is acted on once, so
  // a payload refresh never re-opens a drawer the viewer closed.
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const manageParam = searchParams?.get('manage') || null
  const locationParam = searchParams?.get('location') || null
  const orgParam = searchParams?.get('org') || null
  const handledParams = useRef(null)
  useEffect(() => {
    // INTEGONE.3 — the organisation numbers drawer takes `org`, not `location`.
    if (manageParam === 'whatsapp-numbers') {
      const org = pickManagedOrg(managedOrgs, orgParam)
      const numbersKey = `whatsapp-numbers|${org ? org.id : `none:${orgParam || ''}`}`
      if (numbersKey === handledParams.current) return
      handledParams.current = numbersKey
      if (org) setManaging({ cardKey: 'whatsapp-numbers', orgId: org.id })
      return
    }
    const key = manageParam && locationParam ? `${manageParam}|${locationParam}` : null
    if (key === handledParams.current) return
    handledParams.current = key
    if (!key) return
    if (canOpenFromUrl(data, isMaster, manageParam, locationParam)) {
      setManaging({ cardKey: manageParam, locationId: locationParam })
    }
  }, [manageParam, locationParam, orgParam, data, isMaster, managedOrgs])

  // Closing clears the drawer's params (manage, location, org; any others, such as the Xero callback
  // codes, are left alone). Held in refs so onClose keeps one identity while
  // the drawer is open: the drawer's focus trap re-arms when it changes.
  const navRef = useRef({ searchParams, router, pathname })
  useEffect(() => { navRef.current = { searchParams, router, pathname } }, [searchParams, router, pathname])
  const closeDrawer = useCallback(() => {
    setManaging(null)
    const { searchParams: sp, router: r, pathname: path } = navRef.current
    if (!sp || !(sp.get('manage') || sp.get('location') || sp.get('org'))) return
    const next = new URLSearchParams(sp.toString())
    next.delete('manage')
    next.delete('location')
    next.delete('org')
    const qs = next.toString()
    r?.replace(qs ? `${path}?${qs}` : (path || '/settings/integrations-hub'), { scroll: false })
  }, [])

  // HUBREAD.1 — the shared "Try again" state (see RetryButton).
  const [retryState, setRetryState] = useState({ pending: false, failedId: null })

  // true when a fresh payload landed; false keeps the last-good payload.
  const loadHub = useCallback(async () => {
    try {
      const res = await fetch('/api/integrations/hub', { credentials: 'same-origin' })
      const j = await res.json().catch(() => ({}))
      if (j.success && j.data) { setData(j.data); return true }
    } catch {
      /* keep last-good payload */
    }
    return false
  }, [])

  // After a drawer save — the drawer's own UI already showed the result.
  const refetchHub = useCallback(async () => { await loadHub() }, [loadHub])

  // "Try again": if the asking button is still rendered afterwards (the
  // fetch failed, or the fresh payload is still unreadable there), it
  // shows "Still couldn't load"; a card that loaded drops its button.
  const retryHub = useCallback(async (id) => {
    setRetryState({ pending: true, failedId: null })
    await loadHub()
    setRetryState({ pending: false, failedId: id })
  }, [loadHub])

  const locations = data.locations || []
  const nameById = Object.fromEntries(locations.map((l) => [l.id, l.name]))
  const inScope = (locationId) => scope === 'all' || locationId === scope

  const glofox = (data.glofox || []).filter((r) => inScope(r.locationId))
  // UN1TSYNC.5 — shown only where there is something to show: a connection, or
  // (UN1THUB.1) a studio the assembler marks offerConnect (no row yet, membership
  // source 'none' or 'un1t_online'), since the hub is the only way in before a
  // first connect. Every other unconnected studio sees no card, and an unreadable
  // registry is the registry attention row's job, not a card of "Try again".
  const un1tOnline = (data.un1t_online || []).filter((r) => inScope(r.locationId) && r.status !== 'unknown'
    && (r.status !== 'not_connected' || r.offerConnect === true))
  const membershipSource = (data.membershipSource || []).filter((r) => inScope(r.locationId))
  const payments = (data.payments || []).filter((r) => inScope(r.locationId))
  const whatsapp = (data.whatsapp || []).filter((r) => inScope(r.locationId))
  const instagram = (data.instagram || []).filter((r) => inScope(r.locationId))
  const xero = (data.xero || []).filter((r) => inScope(r.locationId))
  const ads = (data.ads || []).filter((r) => inScope(r.locationId))
  const shelly = (data.shelly || []).filter((r) => inScope(r.locationId))
  const agent = (data.agent || []).filter((r) => inScope(r.locationId))
  // Email delivery is per-ORG; keep an org row when any of its (scoped)
  // locations is in the selected location scope.
  const email = (data.email || []).filter((e) => scope === 'all' || (e.locationIds || []).includes(scope))
  const unifi = (data.unifi || []).filter((r) => inScope(r.locationId))
  const climate = (data.climate || []).filter((r) => inScope(r.locationId))
  const bca = (data.bca || []).filter((r) => inScope(r.locationId))
  // HUBREAD.1 — an unreadable row is card-level (pinned to the first
  // location for the tenants console's per-org count): show it under
  // every scope, or a narrower scope would read "All connections healthy".
  const attention = (data.attention || []).filter((r) => r.unreadable || inScope(r.locationId))
  const billing = (data.billing || []).filter((r) => inScope(r.locationId))

  const scopeTag = scope === 'all'
    ? (arr) => (arr.length > 1 ? `${arr.length} locations` : (arr[0] ? nameById[arr[0].locationId] : null))
    : () => nameById[scope]
  // A single-connection card tags the location it names. An unreadable
  // card has an unknown row per location — naming the first would put
  // one site's name under "All locations" (HUBREAD.1), so it counts.
  const connTag = (arr, fallback) => (arr.length && !isUnread(arr) ? nameById[arr[0].locationId] : fallback)

  // ── Header + view switcher (INTEGONE.3) ── shared by every view.
  // Links, so a view is a shareable URL.
  const viewTabs = [
    { id: 'overview', label: 'Overview', href: HUB_PATH },
    { id: 'health', label: 'Health', href: hubViewHref('health') },
    ...(showZoom ? [{ id: 'zoom', label: 'Zoom directory', href: hubViewHref('zoom') }] : []),
  ]
  const header = (
    <PageHeader
      title="Integrations"
      context="Connect the tools your gym runs on. Connections belong to a location, so each site can run its own accounts."
    >
      <Tabs tabs={viewTabs} activeId={view} label="Integrations views" />
    </PageHeader>
  )

  if (view !== 'overview') {
    return (
      <div className={`${PAGE} max-w-6xl`}>
        {header}
        {viewPanel}
      </div>
    )
  }

  // The organisation-numbers buttons the WhatsApp card header carries: the
  // organisations the viewer administers, narrowed to the scoped location.
  const numberOrgs = (managedOrgs || []).filter((o) => scope === 'all' || (o.locations || []).some((l) => l.id === scope))

  return (
    <RetryContext.Provider value={{ retry: retryHub, ...retryState }}>
    <div className={`${PAGE} max-w-6xl`}>
      {/* ── Header ── */}
      {header}
      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Location scope">
        <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')} className={chipClasses(scope === 'all')}>
          All locations
        </button>
        {locations.map((l) => (
          <button key={l.id} type="button" aria-pressed={scope === l.id} onClick={() => setScope(l.id)} className={chipClasses(scope === l.id)}>
            {l.name}
          </button>
        ))}
      </div>

      {/* CHANNELREAD.1 — the Xero card's Connect returns here from OAuth
          (return_to), with the outcome as a code in the URL. */}
      <XeroCallbackNotice className="mb-4" />

      <BillingStrip billing={billing} scope={scope} nameById={nameById} canManageBilling={canManageBilling} />
      <NeedsAttention attention={attention} scope={scope} />
      <YourCards
        rows={{ membershipSource, glofox, un1tOnline, whatsapp, instagram, xero, payments, ads, shelly }}
        data={data}
        scope={scope}
        locations={locations}
        nameById={nameById}
        scopeTag={scopeTag}
        connTag={connTag}
        numberOrgs={numberOrgs}
        managedOrgs={managedOrgs}
        onManage={setManaging}
      />
      <PlatformCards agent={agent} email={email} nameById={nameById} />
      {isMaster && (
        <MasterCards rows={{ unifi, climate, bca }} nameById={nameById} scopeTag={scopeTag} connTag={connTag} onManage={setManaging} />
      )}

      {/* ── What each status means ── */}
      <div className="mt-10 flex flex-wrap items-center gap-2 border-t border-un1t-border pt-4 text-sm text-un1t-subtle" role="group" aria-label="Status legend">
        <span>Statuses you may see:</span>
        <StatusChip status="connected" />
        <StatusChip status="action_needed" />
        <StatusChip status="error" />
        <StatusChip status="not_connected" />
        <StatusChip status="unknown" />
        <StatusChip status="coming_soon" />
        <StatusChip status="platform" />
      </div>

      <p className="mt-4 max-w-prose text-sm text-un1t-subtle">
        Every location&apos;s integrations are managed right here: Manage opens that location&apos;s
        full settings for the integration, from credentials to Xero&apos;s accounts sync, the studio&apos;s
        WhatsApp numbers, the climate device table and the BCA document slots. Secrets stay
        write-only (leave a field blank to keep it). Email delivery, billing and Shelly plugs
        open the page that owns them. The plan &amp; wallet strip itself is read-only.
        Integration health and the Zoom phone directory are the tabs above.
      </p>

      {/* Per-card Manage drawer (INTEGONE.1): hosts the location's full tab
          for the card, reading its own context from
          GET /api/integrations/hub/locations/[id] (roles judged there). Keyed
          so a different card or location mounts a fresh drawer. */}
      {managing && (
        <IntegrationsHubDrawer
          key={`${managing.cardKey}|${managing.locationId || managing.orgId}`}
          cardKey={managing.cardKey}
          locationId={managing.locationId}
          locationName={nameById[managing.locationId] || null}
          organization={managing.orgId ? (managedOrgs || []).find((o) => o.id === managing.orgId) || null : null}
          refreshKey={refreshKey}
          onClose={closeDrawer}
          onChanged={refetchHub}
        />
      )}
    </div>
    </RetryContext.Provider>
  )
}
