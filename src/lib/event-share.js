// EVENTSHARE.1 — what a public event page says about itself to a link
// preview and a search engine: the page metadata (title, description, the
// canonical address, Open Graph, the Twitter card) and the schema.org Event
// block.
//
// Three rules hold all of it together:
//   - The address is the event's own. Every URL here is built on the tenant's
//     customer base URL (resolveCustomerBaseUrl), never on the host the
//     request came in on, so one event has one address whichever door a
//     visitor used.
//   - Nothing leaves that GET /api/public/events/<slug> does not already
//     give: no capacity, no count, no anchor label (pickAudienceVenueName).
//   - Times are the studio's. race_date and a session's start_time are the
//     studio's wall clock; the structured data states them with that zone's
//     offset, worked out by shared/zoned-time.
//
// `loadSharedEvent` is the one read; everything else is pure.

import { zonedWallClockToInstant, instantToZonedParts } from '@shared/zoned-time'
import { zoneOfLocation } from './location-time'
import { eventIsPublic } from './host-events'
import { eventDurationMinutes } from './event-calendar-links'
import { isHostAnchorLocation, pickAudienceVenueName } from './event-comms-location'
import { bookingFeeCentsPerTicket } from './event-hosts'
import { bookingWindow } from './event-booking-window'
import { effectiveNonMemberFee } from './pricing-tiers'
import { resolveEntryAmountSettings } from './charity-entry-amount'
import { isEventSoldOut } from './public-events'

/** The generated share image's size (the 1.91:1 card every network crops to). */
export const SHARE_IMAGE_SIZE = Object.freeze({ width: 1200, height: 630 })

// Public-safe columns plus the two flags that decide whether the event is
// public at all. The waves and registrations embeds feed the sold-out boolean
// only (isEventSoldOut), exactly as on /h/<slug>: no count is ever rendered.
export const SHARED_EVENT_COLS = `
  id, name, slug, description, kind, race_date, start_time, duration_minutes,
  location_id, venue_name, venue_address, hero_image_url, accent_hex,
  active, status, updated_at, capacity_mode, allowed_team_sizes,
  registration_opens_at, registration_closes_at,
  member_pricing_enabled, member_fee_cents, non_member_fee_cents, members_only,
  payment_currency, pricing_tiers, charity_enabled, charity,
  waves:race_waves ( id, start_time, capacity, display_order ),
  registrations:race_registrations ( status, wave_id, looking_for_team, team:teams ( size ) ),
  locations:location_id ( id, name, address, timezone, is_host_anchor, organization_id ),
  host:event_hosts!host_id ( name, payment_provider, platform_fee_cents, accent_hex )
`

// What the generated share card draws, and no more: no registrations (the
// card never states availability), no price, no description.
export const SHARE_CARD_COLS = `
  id, name, slug, race_date, start_time, location_id, venue_name, accent_hex, active, status,
  waves:race_waves ( start_time ),
  locations:location_id ( id, name, timezone, is_host_anchor ),
  host:event_hosts!host_id ( accent_hex )
`

/**
 * What a slug is today.
 *   public  → `event`: published and active
 *   hidden  → the event exists but is not public (a draft, taken off sale)
 *   alias   → `target`: a renamed event's old slug (mig 706)
 *   missing → no event and no alias holds it
 *   error   → a read failed: the caller must not call that "missing"
 * Never throws. `cols` narrows the read for a caller that needs less than the page.
 * @returns {Promise<{ state: 'public'|'hidden'|'alias'|'missing'|'error', event?: object, target?: string }>}
 */
export async function loadSharedEvent(db, slug, { cols = SHARED_EVENT_COLS } = {}) {
  try {
    // .maybeSingle(): race_events.slug is globally unique (mig 451).
    const live = await db.from('race_events').select(cols).eq('slug', slug).maybeSingle()
    if (live.error) return { state: 'error' }
    if (live.data) return eventIsPublic(live.data) ? { state: 'public', event: live.data } : { state: 'hidden' }
    // .maybeSingle(): old_slug is the primary key.
    const alias = await db
      .from('race_event_slug_aliases')
      .select('race_events:race_event_id ( slug )')
      .eq('old_slug', slug)
      .maybeSingle()
    if (alias.error) return { state: 'error' }
    const target = alias.data?.race_events?.slug
    return target && target !== slug ? { state: 'alias', target } : { state: 'missing' }
  } catch {
    return { state: 'error' }
  }
}

// ─── text ───────────────────────────────────────────────────────────────────

