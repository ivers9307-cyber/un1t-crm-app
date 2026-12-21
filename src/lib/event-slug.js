// EVENT-SLUG.1 — an event's public URL reads as place, date and time:
//   /event/hatch-oct18-1100
//
// Derived at creation on both create paths (staff `POST /api/events`,
// host `POST /api/host/events`) and re-derived on host edits until the
// event is FIRST published, after which it is frozen for good (the link may
// be out): see `everPublished` and `shouldRederiveSlug` (SLUGFREEZE.1).
// Pure except `uniqueEventSlug`, which takes the db for the clash probe.
//
// Slugs are globally unique (mig 451) and matched exactly, case-sensitive,
// by every public resolver (/event/[slug], /api/public/events/[slug]/*,
// /book/[slug], /embed/event/[slug]), so every token here is lowercase
// ASCII and the result always satisfies the route rule
// /^[a-z0-9]+(-[a-z0-9]+)*$/ — no validation or lookup change needed.

import { toSlug } from '@/lib/slug'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/**
 * "UN1T Hatch Street (Harcourt Luas stop)" -> "hatch"
 * "UN1T STILLORGAN" -> "stillorgan", "SAINT Studios" -> "saint".
 * Strips the brand word and any bracketed text, skips a leading "the",
 * keeps the first remaining word. Nothing usable -> "event".
 */
export function placeToken(name) {
  const words = String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bun1t\b/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && w !== 'the')
  return words[0] || 'event'
}

/** "2026-11-22" -> "nov22"; "2026-12-05" -> "dec5". Plain-date parse, no timezone. */
export function dateToken(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''))
  if (!m) return null
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return `${MONTHS[month - 1]}${day}`
}

/** "11:00" | "18:35:00" -> "1100" | "1835" (race_waves.start_time is a TIME, so HH:MM:SS arrives). */
export function timeToken(time) {
  const m = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(time || ''))
  if (!m) return null
  if (Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${m[1]}${m[2]}`
}

/**
 * @param {{ place?: string, date?: string|null, time?: string|null, times?: string[], name?: string }} args
 *   `time` is a single start time; `times` is a list and the EARLIEST wins.
 *   When the date or every time is missing (a lead-gen form) the slug falls
 *   back to the name, exactly as both create paths did before EVENT-SLUG.1.
 */
export function eventSlug({ place, date, time, times, name } = {}) {
  const candidates = (Array.isArray(times) ? times : [time]).map(timeToken).filter(Boolean).sort()
  const d = dateToken(date)
  const t = candidates[0] || null
  if (d && t) return `${placeToken(place)}-${d}-${t}`
  return toSlug(name) || 'event'
}

/**
 * SLUGFREEZE.1 — has this event EVER been on sale? Decided from the row alone:
 *   - it is published now; or
 *   - `submitted_at` is set: the host's Publish stamps it and nothing clears
 *     it (taking an event off sale writes only the status; a copy starts with
 *     it empty). Before HOSTAUTOPUB.1 it was stamped when a host sent an event
 *     for review, so a row that was only ever reviewed reads as published
 *     too: the safe way round; or
 *   - `reviewed_at` is set (a staff decision on such a row); or
 *   - it does not sit on a host's anchor location. An event made in the host
 *     portal lives on the host's hidden anchor and starts as a draft. One
 *     made by staff lives on a studio and is born published (the column's
 *     default) with no stamp at all, so for a row the portal can reach, a
 *     studio location is the only trace of that. A staff COPY of such an
 *     event (a draft on the studio) reads as published too: it keeps the URL
 *     it was given when it was copied, which costs nothing.
 * A caller that did not read `locations ( is_host_anchor )` gets "published":
 * this never says "never" about an event it cannot see.
 * @param {{ status?: string, submitted_at?: string|null, reviewed_at?: string|null, locations?: { is_host_anchor?: boolean }|null }|null} event
 */
export function everPublished(event) {
  if (!event) return true
  if (event.status === 'published') return true
  if (event.submitted_at || event.reviewed_at) return true
  return event.locations?.is_host_anchor !== true
}

/**
 * A host event's slug follows its venue, date and time only until the event
 * is first published. From then on it never changes by itself: not on an
 * edit of the name, date, time or venue, not when the event is taken off
 * sale, not when it is published again. The link may be out.
 * (Before SLUGFREEZE.1 this read the status alone, and taking an event off
 * sale sets it back to 'draft': the next edit of the date or time gave the
 * event a new URL and every shared link a 404.)
 */
export function shouldRederiveSlug(event) {
  return !everPublished(event)
}

/**
 * EVENT-MOVE.6 — slugs no event may take, because a static route under
 * /event/ owns them: /event/entry/<token> is the customer's own entry page,
 * which Next matches before /event/[slug].
 */
// HOSTSERIES.1 — 'series': /event/series/<slug> is the series page, not an event.
export const RESERVED_EVENT_SLUGS = Object.freeze(new Set(['entry', 'series', 'rate']))

/**
 * Does any event hold `slug` today, or did one hold it before a rename
 * (`race_event_slug_aliases`, mig 706)? Either way a new event may not
 * take it. A failed probe reads as taken: this never says "free" about a
 * slug it could not check.
 */
async function slugTaken(db, slug, { excludeId = null } = {}) {
  if (RESERVED_EVENT_SLUGS.has(slug)) return true
  let live = db.from('race_events').select('id').eq('slug', slug)
  if (excludeId) live = live.neq('id', excludeId)
  // .maybeSingle(): 0 rows is the answer we want; slug is unique (mig 451).
  const liveRes = await live.maybeSingle()
  if (liveRes.error || liveRes.data) return true
  // .maybeSingle(): old_slug is the primary key, so 0-or-1 rows.
  const aliasRes = await db.from('race_event_slug_aliases').select('race_event_id').eq('old_slug', slug).maybeSingle()
  return Boolean(aliasRes.error || aliasRes.data)
}

/**
 * First free slug among base, base-2, base-3… Probes live slugs globally
 * (mig 451 makes them unique across locations) AND retired ones (mig 706),
 * so a new event never shadows a redirect. `excludeId` lets an edit keep
 * its own slug. The unique index remains the backstop.
 */
export async function uniqueEventSlug(db, base, { excludeId = null } = {}) {
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    if (!(await slugTaken(db, candidate, { excludeId }))) return candidate
  }
  return `${base}-${Date.now()}`
}

// EVENTSHARE.1 — where /event/[slug] sends a visitor who arrives on a
// retired slug is decided by `loadSharedEvent` (src/lib/event-share.js),
// which answers live, alias, missing or "could not read" in one place.
