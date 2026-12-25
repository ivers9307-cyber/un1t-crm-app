'use client'

// REPSET-ACCOUNT.1 — Account Home (org portfolio) client surface.
//
// Renders the org header, org-level KPI tiles, and a grid of studio
// cards. Each card drills into that studio's existing CRM: "Open
// studio →" sets the active-location cookie (the exact mechanism the
// LocationSwitcher uses) and navigates to /dashboard — it does NOT
// rebuild the studio view.
//
// Presentational + one navigation side-effect; all data is computed
// server-side by src/lib/account-home.js.

import { useRouter } from 'next/navigation'
import { Button, PageHeader, Stat, Tag } from '@/components/ui'
import { HEADING, ON_CARD } from './parts'
import { PAGE } from '@/components/settings/SettingsPage'
import { setActiveLocation } from '@/lib/active-location'

// The colours src/lib/account-home.js names, in the shared tones.
const ATTENTION_TONES = { purple: 'plum', amber: 'apricot', teal: 'mint' }

// W1.M2 — the studio's membership-source STATE (src/lib/membership/source.js):
// none | configured | unconfigured | unknown. Informational: a studio with no
// source (a lead-only gym) is not an error, so no alarming tone; a failed
// read says "Could not load" rather than pretending "no source".
const MEMBERSHIP_CHIP = {
  configured: { tone: 'mint', label: (s) => s.source === 'glofox' ? 'Glofox' : s.source },
  unconfigured: { tone: 'apricot', label: (s) => `${s.source === 'glofox' ? 'Glofox' : s.source}: incomplete` },
  unknown: { tone: 'apricot', label: () => 'Could not load' },
  none: { tone: 'neutral', label: () => 'No membership source' },
}
const count = (n) => (n == null ? null : n.toLocaleString('en-IE'))

function IntegrationChip({ membershipSource }) {
  const state = membershipSource?.state || 'none'
  const chip = MEMBERSHIP_CHIP[state] || MEMBERSHIP_CHIP.none
  return <Tag tone={chip.tone}>{chip.label(membershipSource || {})}</Tag>
}

export default function AccountHome({ data, activeLocationId }) {
  const router = useRouter()
  const { organization, kpis, studios } = data || {}

  function openStudio(locationId) {
    // Drill into a studio the SAME way the location switcher does: set
    // the active-location cookie (the one shared path — see
    // src/lib/active-location.js), then land on /dashboard.
    setActiveLocation(locationId)
    // router.refresh() is load-bearing, NOT belt-and-braces: a bare
    // router.push('/dashboard') can be served from the client Router
    // Cache (a prefetched RSC payload rendered under the OLD cookie), so
    // getCurrentUser() never re-reads the cookie we just set and the
    // switcher/context stays on the previous studio. refresh() clears
    // that cache and forces a fresh server render under the new cookie —
    // the exact reason the switcher itself calls router.refresh().
    router.push('/dashboard')
    router.refresh()
  }

  const studioList = Array.isArray(studios) ? studios : []

  return (
    <div className={`${PAGE} max-w-5xl`}>
      <PageHeader
        title={organization?.name || 'Your account'}
        context={`${kpis?.studioCount === 1 ? '1 studio' : `${kpis?.studioCount || 0} studios`}, portfolio overview`}
      />

      <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
        <Stat label="Members" value={count(kpis?.members)} />
        <Stat label="Bookings" value={count(kpis?.bookings7d)} hint="Last 7 days" />
        <Stat label="At risk" value={count(kpis?.atRiskHigh)} hint="High-risk members" danger={kpis?.atRiskHigh > 0} />
      </div>

      <h2 className={`mb-3 mt-10 ${HEADING}`}>Studios</h2>

      {studioList.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No active studios in this account yet.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {studioList.map((s) => (
            <div key={s.id} className="flex flex-col rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
              <h3 className="break-words text-base font-semibold text-un1t-text">{s.name}</h3>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {s.id === activeLocationId && <Tag>Active studio</Tag>}
                <Tag tone={ATTENTION_TONES[s.attention?.tone] || 'mint'}>{s.attention?.label || 'All clear'}</Tag>
                <IntegrationChip membershipSource={s.membershipSource} />
              </div>
              <dl className="mb-4 mt-4 grid grid-cols-3 gap-3">
                {[['Members', s.members], ['Bookings, 7 days', s.bookings7d], ['At risk', s.atRiskHigh]].map(([label, n]) => (
                  <div key={label} className="flex flex-col-reverse justify-end">
                    <dt className="text-sm text-un1t-subtle">{label}</dt>
                    <dd className="text-xl font-bold tabular-nums text-un1t-text">
                      {n == null ? <><span aria-hidden="true">–</span><span className="sr-only">Not known</span></> : count(n)}
                    </dd>
                  </div>
                ))}
              </dl>
              <Button type="button" variant="secondary" className={`mt-auto ${ON_CARD}`} onClick={() => openStudio(s.id)}>Open studio</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