/**
 * An operator's description as one line of plain text: tags and markdown
 * marks dropped, whitespace collapsed, cut at a word with an ellipsis.
 * @param {string|null|undefined} text
 * @param {number} [max] 200 suits a link preview; the structured data takes more
 */
export function plainDescription(text, max = 200) {
  const s = String(text || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>~]+/g, ' ')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  const atWord = cut.lastIndexOf(' ')
  return `${(atWord > max * 0.6 ? cut.slice(0, atWord) : cut).trim()}…`
}

/** An http(s) URL, or null. */
export function absoluteUrl(v) {
  const s = typeof v === 'string' ? v.trim() : ''
  return /^https?:\/\/\S+$/i.test(s) ? s : null
}

const trimBase = (baseUrl) => String(baseUrl || '').replace(/\/+$/, '')

/** The event's one public address. */
export function eventCanonicalUrl(baseUrl, slug) {
  return `${trimBase(baseUrl)}/event/${encodeURIComponent(slug)}`
}

/**
 * The picture a shared link shows: the event's own hero when it has one (it is
 * already a public hosted image, used as it is and never fetched here), else
 * the generated card. `v` moves with the event's last edit so a network that
 * cached the card fetches it again after one.
 * @returns {{ url: string, generated: boolean }}
 */
export function eventShareImage({ event, baseUrl }) {
  const hero = absoluteUrl(event?.hero_image_url)
  if (hero) return { url: hero, generated: false }
  const edited = Date.parse(event?.updated_at || '')
  const v = Number.isFinite(edited) ? `?v=${Math.floor(edited / 1000)}` : ''
  return { url: `${trimBase(baseUrl)}/api/public/events/${encodeURIComponent(event.slug)}/share-image${v}`, generated: true }
}

// ─── metadata ───────────────────────────────────────────────────────────────

/**
 * The Next.js Metadata of /event/<slug>.
 * @param {{ event: object, brand: string, baseUrl: string }} args
 */
export function eventPageMetadata({ event, brand, baseUrl }) {
  const title = brand ? `${event.name} — ${brand}` : event.name
  const description = plainDescription(event.description) || (brand ? `Sign up at ${brand}.` : 'Sign up.')
  const url = eventCanonicalUrl(baseUrl, event.slug)
  const image = eventShareImage({ event, baseUrl })
  const ogImage = image.generated
    ? { url: image.url, ...SHARE_IMAGE_SIZE, alt: event.name }
    : { url: image.url, alt: event.name }
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      type: 'website',
      ...(brand ? { siteName: brand } : {}),
      images: [ogImage],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  }
}

/** A page a search engine should not keep (a draft, a take-down, the embed). */
export const NOINDEX = Object.freeze({ index: false, follow: false })

// ─── structured data ────────────────────────────────────────────────────────

const pad = (n) => String(n).padStart(2, '0')

/**
 * An instant as the studio's own wall clock with its offset:
 * 2026-07-18T10:00:00+01:00. The offset is the zone's at that instant, so a
 * summer and a winter event each carry their own.
 */
