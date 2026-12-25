// SAAS4-O4 — /admin/health: the master "is every tenant OK" morning
// view (SaaS machinery plan §4). One row per active location, grouped
// by organisation: per-tenant cron heartbeats (mig 412), integrations
// registry connection state (INTEG-A2, maintained by the
// connection-health cron), month-to-date AI cost, and the live
// campaign backlog. Composes existing signals — builds none.
//
// Auth: SEC fix (ADMIN.2h review) — this page had NO page-level gate.
// The old comment here claimed it "inherits the master-only gate from
// /admin/layout.js", which was already false at STUDIO-GROUP.1 (that
// layout let any Studio Management perm holder through) and became a
// live cross-tenant data leak once ADMIN.2h Task 3 widened the layout
// further to owner + fleet_restart/fleet_admin — nearly any staff role
// could reach this page and see every tenant's integration errors, AI
// spend and heartbeats. Page-level master gate now enforced directly,
// matching the sibling idiom (/admin/plans, /admin/matrix, etc.):
// profileRole is read (not the per-location `role`) because master is
// platform-wide, not location-scoped.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { getTenantHealth } from '@/lib/tenant-health'
import { Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import SettingsPage from '@/components/settings/SettingsPage'
import { BackLink, ROWS, Section } from '@/components/admin/parts'
import BackgroundJobsCard from '@/components/admin/BackgroundJobsCard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function fmtStale(seconds) {
  if (seconds == null) return '—'
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 172800) return `${Math.round(seconds / 3600)}h`
  return `${Math.round(seconds / 86400)}d`
}

function HeartbeatTag({ hb }) {
  if (hb.muted) return <Tag>{`${hb.name} · muted`}</Tag>
  return hb.is_stale
    ? <Tag tone="rose">{`${hb.name} · stopped for ${fmtStale(hb.stale_seconds)}`}</Tag>
    : <Tag tone="mint">{`${hb.name} · ${fmtStale(hb.stale_seconds)} ago`}</Tag>
}

function ConnectionTag({ c }) {
  return !c.status || c.status === 'connected'
    ? <Tag tone="mint">{`${c.platform} · connected`}</Tag>
    : <Tag tone="rose" title={c.last_error || undefined}>{`${c.platform} · ${c.status}`}</Tag>
}

// HUBREAD.1 — how the page names a read it could not do.
const SIGNAL_LABELS = {
  locations: 'the tenant list',
  heartbeats: 'cron heartbeats',
  connections: 'integration connections',
  rollups: 'AI spend',
  campaigns: 'the campaign queue',
}

// One template literal per text node: renderToStaticMarkup separates adjacent
// JSX text and expressions with <!-- -->, and the page test reads the markup.
function UnknownTag({ what }) {
  return <Tag tone="apricot">{`${what} · could not load`}</Tag>
}

export default async function TenantHealthPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (user.profileRole !== 'master') redirect('/')

  const db = createServerClient()
  const { orgs, unreadable } = await getTenantHealth(db)

  return (
    <SettingsPage
      wide
      title="Tenant health"
      context="Background jobs, connections, Mia's estimated spend this month and emails still waiting to go, for every studio."
    >
      <div className="-mt-3 mb-4"><BackLink href="/admin/matrix">Platform admin</BackLink></div>

      {unreadable.length > 0 && (
        <NoteStrip tone="apricot" className="mb-6">
          {`Could not load ${unreadable.map((s) => SIGNAL_LABELS[s] || s).join(', ')} just now, so nothing that depends on ${unreadable.length === 1 ? 'it' : 'them'} is marked healthy. Reload the page to try again.`}
        </NoteStrip>
      )}

      <div className="space-y-10">
        {/* STALEWATCH.1 — the global background jobs, with acknowledge. */}
        <BackgroundJobsCard />

        {orgs.map((org) => (
          <Section
            key={org.organizationId}
            title={org.name}
            action={org.needsAttention
              ? <Tag tone="rose">needs attention</Tag>
              : org.unverified
                ? <Tag tone="apricot">could not check everything</Tag>
                : <Tag tone="mint">healthy</Tag>}
          >
            <ul className={ROWS}>
              {org.locations.map((loc) => (
                <li key={loc.id} className="py-4 text-sm">
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-un1t-text">{loc.name}</h3>
                      {loc.needsAttention && <Tag tone="rose">needs attention</Tag>}
                    </div>
                    <p className="tabular-nums text-un1t-subtle">
                      {loc.aiCostCentsMtd == null ? 'Mia spend unavailable' : `Mia $${(loc.aiCostCentsMtd / 100).toFixed(2)} this month`}
                      {loc.campaignBacklog == null
                        ? ', campaign queue unavailable'
                        : loc.campaignBacklog > 0 ? `, ${loc.campaignBacklog} campaign${loc.campaignBacklog > 1 ? 's' : ''} in the queue` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {loc.unknownSignals?.includes('heartbeats') && <UnknownTag what="heartbeats" />}
                    {loc.unknownSignals?.includes('connections') && <UnknownTag what="connections" />}
                    {loc.heartbeats.length === 0 && loc.connections.length === 0 &&
                      !loc.unknownSignals?.includes('heartbeats') && !loc.unknownSignals?.includes('connections') && (
                      <span className="text-un1t-subtle">No per-tenant signals yet.</span>
                    )}
                    {loc.heartbeats.map((hb) => <HeartbeatTag key={hb.name} hb={hb} />)}
                    {loc.connections.map((c, i) => <ConnectionTag key={`${c.platform}-${i}`} c={c} />)}
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        ))}

        {orgs.length === 0 && !unreadable.includes('locations') && <p className="text-sm text-un1t-subtle">No active locations.</p>}
      </div>
    </SettingsPage>
  )
}
