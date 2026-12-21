// Host portal helpers (HOSTPORTAL.1): the reads and rules the /host pages share.
// Server-side only (takes a service-role client). Scoping rule: a host's event is
// read through loadHostEvent, which answers null for another host's event id.

import { getLocationZone, DEFAULT_TZ } from '@/lib/location-time'
import { todayIsoIn } from '@shared/events'
import { logWarn } from '@/lib/log'
import { HOST_CHIP, HOST_CHIP_TONE } from '@/components/host/host-ui'

// Status chips, built on the themed class kit (HOSTTHEME.1): draft neutral,
// in review warn, published ok, needs changes bad. host-ui.js has no imports, so
// this stays a plain object of class strings for server pages.
export const HOST_STATUS_CHIP = {
  draft: `${HOST_CHIP} ${HOST_CHIP_TONE.neutral}`,
  pending_review: `${HOST_CHIP} ${HOST_CHIP_TONE.warn}`,
  published: `${HOST_CHIP} ${HOST_CHIP_TONE.ok}`,
  rejected: `${HOST_CHIP} ${HOST_CHIP_TONE.bad}`,
}

export function formatHostMoney(cents, currency) {
  const n = (Number(cents) || 0) / 100
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency: currency || 'EUR' }).format(n)
  } catch {
    return `€${n.toFixed(2)}`
  }
}

// HOSTEARN.1 — the one money figure a host row or tile shows is the NET from
// host-revenue.js (ticket sales less refunds, disputes held and the processing
// fees that are recorded). These three say honestly what that net is.

/** A Stripe-Connect host is paid on their own Stripe account; everyone else is collected for by the studio. */
export const isStripeHost = (host) => host?.payment_provider === 'stripe_connect'

/** The net for a totals or per-event row from host-revenue.js. */
export function eventMoneyCents(_host, figures) {
  return figures?.net_cents
}

/**
 * What the net leaves out, or null when it leaves nothing out. A Stripe host's
 * net is "before processing fees" until every fee in it is recorded (a missing
 * basis is not assumed known). A non-Stripe host's processing fees are never
 * recorded here, so their figure is only ever "after refunds".
 */
export function moneyBasis(host, figures) {
  if (!isStripeHost(host)) return 'after refunds'
  if (figures?.net_basis === 'after_fees') return null
  return figures?.net_basis === 'partial_fees' ? 'before some processing fees' : 'before processing fees'
}

/**
 * The title of a net tile, on every host surface. Three states for a Stripe
 * host: "Net" (every fee recorded), "Net before processing fees" (none) and
 * "Net before some processing fees" (some: the recorded ones are already off
 * the figure, so it is never called plain "before processing fees").
 */
export function netTitle(host, figures) {
  const basis = moneyBasis(host, figures)
  if (!isStripeHost(host)) return 'After refunds'
  return basis ? `Net ${basis}` : 'Net'
}

/** The words after the figure in a list row: "net", "net before processing fees", "after refunds". */
export function moneyLabel(host, figures) {
  const basis = moneyBasis(host, figures)
  if (!isStripeHost(host)) return basis
  return basis ? `net ${basis}` : 'net'
}

/**
 * The detail line under an event's name in a host list row: date, kind,
 * inactive flag, then sold + money when the event has a revenue row, then the
 * public rating when one is given. Pure; revenueRow and rating may be null.
 */
export function hostEventDetail(host, event, revenueRow, currency, { rating = null } = {}) {
  let d = `${event.race_date || '—'} · ${event.kind}${event.active ? '' : ' · inactive'}`
  if (revenueRow) d += ` · ${revenueRow.paidCount} sold · ${formatHostMoney(eventMoneyCents(host, revenueRow), currency)} ${moneyLabel(host, revenueRow)}`
  if (rating) d += ` · ★ ${rating.average} (${rating.count})`
  return d
}

/**
 * "Today" on the host's anchor studio clock. Any failure (unreadable host row
 * or zone) logs and falls back to the platform default zone.
 */
export async function loadHostToday(db, host) {
  let zone = DEFAULT_TZ
  try {
    const { data: anchor, error } = await db
      .from('event_hosts')
      .select('anchor_location_id')
      .eq('id', host.id)
      .maybeSingle()
    if (error) throw error
    zone = await getLocationZone(db, anchor?.anchor_location_id || null)
  } catch (e) {
    logWarn('host-portal', 'anchor zone unreadable; using the default zone', { err: e })
    zone = DEFAULT_TZ
  }
  return { zone, today: todayIsoIn(zone) }
}

/** One race_events row, only if it belongs to hostId; null for missing, errored or another host's. */
export async function loadHostEvent(db, hostId, eventId, columns) {
  const { data, error } = await db.from('race_events').select(columns).eq('id', eventId).maybeSingle()
  if (error) {
    logWarn('host-portal', 'event read failed', { err: error, eventId })
    return null
  }
  if (!data || data.host_id !== hostId) return null
  return data
}

const NEEDS_ACTION = new Set(['draft', 'rejected'])

/** Split a host's events into needsAction / upcoming (soonest first) / past (newest first). */
export function groupHostEvents(events, today) {
  const needsAction = []
  const upcoming = []
  const past = []
  for (const e of events || []) {
    if (e.race_date && e.race_date < today) past.push(e)
    else if (NEEDS_ACTION.has(e.status)) needsAction.push(e)
    else upcoming.push(e)
  }
  const date = (e) => e.race_date || ''
  upcoming.sort((a, b) => date(a).localeCompare(date(b)))
  past.sort((a, b) => date(b).localeCompare(date(a)))
  return { needsAction, upcoming, past }
}

/** Where an event's row link goes: drafts and rejected events open the Set up tab. */
export function eventLandingHref(event) {
  return NEEDS_ACTION.has(event.status) ? `/host/events/${event.id}/setup` : `/host/events/${event.id}`
}

const PAGE = 1000

/**
 * Public ratings only, averaged to one decimal per event.
 * Map(eventId -> { average, count }); null when a read failed; empty map for no ids.
 */
export async function loadPublicRatingAverages(db, eventIds) {
  const ids = [...new Set((eventIds || []).filter(Boolean))]
  const out = new Map()
  if (ids.length === 0) return out
  const sums = new Map()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('event_ratings')
      .select('race_event_id, rating')
      .in('race_event_id', ids)
      .eq('is_public', true)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) {
      logWarn('host-portal', 'rating averages read failed', { err: error })
      return null
    }
    const rows = Array.isArray(data) ? data : []
    for (const r of rows) {
      const n = Number(r.rating)
      if (!Number.isFinite(n)) continue
      const s = sums.get(r.race_event_id) || { sum: 0, count: 0 }
      s.sum += n
      s.count += 1
      sums.set(r.race_event_id, s)
    }
    if (rows.length < PAGE) break
  }
  for (const [id, s] of sums) out.set(id, { average: Number((s.sum / s.count).toFixed(1)), count: s.count })
  return out
}

/**
 * The three counts the Attendees tab and the Overview Bookings tile share:
 * bookings (every registration returned), confirmed, and people (a member-less
 * entry still counts as one).
 */
export function attendeeCounts(regs) {
  const list = Array.isArray(regs) ? regs : []
  const people = list.reduce((n, r) => {
    const members = Array.isArray(r?.teams?.team_members) ? r.teams.team_members : []
    return n + Math.max(1, members.length)
  }, 0)
  return { bookings: list.length, confirmed: list.filter((r) => r?.status === 'confirmed').length, people }
}
