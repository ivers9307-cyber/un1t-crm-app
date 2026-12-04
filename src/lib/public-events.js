// Pure view-model helpers for the public events listing (/[location]/events).
// No IO — the page does the Supabase read and hands rows in. Sold-out logic
// mirrors src/app/api/public/events/[slug]/route.js (capacity stays server-side;
// only a boolean leaves).
import { eventKindLabel } from '@shared/events'
import { formatInZone, DEFAULT_TZ } from '@shared/zoned-time'
import { loadForMode } from './event-signups'
import { bookingWindow } from './event-booking-window'
import { resolvePricingTiers, tierIsOpen } from './pricing-tiers'

const EUR = (cents) => {
  const n = (Number(cents) || 0) / 100
  return Number.isInteger(n) ? `€${n}` : `€${n.toFixed(2)}`
}

/** ISO YYYY-MM-DD → "Sun 12 Jul". Anchored at noon UTC so the weekday/day are
 *  stable in any timezone (the Dublin-wall-clock caveat is about times, not dates).
 *  Uses en-GB locale to produce the comma-free "Sun 12 Jul" format. */
export function formatEventDate(iso) {
  if (!iso) return ''
  const d = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)
}

// registration_opens_at is an INSTANT: its day is the studio's (TZ.9; the
// page passes the studio's zone, DEFAULT_TZ when it has none).
function formatOpensDate(iso, zone = DEFAULT_TZ) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return formatInZone(d, zone, { day: 'numeric', month: 'short' }, 'en-GB')
}

/** "Free" | "€25" | "From €15" (cheaper of member/non-member when member
 * pricing on; TIERS.1: or a cheaper tier that is open now). */
export function eventPriceLabel(e, { now = Date.now() } = {}) {
  if (e?.non_member_fee_cents == null) return 'Free'
  if (e?.member_pricing_enabled && e?.member_fee_cents != null) {
    return `From ${EUR(Math.min(e.member_fee_cents, e.non_member_fee_cents))}`
  }
  const cheapest = resolvePricingTiers(e)
    .filter((t) => t.min_people == null && tierIsOpen(t, now) && t.price_cents < e.non_member_fee_cents)
    .reduce((min, t) => (min == null || t.price_cents < min ? t.price_cents : min), null)
  if (cheapest != null) return `From ${EUR(cheapest)}`
  return EUR(e.non_member_fee_cents)
}

/** Mirrors the public route: full = ≥1 capped wave, no uncapped wave, every
 *  capped wave full. people mode counts team sizes; teams mode counts regs.
 *  Only CONFIRMED registrations consume capacity (the paid, live subset; a
 *  placed solo is not one). FINDTEAM.8 (I4): the load is `loadForMode`, so in
 *  teams mode a solo still looking for a team is a person, not a team, and
 *  never sells a wave out; the callers' embeds must select `looking_for_team`. */
export function isEventSoldOut(waves, registrations, capacityMode) {
  const capped = (waves || []).filter((w) => w.capacity != null)
  if (capped.length === 0) return false
  if ((waves || []).some((w) => w.capacity == null)) return false // an uncapped wave absorbs
  const mode = capacityMode === 'people' ? 'people' : 'teams'
  const regs = registrations || []
  return capped.every((w) => loadForMode(regs.filter((r) => r.wave_id === w.id), mode) >= w.capacity)
}

/** Earliest wave start ("HH:MM:SS" from Postgres TIME, or "HH:MM") → "11:00".
 *  Falls back to the event's own start_time; '' when neither is set. */
export function formatEventTime(e) {
  const times = (e?.waves || []).map((w) => w?.start_time).filter(Boolean).map(String).sort()
  const t = times[0] || (e?.start_time ? String(e.start_time) : '')
  const m = /^(\d{2}):(\d{2})/.exec(t)
  return m ? `${m[1]}:${m[2]}` : ''
}

/** Row → card view-model. `now` injectable for tests. `zone` (TZ.9) is the
 *  studio's (the listing studio, or a host's anchor) and dates the "Opens" badge.
 *  HOST-EVENTS-PAGE.1 added `timeLabel` + `venue` (additive; the studio
 *  listing ignores them). HOST-EVENTS-PAGE.2 added `closed` + the "Registration
 *  closed" badge (after "Opens", before "Sold out": a closed event can't be
 *  bought whether or not it is full); the studio listing still filters closed
 *  events out before calling this, so it never sees one. */
export function toBrowseCard(e, { soldOut = false, now = Date.now(), zone = DEFAULT_TZ } = {}) {
  // BOOKWINDOW.1 — no closing time set means booking shuts when the event starts.
  const state = bookingWindow(e, { now, zone }).state
  const closed = state === 'closed'
  let badge = null
  if (state === 'not_yet_open') badge = `Opens ${formatOpensDate(e.registration_opens_at, zone)}`
  else if (closed) badge = 'Registration closed'
  else if (soldOut) badge = 'Sold out'
  return {
    slug: e.slug,
    title: e.name,
    kindLabel: eventKindLabel(e.kind),
    dateLabel: formatEventDate(e.race_date),
    timeLabel: formatEventTime(e),
    venue: typeof e?.venue_name === 'string' && e.venue_name.trim() ? e.venue_name.trim() : null,
    priceLabel: eventPriceLabel(e),
    badge,
    closed,
  }
}
