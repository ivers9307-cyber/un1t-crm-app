// /events — operator index of events at the active location.
// Multi-kind from mig 122 (race + workshop + seminar + open_day +
// masterclass). Same race_events table, kind discriminator drives
// per-row visual differences (kind tag) + which actions show
// (e.g. "Race day" link is race-only). One row is EventListRow.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { Plus, Flag, Tag as TagIcon, BarChart3 } from 'lucide-react'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { ADMIN_ROLES } from '@/lib/schemas'
import { orderEventsForBrowse } from '@shared/events'
import { eventToday } from '@/lib/event-day'
import { sharedEventsOrFilterFor } from '@/lib/event-visibility'
import { showsDonationsLink } from '@/lib/charity-donations'
import { Button, EmptyState, PageHeader, Tabs } from '@/components/ui'
import EventListRow from '@/components/EventListRow'
import { logWarn } from '@/lib/log'
import { staffReportAccess } from '@/lib/event-reports-load'

export const dynamic = 'force-dynamic'

const ERROR = 'rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink'

export default async function EventsIndexPage(props) {
  const searchParams = await props.searchParams;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // Permission key 'races' kept internally — it gates UI for the
  // entire multi-kind events feature (mig 092 audit; renaming the
  // key would cascade to every per-role default + every location's
  // saved overrides, not worth the churn).
  if (!hasPermission(user, 'races')) redirect('/')

  // Tab selection via ?tab=upcoming|past. Defaults to upcoming so
  // operators land on what's actionable, not on history.
  const rawTab = searchParams?.tab
  const tab = rawTab === 'past' ? 'past' : 'upcoming'

  const db = createServerClient()
  // EVENTS-LOC.2 — scope the list to the operator's ACTIVE location so
  // each studio is independent (Hatch Street must not see Stillorgan's
  // events), PLUS any event flagged `shared` (owned by a sibling location of
  // the same organisation, W0.3; another gym never sees it). Master switches
  // active location via the
  // location switcher; non-master operators are pinned to theirs. No
  // active location → empty list rather than leaking every location.
  const activeLocationId = user.activeLocation?.id || null
  let races = []
  let listFailed = false
  let hostedFailed = false
  if (activeLocationId) {
    const orFilter = await sharedEventsOrFilterFor(db, activeLocationId)
    const { data, error } = await db
      .from('race_events')
      .select(`
        id, name, slug, race_date, start_time, capacity, capacity_mode, allowed_team_sizes,
        active, kind, shared, location_id, charity_enabled, registration_opens_at, registration_closes_at,
        locations:location_id ( id, timezone ),
        host:event_hosts!host_id ( id, name, organization_id ),
        waves:race_waves ( capacity ),
        registrations:race_registrations ( id, status, team:teams ( size ) )
      `)
      .or(orFilter)
      .order('race_date', { ascending: false })
    races = data || []
    if (error) {
      listFailed = true
      logWarn('events-list', 'events read failed', { err: error })
    }
  }

  // HOST-EDIT.1 — org admins also see their org's HOST events (which live
  // on the host's own anchor location, not this studio) so hosted events
  // can be found + edited from here. Org-scoped, additive, deduped.
  const orgId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  if (orgId && ADMIN_ROLES.includes(user.role)) {
    const { data: hosted, error: hostedErr } = await db
      .from('race_events')
      .select(`
        id, name, slug, race_date, start_time, capacity, capacity_mode, allowed_team_sizes,
        active, kind, shared, location_id, registration_opens_at, registration_closes_at,
        locations:location_id ( id, timezone ),
        host:event_hosts!host_id ( id, name, organization_id ),
        waves:race_waves ( capacity ),
        registrations:race_registrations ( id, status, team:teams ( size ) )
      `)
      .not('host_id', 'is', null)
      .order('race_date', { ascending: false })
      .limit(200)
    if (hostedErr) {
      hostedFailed = true
      logWarn('events-list', 'hosted events read failed', { err: hostedErr })
    }
    const seen = new Set(races.map((r) => r.id))
    for (const r of hosted || []) {
      if (!seen.has(r.id) && r.host?.organization_id === orgId) races.push(r)
    }
  }

  // TZ.9: upcoming by each event's own studio day (the zone rides the read).
  const { upcoming, past } = orderEventsForBrowse(races, (e) => eventToday(e))

  const visible = tab === 'past' ? past : upcoming
  // CHARITY.12 — the Donations link also shows for an event whose section is
  // off but that already took donations (spec §6). One read for the listed
  // events; a failed read is treated as none.
  const donationEventIds = new Set()
  const visibleIds = visible.map((r) => r.id)
  if (visibleIds.length > 0) {
    const { data: donated, error: donatedErr } = await db
      .from('donations')
      .select('race_event_id')
      .in('race_event_id', visibleIds)
      .range(0, 999)
    if (donatedErr) logWarn('events-list', 'donations read failed; Donations links follow the switch only', { err: donatedErr })
    else for (const d of donated || []) donationEventIds.add(d.race_event_id)
  }

  const tabs = [
    { id: 'upcoming', label: 'Upcoming', badge: listFailed ? null : upcoming.length, href: '/events' },
    { id: 'past',     label: 'Past', badge: listFailed ? null : past.length, href: '/events?tab=past' },
  ]

  // W1.L3b — the copyable public link is minted on EACH EVENT's own tenant
  // host (the list mixes the org's studios and its hosts' events, and a
  // tenant's event must never be handed round as crm.repset.ie). Resolved once
  // per distinct location (the resolver caches; it floors to the CRM host and
  // never throws past it). Origin-only, so a misconfigured env var can't
  // poison the link when it floors; '' degrades to a relative link.
  const originByLocation = new Map()
  for (const r of visible) {
    const locId = r.location_id || null
    if (originByLocation.has(locId)) continue
    let origin = ''
    try { origin = new URL(await resolveCustomerBaseUrl(db, locId)).origin } catch { origin = '' }
    originByLocation.set(locId, origin)
  }
  const publicUrlFor = (r) => {
    const baseUrl = originByLocation.get(r.location_id || null) || ''
    return baseUrl ? `${baseUrl}/event/${r.slug}` : `/event/${r.slug}`
  }

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Events"
        context="Races, workshops, seminars, open days and masterclasses at this location. Customers sign up on each event's public page."
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {/* EVENTREPORTS.1: the reports carry money, so the link shows only to
                someone the page will let in (Manager+ with events here). */}
            {staffReportAccess(user).allowed && (
              <Button as={Link} variant="secondary" className="max-md:min-h-[44px]" icon={BarChart3} href="/events/reports">Reports</Button>
            )}
            <Button as={Link} variant="secondary" className="max-md:min-h-[44px]" icon={TagIcon} href="/events/promo-codes">Promo codes</Button>
            <Button as={Link} className="max-md:min-h-[44px]" icon={Plus} href="/events/new">New event</Button>
          </div>
        )}
      >
        {/* Server-rendered via the ?tab= search param, so the page stays a
            pure server component. */}
        <Tabs tabs={tabs} activeId={tab} label="Which events to show" />
      </PageHeader>

      {hostedFailed && !listFailed && (
        <div role="alert" className={`mb-4 ${ERROR}`}>
          Could not load the events run by your hosts, so they may be missing below. Reload the page to try again.
        </div>
      )}

      {listFailed && (
        <div role="alert" className={`mb-4 ${ERROR}`}>Could not load this location&apos;s events. Reload the page to try again.</div>
      )}

      {visible.length === 0 ? (!listFailed && !hostedFailed && (
        <EmptyState
          icon={<Flag size={28} aria-hidden="true" />}
          title={tab === 'past' ? 'No past events yet' : 'No upcoming events'}
          description={tab === 'past' ? 'An event moves here the day after it runs.' : 'Create one to get started.'}
          action={tab === 'upcoming' ? <Button as={Link} variant="secondary" icon={Plus} href="/events/new">Create an event</Button> : undefined}
        />
      )) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {visible.map((r) => (
            <EventListRow
              key={r.id}
              event={r}
              publicUrl={publicUrlFor(r)}
              isPast={tab === 'past'}
              showDonations={showsDonationsLink(r, donationEventIds)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
