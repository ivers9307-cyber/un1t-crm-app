// /events — operator index of events at the active location.
// Multi-kind from mig 122 (race + workshop + seminar + open_day +
// masterclass). Same race_events table, kind discriminator drives
// per-row visual differences (kind pill) + which actions show
// (e.g. "Race day" link is race-only).

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { Plus, Flag, ExternalLink, Users, Tag, BarChart3 } from 'lucide-react'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { formatSignupSummary, sumWaveCapacity } from '@/lib/event-signups'
import { ADMIN_ROLES } from '@/lib/schemas'
import { eventKindLabel, eventKindTone, isRaceKind, orderEventsForBrowse } from '@shared/events'
import { eventToday } from '@/lib/event-day'
import { sharedEventsOrFilterFor } from '@/lib/event-visibility'
import { showsDonationsLink } from '@/lib/charity-donations'
import DuplicateEventButton from '@/components/DuplicateEventButton'
import { logWarn } from '@/lib/log'
import { previewEventUrl } from '@/lib/event-attribution'
import { staffReportAccess } from '@/lib/event-reports-load'

export const dynamic = 'force-dynamic'

// Tone (from shared/events) → web Tailwind pill classes. The label and
// tone now live in shared/events.js so web + mobile can't drift; this map
// is just the web colour binding.
const TONE_CLS = {
  emerald: 'bg-emerald-500/15 text-emerald-700',
  sky:     'bg-sky-500/15 text-sky-700',
  indigo:  'bg-indigo-500/15 text-indigo-700',
  amber:   'bg-amber-500/15 text-amber-700',
  pink:    'bg-pink-500/15 text-pink-700',
  teal:    'bg-teal-500/15 text-teal-700',
}
const kindBadge = (k) => ({ label: eventKindLabel(k), cls: TONE_CLS[eventKindTone(k)] })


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
  if (activeLocationId) {
    const orFilter = await sharedEventsOrFilterFor(db, activeLocationId)
    const { data } = await db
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
  }

  // HOST-EDIT.1 — org admins also see their org's HOST events (which live
  // on the host's own anchor location, not this studio) so hosted events
  // can be found + edited from here. Org-scoped, additive, deduped.
  const orgId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  if (orgId && ADMIN_ROLES.includes(user.role)) {
    const { data: hosted } = await db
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
    { id: 'upcoming', label: 'Upcoming', count: upcoming.length, href: '/events' },
    { id: 'past',     label: 'Past',     count: past.length,     href: '/events?tab=past' },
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
    <div className="p-8 max-w-5xl">
      <div className="flex items-start justify-between gap-4 mb-2">
        <h2 className="text-2xl font-bold">Events</h2>
        <div className="flex items-center gap-2">
          {/* EVENTREPORTS.1: the reports carry money, so the link shows only to
              someone the page will let in (Manager+ with events here). */}
          {staffReportAccess(user).allowed && (
            <Link
              href="/events/reports"
              className="inline-flex items-center gap-1.5 text-xs border border-un1t-border text-un1t-subtle px-3 py-1.5 rounded-md hover:text-un1t-text hover:bg-un1t-border/40 font-medium"
            >
              <BarChart3 size={12} /> Reports
            </Link>
          )}
          <Link
            href="/events/promo-codes"
            className="inline-flex items-center gap-1.5 text-xs border border-un1t-border text-un1t-subtle px-3 py-1.5 rounded-md hover:text-un1t-text hover:bg-un1t-border/40 font-medium"
          >
            <Tag size={12} /> Promo codes
          </Link>
          <Link
            href="/events/new"
            className="inline-flex items-center gap-1.5 text-xs bg-un1t-text text-un1t-bg px-3 py-1.5 rounded-md hover:bg-un1t-accent font-medium"
          >
            <Plus size={12} /> New event
          </Link>
        </div>
      </div>
      <p className="text-sm text-un1t-subtle mb-6">
        Standalone events at this location — races (Hyrox sims with race-day timing + TV display), workshops, seminars, open days, masterclasses. Customers register via a dedicated public signup page; per-seat name + email is captured for every event kind.
      </p>

      {/* Upcoming / Past tab strip. Server-rendered via ?tab= search
          param — full page reload on switch but data is small and the
          UX is "I want to see history" rather than "rapid back-and-
          forth". Keeps the page a pure server component. */}
      <div className="flex items-center gap-1 mb-5 border-b border-un1t-border">
        {tabs.map((t) => {
          const active = tab === t.id
          return (
            <Link
              key={t.id}
              href={t.href}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm border-b-2 transition-colors -mb-px ${
                active
                  ? 'border-un1t-text text-un1t-text font-medium'
                  : 'border-transparent text-un1t-subtle hover:text-un1t-text'
              }`}
            >
              {t.label}
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                active ? 'bg-un1t-text/15 text-un1t-text' : 'bg-un1t-border/40 text-un1t-subtle'
              }`}>{t.count}</span>
            </Link>
          )
        })}
      </div>

      {visible.length === 0 ? (
        <div className="bg-un1t-surface border border-un1t-border rounded-lg p-8 text-center">
          <Flag size={28} className="mx-auto text-un1t-subtle mb-3" />
          <p className="text-sm text-un1t-subtle mb-4">
            {tab === 'past'
              ? 'No past events yet.'
              : 'No upcoming events. Create one to get started.'}
          </p>
          {tab === 'upcoming' && (
            <Link
              href="/events/new"
              className="inline-flex items-center gap-1.5 text-xs bg-un1t-text text-un1t-bg px-3 py-1.5 rounded-md hover:bg-un1t-accent font-medium"
            >
              <Plus size={12} /> Create the first one
            </Link>
          )}
        </div>
      ) : (
        <>
          {/* Desktop / tablet: original table — hidden below md so
              phones don't horizontal-scroll a 6-column grid. */}
          <div className="hidden md:block bg-un1t-surface border border-un1t-border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-un1t-border text-un1t-subtle text-[11px] uppercase tracking-wider">
                  <th className="text-left p-3">Event</th>
                  <th className="text-left p-3">Type</th>
                  <th className="text-left p-3">Date</th>
                  <th className="text-left p-3">Signups</th>
                  <th className="text-left p-3">Sizes</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-right p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-un1t-border">
                {visible.map((r) => {
                  const publicUrl = publicUrlFor(r)
                  const isRace = isRaceKind(r.kind)
                  const badge = kindBadge(r.kind || 'race')
                  const signupSummary = formatSignupSummary(r.registrations, { isRace, capacity: sumWaveCapacity(r.waves) ?? r.capacity, mode: r.capacity_mode })
                  return (
                    <tr key={r.id} className="hover:bg-un1t-border/20">
                      <td className="p-3">
                        <div className="font-medium text-un1t-text">{r.name}</div>
                        {r.shared && <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700">Shared</span>}
                        {r.host?.name && <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/10 text-sky-700">Hosted · {r.host.name}</span>}
                        <div className="text-[11px] text-un1t-subtle font-mono mt-0.5">/{r.slug}</div>
                      </td>
                      <td className="p-3">
                        <span className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="p-3 text-un1t-subtle whitespace-nowrap">
                        {r.race_date}
                        {r.start_time && <span className="text-[11px] text-un1t-muted ml-1">@ {r.start_time.slice(0, 5)}</span>}
                      </td>
                      <td className="p-3 text-un1t-subtle">
                        <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          <Users size={11} /> {signupSummary}
                        </span>
                      </td>
                      <td className="p-3 text-un1t-subtle text-xs">
                        {(r.allowed_team_sizes || []).join(', ')}
                      </td>
                      <td className="p-3">
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${r.active ? 'bg-emerald-500/15 text-emerald-700' : 'bg-gray-500/15 text-gray-700'}`}>
                          {r.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        {/* CHARITY.13 — the row gained a Donations link; with seven
                            actions the cell was clipped by the table wrapper's
                            overflow-hidden and Edit vanished. Wrap instead of clip,
                            and keep each label on one line. */}
                        <div className="inline-flex flex-wrap justify-end items-center gap-x-3 gap-y-1 [&>*]:whitespace-nowrap">
                          <a
                            href={previewEventUrl(publicUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-un1t-subtle hover:text-un1t-text inline-flex items-center gap-1"
                          >
                            Public <ExternalLink size={10} />
                          </a>
                          <Link
                            href={`/events/${r.id}/teams`}
                            className="text-[11px] text-un1t-subtle hover:text-un1t-text"
                            title={isRace ? 'View + manage registered teams' : 'View + manage registered attendees'}
                          >
                            {isRace ? 'Teams' : 'Attendees'}
                          </Link>
                          <Link
                            href={`/events/${r.id}/checkin`}
                            className="text-[11px] text-un1t-subtle hover:text-un1t-text"
                            title="Check in attendees at the door"
                          >
                            Check in
                          </Link>
                          {showsDonationsLink(r, donationEventIds) && (
                            <Link
                              href={`/events/${r.id}/donations`}
                              className="text-[11px] text-un1t-subtle hover:text-un1t-text"
                              title="Card donations raised on the event page"
                            >
                              Donations
                            </Link>
                          )}
                          {r.charity_enabled && (
                            <Link
                              href={`/events/${r.id}/raffle`}
                              className="text-[11px] text-un1t-subtle hover:text-un1t-text"
                              title="Sell raffle tickets and run the draw"
                            >
                              Raffle
                            </Link>
                          )}
                          {/* Race-day control panel is race-only —
                              there's no equivalent for workshop /
                              seminar etc. (no live timing). E7 hides
                              the link for non-race kinds; the page
                              itself also redirects if hit directly. */}
                          {isRace && (
                            <Link
                              href={`/events/${r.id}/control`}
                              className="text-[11px] text-blue-700 hover:text-blue-800"
                            >
                              Race day
                            </Link>
                          )}
                          <a
                            href={`/api/events/${r.id}/qr-code`}
                            download
                            className="text-[11px] text-un1t-subtle hover:text-un1t-text"
                            title="Download a printable QR code that links to the public signup page"
                          >
                            QR
                          </a>
                          <Link
                            href={`/events/${r.id}/edit`}
                            className="text-[11px] text-un1t-subtle hover:text-un1t-text"
                          >
                            Edit
                          </Link>
                          {/* HOSTSERIES.1 — copy to a new date as a draft. */}
                          <DuplicateEventButton
                            eventId={r.id}
                            raceDate={r.race_date}
                            apiUrl={`/api/events/${r.id}/duplicate`}
                            editHref="/events/{id}/edit"
                          />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile: card list. Same data restacked — header row
              with name + status, sub-row with date + signup count,
              footer row with action links spaced for tap targets. */}
          <div className="md:hidden space-y-2">
            {visible.map((r) => {
              const publicUrl = publicUrlFor(r)
              const isRace = isRaceKind(r.kind)
              const badge = kindBadge(r.kind || 'race')
              const signupSummary = formatSignupSummary(r.registrations, { isRace, capacity: sumWaveCapacity(r.waves) ?? r.capacity, mode: r.capacity_mode })
              return (
                <div
                  key={r.id}
                  className="bg-un1t-surface border border-un1t-border rounded-lg p-4"
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-un1t-text">{r.name}</div>
                      {r.shared && <span className="inline-block mt-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700">Shared</span>}
                      <div className="text-[11px] text-un1t-subtle font-mono mt-0.5">/{r.slug}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full ${
                        r.active ? 'bg-emerald-500/15 text-emerald-700' : 'bg-gray-500/15 text-gray-700'
                      }`}>
                        {r.active ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-un1t-subtle mb-3">
                    <span className="whitespace-nowrap">
                      {r.race_date}
                      {r.start_time && <span className="text-un1t-muted"> · {r.start_time.slice(0, 5)}</span>}
                    </span>
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <Users size={11} /> {signupSummary}
                    </span>
                    {(r.allowed_team_sizes || []).length > 0 && (
                      <span className="text-un1t-muted">
                        {(r.allowed_team_sizes || []).join(', ')}
                      </span>
                    )}
                  </div>
                  {/* Action row — distinct tap targets. For races the
                      day-of operator path is highlighted in blue
                      (highest-frequency mobile use). For non-race
                      kinds we drop the Race-day button. */}
                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-un1t-border text-xs">
                    {isRace && (
                      <Link
                        href={`/events/${r.id}/control`}
                        className="px-3 py-1.5 rounded-md bg-blue-600 text-white font-medium"
                      >
                        Race day
                      </Link>
                    )}
                    <Link
                      href={`/events/${r.id}/teams`}
                      className="px-3 py-1.5 rounded-md border border-un1t-border text-un1t-subtle"
                    >
                      {isRace ? 'Teams' : 'Attendees'}
                    </Link>
                    <Link
                      href={`/events/${r.id}/checkin`}
                      className="px-3 py-1.5 rounded-md border border-un1t-border text-un1t-subtle"
                    >
                      Check in
                    </Link>
                    {showsDonationsLink(r, donationEventIds) && (
                      <Link
                        href={`/events/${r.id}/donations`}
                        className="px-3 py-1.5 rounded-md border border-un1t-border text-un1t-subtle"
                      >
                        Donations
                      </Link>
                    )}
                    {r.charity_enabled && (
                      <Link
                        href={`/events/${r.id}/raffle`}
                        className="px-3 py-1.5 rounded-md border border-un1t-border text-un1t-subtle"
                      >
                        Raffle
                      </Link>
                    )}
                    <Link
                      href={`/events/${r.id}/edit`}
                      className="px-3 py-1.5 rounded-md border border-un1t-border text-un1t-subtle"
                    >
                      Edit
                    </Link>
                    {/* HOSTSERIES.1 — copy to a new date as a draft. */}
                    <DuplicateEventButton
                      eventId={r.id}
                      raceDate={r.race_date}
                      apiUrl={`/api/events/${r.id}/duplicate`}
                      editHref="/events/{id}/edit"
                    />
                    <a
                      href={previewEventUrl(publicUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-auto px-3 py-1.5 rounded-md text-un1t-subtle inline-flex items-center gap-1"
                    >
                      Public <ExternalLink size={10} />
                    </a>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
