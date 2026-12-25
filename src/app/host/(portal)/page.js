// Host Overview (HOSTPORTAL.1): a short page — what needs the host's attention,
// the next event on sale with its live numbers, and the next few events. The
// full lists live on Events, Earnings and Your page. Server-rendered + scoped
// to host_id. Everything below the events read is display only: a failed read
// says "unavailable" for that block, never a 0 that looks like an answer.
//
// HOSTSETUP.1: a host who is not set up yet gets a "Get set up" list above
// everything else (payments, a first event, a first event on sale), worked out
// by hostSetupChecklist from the stored rows. It replaces the old Stripe
// warning, which had nothing to press. Coming back from Stripe proves nothing:
// for a host whose account cannot charge yet the page asks Stripe how it
// stands (refreshHostStripeStatus) and shows what was stored.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentHost } from '@/lib/host-auth'
import { loadHostLedger, summarizeHostLedger } from '@/lib/host-revenue'
import { createServerClient } from '@/lib/supabase'
import { loadEventStats } from '@/lib/event-stats'
import { loadSessionFill } from '@/lib/host-session-fill'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'
import { formatInZone, zonedWallClockToInstant, addDaysISO } from '@/lib/location-time'
import { loadHostRollup, loadRecentRatingCounts } from '@/lib/host-rollup'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { logWarn } from '@/lib/log'
import {
  HOST_STATUS_CHIP,
  loadHostToday,
  groupHostEvents,
  eventLandingHref,
  formatHostMoney,
  isStripeHost,
  moneyBasis,
  eventMoneyCents,
  hostEventDetail,
} from '@/lib/host-portal'
import { HOST_EVENT_STATUS_LABEL, eventIsPublic } from '@/lib/host-events'
import { loadHostBilling } from '@/lib/host-billing'
import { eventCarriesHireFee } from '@/lib/host-hire-fee'
import { refreshHostStripeStatus } from '@/lib/host-stripe-setup'
import { hostSetupChecklist, nextEventToPublish } from '@/lib/host-setup-checklist'
import { loadHostPublishBlockers } from '@/lib/event-publish-checks'
import HostEventRow from '@/components/host/HostEventRow'
import HostSetupChecklist from '@/components/host/HostSetupChecklist'
import { HOST_CHIP, HOST_CHIP_TONE, HOST_EYEBROW, HOST_H1, HOST_HINT, HOST_LINK, HOST_LIST, HOST_META, HOST_NOTICE, HOST_NOTICE_TONE } from '@/components/host/host-ui'

export const dynamic = 'force-dynamic'

const H2 = `${HOST_EYEBROW} mb-3`
const COMING_UP_MAX = 3
const SETTLED_FEE_STATUSES = new Set(['charged', 'waived', 'refunded', 'skipped'])
const RATING_LINES_MAX = 3

function tile({ label, value, sub }) {
  return (
    <div key={label} className="rounded-xl border border-host-border bg-host-panel px-4 py-3">
      <p className={HOST_META}>{label}</p>
      <p className="text-lg font-semibold mt-1 tabular-nums">{value}</p>
      {sub ? <p className={`${HOST_META} mt-0.5`}>{sub}</p> : null}
    </div>
  )
}