export function isoWithOffset(ms, zone) {
  const p = instantToZonedParts(ms, zone)
  const wallMs = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s)
  const offsetMin = Math.round((wallMs - Math.floor(ms / 1000) * 1000) / 60_000)
  const sign = offsetMin < 0 ? '-' : '+'
  const abs = Math.abs(offsetMin)
  return `${p.dateKey}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)/

// Session start times, earliest first; the event's own start_time when it has no sessions.
function sessionTimes(event) {
  const times = (Array.isArray(event?.waves) ? event.waves : [])
    .map((w) => (w?.start_time == null ? '' : String(w.start_time)))
    .filter((t) => TIME_RE.test(t))
    .sort()
  if (times.length) return times
  const own = event?.start_time == null ? '' : String(event.start_time)
  return TIME_RE.test(own) ? [own] : []
}

/**
 * When the event runs: its first session's start and its last session's
 * start plus the event's duration. With a date and no time, the date alone
 * (schema.org allows a bare date). null for an event with no date.
 * @returns {{ startDate: string, endDate?: string } | null}
 */
export function eventSchedule(event, zone) {
  const date = String(event?.race_date || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const times = sessionTimes(event)
  if (times.length === 0) return { startDate: date }
  const startMs = zonedWallClockToInstant(date, times[0].slice(0, 5), zone)
  const lastMs = zonedWallClockToInstant(date, times[times.length - 1].slice(0, 5), zone)
  if (startMs == null || lastMs == null) return { startDate: date }
  return {
    startDate: isoWithOffset(startMs, zone),
    endDate: isoWithOffset(lastMs + eventDurationMinutes(event) * 60_000, zone),
  }
}

/**
 * Where the event is, from the public venue text only. An address is stated
 * only when it is the address of the place named: the event's own venue
 * address, or the studio's address when the event names no other venue. A
 * host's anchor location is never a place (isHostAnchorLocation).
 * @returns {{ name: string, address?: string } | null}
 */
export function eventPlace(event) {
  const name = pickAudienceVenueName({ venueName: event?.venue_name, eventLocation: event?.locations })
  if (!name) return null
  const venueNamed = typeof event?.venue_name === 'string' && event.venue_name.trim() !== ''
  const venueAddress = typeof event?.venue_address === 'string' ? event.venue_address.trim() : ''
  const studioAddress = !venueNamed && !isHostAnchorLocation(event?.locations) && typeof event?.locations?.address === 'string'
    ? event.locations.address.trim()
    : ''
  const address = venueAddress || studioAddress
  return address ? { name, address } : { name }
}

/**
 * What one person pays now, in cents, booking fee included: the page's own
 * sum (RaceSignupWidget) for a party of one who is not a member. A
 * choose-your-amount charity day states the amount the page suggests; a
 * members-only event with a member rate states that rate. 0 is free.
 * @param {{ event: object, pricing: object|null }} args  pricing: loadPublicPricing's answer
 */
export function eventPriceCents({ event, pricing }) {
  const entry = resolveEntryAmountSettings(event)
  let perPerson
  if (entry.enabled) perPerson = entry.suggested_cents
  else if (event?.members_only && event?.member_pricing_enabled) perPerson = event.member_fee_cents
  else perPerson = effectiveNonMemberFee(pricing, 1) ?? event?.non_member_fee_cents
  const cents = Number.isFinite(perPerson) && perPerson > 0 ? perPerson : 0
  // EVENTFEE.1 — a paid order carries the fee on each ticket; a free one none.
  return cents > 0 ? cents + bookingFeeCentsPerTicket(event?.host) : 0
}

/**
 * The page's own booking state, as GET /api/public/events/<slug> names it:
 * the booking window first, then "full" when every session is.
 * @returns {'open'|'not_yet_open'|'closed'|'full'}
 */
export function eventRegistrationState(event, { nowMs = Date.now(), zone } = {}) {
  const state = bookingWindow(event, { now: nowMs, zone }).state
  if (state !== 'open') return state
  return isEventSoldOut(event?.waves, event?.registrations, event?.capacity_mode) ? 'full' : 'open'
}

/**
 * The schema.org Event for a public event, or null for one with no date (a
 * lead-gen form is not an event a calendar can hold).
 * @param {{ event: object, baseUrl: string, brand: string, pricing: object|null, nowMs?: number }} args
 */
export function eventJsonLd({ event, baseUrl, brand, pricing = null, nowMs = Date.now() }) {
  const zone = zoneOfLocation(event?.locations)
  const schedule = eventSchedule(event, zone)
  if (!schedule) return null
  const url = eventCanonicalUrl(baseUrl, event.slug)
  const place = eventPlace(event)
  const description = plainDescription(event.description, 1000)
  const organizer = (typeof event?.host?.name === 'string' && event.host.name.trim()) || brand || ''
  const state = eventRegistrationState(event, { nowMs, zone })
  const opensMs = Date.parse(event?.registration_opens_at || '')
  const offer = {
    '@type': 'Offer',
    url,
    price: (eventPriceCents({ event, pricing }) / 100).toFixed(2),
    priceCurrency: event?.payment_currency || 'EUR',
    ...(state === 'open' ? { availability: 'https://schema.org/InStock' } : {}),
    ...(state === 'full' ? { availability: 'https://schema.org/SoldOut' } : {}),
    ...(Number.isFinite(opensMs) ? { validFrom: isoWithOffset(opensMs, zone) } : {}),
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: event.name,
    ...schedule,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    url,
    ...(description ? { description } : {}),
    image: [eventShareImage({ event, baseUrl }).url],
    ...(place
      ? { location: { '@type': 'Place', name: place.name, ...(place.address ? { address: place.address } : {}) } }
      : {}),
    ...(organizer ? { organizer: { '@type': 'Organization', name: organizer } } : {}),
    offers: offer,
  }
}

/**
 * JSON for a <script type="application/ld+json"> block. `<` never appears
 * raw, so operator text holding "</script>" cannot close the block; the two
 * line separators JSON allows and a script does not are escaped as well.
 */
export function jsonLdScript(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}