export default async function HostOverviewPage() {
  const session = await getCurrentHost()
  if (!session) redirect('/host/login')
  const viewOnly = !!session.impersonatedBy

  const db = createServerClient()
  // Only a host with an account that cannot charge yet is asked about at
  // Stripe (with a deadline, and never under view-as); everyone else gets the
  // session's row back untouched.
  const host = await refreshHostStripeStatus(db, session.host, { viewOnly })
  const { data: events, error } = await db
    .from('race_events')
    .select('id, name, slug, race_date, kind, active, status, rejected_reason, venue_name, venue_location_id, held_offsite, venue_hire_fee_cents, capacity_mode, entry_policy, race_waves ( id, start_time, capacity, label, display_order )')
    .eq('host_id', host.id)
    .order('race_date', { ascending: false })
    .limit(200)
  if (error) logWarn('host-overview', 'events read failed', { err: error })
  const list = events || []

  const { zone, today } = await loadHostToday(db, host)
  const todayLabel = formatInZone(
    zonedWallClockToInstant(today, '12:00', zone),
    zone,
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  )

  const header = (
    <>
      <h1 className={HOST_H1}>Welcome, {host.name}.</h1>
      <p className="text-host-hint mt-1 text-sm">{todayLabel}</p>
    </>
  )
  if (error) {
    // Events unknown: the list can still say where payments stand.
    return (
      <div>
        {header}
        <HostSetupChecklist checklist={hostSetupChecklist({ host, events: null })} viewOnly={viewOnly} />
        <p className={`mt-6 ${HOST_HINT}`}>Your events are unavailable right now.</p>
      </div>
    )
  }

  const { needsAction, upcoming } = groupHostEvents(list, today)
  const rejected = list.filter((e) => e.status === 'rejected')

  // HOSTSETUP.1: the extra reads below happen only while the list is open.
  const setupOpen = hostSetupChecklist({ host, events: list }).show

  let brandName = PLATFORM_NAME
  if (setupOpen || rejected.some((e) => e.rejected_reason)) {
    try {
      brandName = (await resolveHostOrgBrand(db, host)).name || PLATFORM_NAME
    } catch (e) {
      logWarn('host-overview', 'brand unreadable', { err: e })
    }
  }

  let checklist = null
  if (setupOpen) {
    // What stops the next event going on sale, as the Publish button judges
    // it. A failed read is an empty map: the item then says nothing about why.
    const candidate = nextEventToPublish(list)
    let blockers = null
    if (candidate && candidate.status !== 'pending_review') {
      const map = await loadHostPublishBlockers(db, host, [candidate.id])
      blockers = map.has(candidate.id) ? map.get(candidate.id) : null
    }
    // The sending address is staff's to set up; the host is only told.
    let sender = null
    const { data: senderRow, error: senderErr } = await db
      .from('event_hosts')
      .select('sender_domain_verified, sender_email')
      .eq('id', host.id)
      .maybeSingle()
    if (senderErr) logWarn('host-overview', 'sender status unreadable', { err: senderErr })
    else if (senderRow) sender = { verified: senderRow.sender_domain_verified === true, email: senderRow.sender_email || null }
    checklist = hostSetupChecklist({ host, events: list, blockers, sender, brandName })
  }

  // HIREFEE.1: the venue hire fee notices. A failed read shows neither (they are
  // reminders; the Billing page itself says "unavailable").
  let billing = null
  try {
    billing = await loadHostBilling(db, host.id)
  } catch (e) {
    logWarn('host-overview', 'billing unavailable', { err: e })
  }
  const outstandingFees = (billing?.fees || []).filter((f) => f.status === 'outstanding')
  // An event whose fee is already settled (or never to be charged) needs no card.
  const settledFeeEventIds = new Set((billing?.fees || []).filter((f) => SETTLED_FEE_STATUSES.has(f.status)).map((f) => f.event_id))
  const feeEventsNeedingCard = billing && !billing.card
    ? upcoming.filter((e) => eventIsPublic(e)
        && !settledFeeEventIds.has(e.id)
        && eventCarriesHireFee({ ...e, host_id: host.id }, { venue_hire_fee_cents: billing.fee_cents }))
    : []

  // HOSTEARN.1 — the payments and disputes are read ONCE; the all-time figures
  // and the last 30 days are both cut from that one ledger.
  let ledger = null
  let revenue = null
  try {
    ledger = await loadHostLedger(db, host.id)
    revenue = summarizeHostLedger(ledger, ledger.events)
  } catch (e) {
    logWarn('host-overview', 'revenue unavailable', { err: e })
  }
  // Last 30 days: the same ledger, from 30 days before today at local midnight.
  const sinceDay = addDaysISO(today, -30)
  const sinceMs = zonedWallClockToInstant(sinceDay, '00:00', zone)
  const sinceIso = Number.isFinite(sinceMs) ? new Date(sinceMs).toISOString() : null
  let windowRevenue = null
  let rollup = { bookings: null, views: null, signups: null, contacts: null }
  if (sinceIso) {
    if (ledger) {
      try {
        windowRevenue = summarizeHostLedger(ledger, ledger.events, { startMs: sinceMs })
      } catch (e) {
        logWarn('host-overview', 'windowed revenue unavailable', { err: e })
      }
    }
    rollup = await loadHostRollup(db, { hostId: host.id, eventIds: list.map((e) => e.id), sinceIso, sinceDay })
  }
  // New ratings this week: a notice, not a figure, so a failed read is no line.
  const ratingSinceDay = addDaysISO(today, -7)
  const ratingSinceMs = zonedWallClockToInstant(ratingSinceDay, '00:00', zone)
  let ratingLines = []
  if (Number.isFinite(ratingSinceMs)) {
    const counts = await loadRecentRatingCounts(db, {
      eventIds: list.map((e) => e.id),
      sinceIso: new Date(ratingSinceMs).toISOString(),
    })
    if (counts === null) {
      logWarn('host-overview', 'recent ratings unavailable')
    } else {
      ratingLines = list
        .filter((e) => (counts.get(e.id) || 0) > 0)
        .sort((a, b) => (b.race_date || '').localeCompare(a.race_date || ''))
        .slice(0, RATING_LINES_MAX)
        .map((e) => ({ id: e.id, name: e.name, n: counts.get(e.id) }))
    }
  }
  const unavailable = (n) => (n === null || n === undefined ? 'unavailable' : n)
  const revenueByEvent = new Map((revenue?.perEvent || []).map((r) => [r.event_id, r]))
  const cur = revenue?.currency || 'EUR'
  // HOSTEARN.1 — every money tile is the net from host-revenue.js; its sub
  // line says what that net leaves out (moneyBasis).
  const stripeHost = isStripeHost(host)

  // Next up: the soonest upcoming event that is actually on sale (published
  // AND active; one the host took off sale is not "next").
  const next = upcoming.find((e) => eventIsPublic(e)) || null
  let fill = null
  let stats = null
  if (next) {
    const [f, s] = await Promise.all([
      loadSessionFill(db, next).catch((e) => { logWarn('host-overview', 'session fill failed', { err: e }); return { ok: false } }),
      loadEventStats(db, next.id).catch((e) => { logWarn('host-overview', 'event stats failed', { err: e }); return { ok: false } }),
    ])
    fill = f
    stats = s
  }

  function nextUpCard(e) {
    const chip = HOST_STATUS_CHIP[e.status] || `${HOST_CHIP} ${HOST_CHIP_TONE.neutral}`
    const times = (fill?.ok ? fill.sessions : [...(e.race_waves || [])].sort((a, b) => String(a.start_time).localeCompare(String(b.start_time))).map((w) => ({ time: String(w.start_time || '').slice(0, 5) })))
      .map((s) => s.time).filter(Boolean)
    const rev = revenueByEvent.get(e.id)
    const fullSessions = fill?.ok ? fill.sessions.filter((s) => s.full) : []

    const booked = !fill?.ok
      ? 'unavailable'
      : fill.capacity === null ? `${fill.booked}` : `${fill.booked} / ${fill.capacity}`
    const bookedSub = fill?.ok && fullSessions.length > 0
      ? `${fullSessions.map((s) => (s.label ? `${s.label} (${s.time})` : s.time)).join(', ')} ${fullSessions.length === 1 ? 'is' : 'are'} full`
      : null
    const statsOk = stats?.ok
    const st = statsOk ? stats.stats : null

    return (
      <div className="rounded-xl border border-host-border bg-host-panel p-4">
        <p className="flex items-center gap-2 font-medium">
          <span className="truncate">{e.name}</span>
          <span className={`shrink-0 ${chip}`}>
            {HOST_EVENT_STATUS_LABEL[e.status] || e.status}
          </span>
        </p>
        <p className={`${HOST_META} mt-1 break-words`}>
          {[e.race_date || '—', times.length > 0 ? times.join(', ') : null, e.venue_name || null].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <Link href={`/host/events/${e.id}/attendees`} className="rounded-lg border border-host-edge px-3 py-1.5 text-host-text hover:bg-host-hover">Attendees</Link>
          <a href={`/event/${e.slug}`} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-host-edge px-3 py-1.5 text-host-hint hover:bg-host-hover">Event page</a>
        </div>
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {tile({ label: 'Booked', value: booked, sub: bookedSub })}
          {tile({ label: 'Waitlist', value: statsOk ? st.waitlist.waiting : 'unavailable' })}
          {tile({ label: 'Page views', value: statsOk ? st.views : 'unavailable', sub: statsOk && st.conversion_pct !== null && st.conversion_pct !== undefined ? `${st.conversion_pct}% of visitors booked` : null })}
          {tile({ label: stripeHost ? 'Net so far' : 'Ticket sales so far', value: rev ? formatHostMoney(eventMoneyCents(host, rev), cur) : revenue === null ? 'unavailable' : '—', sub: rev ? [`${rev.paidCount} sold`, moneyBasis(host, rev)].filter(Boolean).join(' · ') : null })}
        </div>
      </div>
    )
  }

  const comingUp = [...needsAction, ...upcoming]
    .sort((a, b) => (a.race_date || '').localeCompare(b.race_date || ''))
    .slice(0, COMING_UP_MAX)

  const hasAttention = rejected.length > 0 || ratingLines.length > 0 || outstandingFees.length > 0 || feeEventsNeedingCard.length > 0

  return (
    <div>
      {header}

      <HostSetupChecklist checklist={checklist} viewOnly={viewOnly} />

      {hasAttention && (
        <section className="mt-8">
          <h2 className={H2}>Needs your attention</h2>
          <div className="space-y-2">
            {rejected.map((e) => (
              <div key={e.id} className={`${HOST_NOTICE} ${HOST_NOTICE_TONE.warn} break-words`}>
                <strong>{e.name}</strong> needs changes.
                {e.rejected_reason ? ` ${brandName} asked: "${e.rejected_reason}"` : ''}{' '}
                <Link href={eventLandingHref(e)} className="underline underline-offset-2 whitespace-nowrap">Open →</Link>
              </div>
            ))}
            {outstandingFees.map((f) => (
              <div key={f.id} className={`${HOST_NOTICE} ${HOST_NOTICE_TONE.warn} break-words`}>
                The venue hire fee of {formatHostMoney(f.amount_cents, billing.currency)} for <strong>{f.event_name || 'your event'}</strong> could not be taken.{' '}
                <Link href="/host/billing" className="underline underline-offset-2 whitespace-nowrap">Pay now →</Link>
              </div>
            ))}
            {feeEventsNeedingCard.length > 0 && (
              <div className={`${HOST_NOTICE} ${HOST_NOTICE_TONE.warn} break-words`}>
                {feeEventsNeedingCard.length === 1
                  ? <><strong>{feeEventsNeedingCard[0].name}</strong> has a venue hire fee and you have no card on file.</>
                  : <>{feeEventsNeedingCard.length} of your upcoming events have a venue hire fee and you have no card on file.</>}{' '}
                <Link href="/host/billing" className="underline underline-offset-2 whitespace-nowrap">Add a card →</Link>
              </div>
            )}
            {ratingLines.map((r) => (
              <div key={r.id} className={`${HOST_NOTICE} ${HOST_NOTICE_TONE.neutral} break-words`}>
                {r.n} new rating{r.n === 1 ? '' : 's'} on <strong>{r.name}</strong> this week.{' '}
                <Link href={`/host/events/${r.id}/insights`} className="underline underline-offset-2 whitespace-nowrap">Read them →</Link>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className={H2}>Next up</h2>
        {next ? nextUpCard(next) : (
          <p className={HOST_HINT}>
            <Link href="/host/events/new" className={HOST_LINK}>Nothing on sale yet — create an event.</Link>
          </p>
        )}
      </section>

      <section className="mt-8">
        <h2 className={H2}>Last 30 days</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {tile({ label: 'Bookings', value: unavailable(rollup.bookings) })}
          {tile({
            label: stripeHost ? 'Net earned' : 'Ticket sales',
            value: windowRevenue
              ? formatHostMoney(eventMoneyCents(host, windowRevenue.totals), windowRevenue.currency || cur)
              : 'unavailable',
            sub: windowRevenue ? moneyBasis(host, windowRevenue.totals) : null,
          })}
          {tile({ label: 'Event page views', value: unavailable(rollup.views), sub: 'across all events' })}
          {tile({ label: 'List signups', value: unavailable(rollup.signups), sub: rollup.contacts === null ? null : `${rollup.contacts} contacts` })}
        </div>
      </section>

      {comingUp.length > 0 && (
        <section className="mt-8">
          <h2 className={H2}>Coming up</h2>
          <ul className={`${HOST_LIST} overflow-hidden`}>
            {comingUp.map((e) => (
              <HostEventRow key={e.id} event={e} detail={hostEventDetail(host, e, revenueByEvent.get(e.id), cur)} />
            ))}
          </ul>
          <p className="mt-3 text-xs">
            <Link href="/host/events" className="text-host-hint hover:text-host-text">All events →</Link>
          </p>
        </section>
      )}
    </div>
  )
}
