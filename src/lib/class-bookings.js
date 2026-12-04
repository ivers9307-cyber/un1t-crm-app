// HR-CLASS-ALLOC.2 — the Glofox class booking roster. Pure mappers are exported
// + unit-tested; the IO (upsert / lookup / roster read) does the DB work.
// Mirrors the shape of class-occurrences.js.
//
// Glofox exposes no per-event attendee endpoint, so the roster is assembled
// from the per-member /2.0/bookings fetches applyMemberSync already does (daily
// sync + every BOOKING_* webhook). It drives both the booked-vs-presence tag on
// heart_rate_sessions and the coach-view live-class roster panel.

import { toMillis, occurrenceIsLive, resolveCurrentOccurrence } from '@/lib/class-occurrences'
import { logWarn } from '@/lib/log'
import { scopeToCrmActionable } from '@/lib/class-booking-platform'

// UN1TBOOK.7 — the constant lives with the predicate; re-exported so existing
// imports (and tests/class-bookings-readers-guard.test.js) keep working.
export { CRM_CLASS_MESSAGING_PLATFORM } from '@/lib/class-booking-platform'

/**
 * Pure: shape one Glofox Booking (per /2.0/bookings) into a class_bookings
 * upsert row. Returns null when it lacks the bits we need (booking id, event
 * id, or location). `ctx` carries the resolved contact linkage.
 *
 * The Glofox Booking is POLYMORPHIC: the class reference is `model_id` (with
 * discriminator model:'events'), NOT a top-level `event_id`, and the booking id
 * is `_id` on the /2.0/bookings GET item but `id` on the webhook payload. The
 * old mapper hard-required `event_id`, so it returned null for EVERY real
 * booking and class_bookings stayed empty all-time. We now read model_id/id
 * with event_id/_id kept only as a defensive fallback.
 *
 * @param {object} booking  a Glofox Booking ({ _id|id, model:'events', model_id, event_name|model_name, time_start, status, attended })
 * @param {{ locationId: string, contactId?: string|null, glofoxMemberId?: string|null, memberName?: string|null }} ctx
 */
/**
 * Pure: a Glofox booking status as this table spells it. Glofox writes a
 * cancelled booking CANCELED (one L: its webhook payload does), and every
 * reader of this table drops rows on 'CANCELLED' (two), so the one-L spelling
 * stored as it came would read as still booked.
 */
export function normaliseBookingStatus(status) {
  if (typeof status !== 'string') return null
  const s = status.trim().toUpperCase()
  return s === 'CANCELED' ? 'CANCELLED' : s
}

export function mapBookingToRosterRow(booking, ctx = {}) {
  if (!booking || !ctx.locationId) return null
  const bookingId = booking._id ?? booking.id
  const eventId = booking.model_id ?? booking.event_id
  if (!bookingId || !eventId) return null
  const startMs = toMillis(booking.time_start)
  const className = booking.event_name ?? booking.model_name
  return {
    location_id: ctx.locationId,
    glofox_event_id: String(eventId),
    glofox_booking_id: String(bookingId),
    glofox_member_id: ctx.glofoxMemberId ?? null,
    contact_id: ctx.contactId ?? null,
    member_name: ctx.memberName ? String(ctx.memberName).slice(0, 200) : null,
    class_name: className ? String(className).slice(0, 200) : null,
    starts_at: startMs == null ? null : new Date(startMs).toISOString(),
    status: normaliseBookingStatus(booking.status),
    attended: booking.attended === true,
    raw: booking,
    synced_at: new Date().toISOString(),
  }
}

/**
 * IO: upsert a member's bookings into the roster. Best-effort — returns
 * { upserted }, logs (never throws) on a DB error so a caller firing it as a
 * member-sync side-effect can't be broken by it.
 *
 * @param {object} db  service-role client
 * @param {{ locationId: string, contactId?: string|null, glofoxMemberId?: string|null, memberName?: string|null, bookings: object[] }} opts
 */
export async function upsertClassBookings(db, { locationId, contactId = null, glofoxMemberId = null, memberName = null, bookings } = {}) {
  if (!db || !locationId || !Array.isArray(bookings) || bookings.length === 0) return { upserted: 0 }
  const rows = []
  for (const b of bookings) {
    const row = mapBookingToRosterRow(b, { locationId, contactId, glofoxMemberId, memberName })
    if (row) rows.push(row)
  }
  if (rows.length === 0) return { upserted: 0 }
  const { error } = await db.from('class_bookings').upsert(rows, { onConflict: 'location_id,glofox_booking_id' })
  if (error) {
    logWarn('class-bookings', 'upsert failed', { locationId, error: error.message })
    return { upserted: 0, error: error.message }
  }
  return { upserted: rows.length }
}

// ── cancellations (GLOFOXCANCEL.1) ───────────────────────────────
//
// Found 30 Nov 2026: this table held NO cancelled Glofox booking, ever, while
// Glofox had sent 363 BOOKING_DELETED webhooks in 30 days. The table is filled
// only by upserting what the member's /2.0/bookings read returns, and that
// read does not return a booking once it is cancelled, so a cancelled booking
// simply stopped being refreshed and stayed BOOKED: on the class roster, in
// the booked counts, and for the pre-class reminder. Two repairs, both
// Glofox rows only (the table also holds un1t.online rows, which their own
// sync keeps): the webhook marks the booking it names, and every member sync
// marks the member's upcoming bookings that Glofox no longer lists.

const GLOFOX_PLATFORM = 'glofox'
// fetchUserBookings reads one page of at most this many, newest first. A full
// page may be cut short, so nothing is concluded from a booking missing in it.
export const GLOFOX_BOOKINGS_PAGE = 100

/**
 * IO: mark ONE Glofox booking cancelled, by the booking id a BOOKING_DELETED
 * webhook carries. Best-effort like upsertClassBookings: logs, never throws.
 * A booking this table never held matches nothing, which is fine.
 * @returns {Promise<{ cancelled: number, error?: string }>}
 */
export async function markClassBookingCancelled(db, { locationId, bookingId } = {}) {
  if (!db || !locationId || !bookingId) return { cancelled: 0 }
  const { data, error } = await db.from('class_bookings')
    .update({ status: 'CANCELLED', synced_at: new Date().toISOString() })
    .eq('location_id', locationId)
    .eq('source_platform', GLOFOX_PLATFORM)
    .eq('glofox_booking_id', String(bookingId))
    .neq('status', 'CANCELLED')
    .select('id')
  if (error) {
    logWarn('class-bookings', 'cancel mark failed', { locationId, error: error.message })
    return { cancelled: 0, error: error.message }
  }
  return { cancelled: Array.isArray(data) ? data.length : 0 }
}

/**
 * IO: after a member's bookings read, mark as cancelled the member's UPCOMING
 * Glofox bookings here that the read no longer lists. This is what heals a
 * missed webhook and the rows that went stale before this existed.
 *
 * Only acts on a read it can trust to be whole: a non-empty list (a failed
 * read comes back empty, and must never cancel anything) shorter than one
 * page. Only future classes: a past booking absent from the read is history,
 * not a cancellation. Best-effort: logs, never throws.
 *
 * @param {{ locationId: string, glofoxMemberId: string, bookings: object[], nowMs?: number }} opts
 * @returns {Promise<{ cancelled: number, skipped?: string, error?: string }>}
 */
export async function cancelClassBookingsMissingFromRead(db, { locationId, glofoxMemberId, bookings, nowMs = Date.now() } = {}) {
  if (!db || !locationId || !glofoxMemberId) return { cancelled: 0, skipped: 'no_member' }
  if (!Array.isArray(bookings) || bookings.length === 0) return { cancelled: 0, skipped: 'empty_read' }
  if (bookings.length >= GLOFOX_BOOKINGS_PAGE) return { cancelled: 0, skipped: 'full_page' }
  const listed = new Set(bookings.map((b) => String(b?._id ?? b?.id ?? '')).filter(Boolean))

  const { data: held, error: readError } = await db.from('class_bookings')
    .select('id, glofox_booking_id')
    .eq('location_id', locationId)
    .eq('source_platform', GLOFOX_PLATFORM)
    .eq('glofox_member_id', String(glofoxMemberId))
    .gt('starts_at', new Date(nowMs).toISOString())
    .neq('status', 'CANCELLED')
    .limit(GLOFOX_BOOKINGS_PAGE)
  if (readError) {
    logWarn('class-bookings', 'cancel reconcile read failed', { locationId, error: readError.message })
    return { cancelled: 0, error: readError.message }
  }
  const gone = (held || []).filter((r) => !listed.has(String(r.glofox_booking_id))).map((r) => r.id)
  if (gone.length === 0) return { cancelled: 0 }

  const { data, error } = await db.from('class_bookings')
    .update({ status: 'CANCELLED', synced_at: new Date(nowMs).toISOString() })
    .in('id', gone)
    .eq('location_id', locationId)
    .eq('source_platform', GLOFOX_PLATFORM)
    .select('id')
  if (error) {
    logWarn('class-bookings', 'cancel reconcile write failed', { locationId, error: error.message })
    return { cancelled: 0, error: error.message }
  }
  return { cancelled: Array.isArray(data) ? data.length : 0 }
}

// ── booked-vs-presence tag (HR-CLASS-ALLOC.2) ────────────────────

/**
 * Pure: the class_link_source stamp for a session. No live class → null (the
 * session isn't tied to a class). Live class → 'booked' if the member had a
 * booking for it, else 'presence'.
 *
 * @param {{ liveClass: object|null, booked: boolean }} args
 * @returns {'booked'|'presence'|null}
 */
export function resolveClassLinkSource({ liveClass, booked }) {
  if (!liveClass) return null
  return booked ? 'booked' : 'presence'
}

/**
 * IO: did this Glofox member have a non-cancelled booking for this event?
 * Returns false fast (no query) when any id is missing — anon walk-ins and
 * CRM-only contacts (no glofox_member_id) are never "booked".
 *
 * @param {object} db  service-role client
 * @param {{ locationId: string, glofoxEventId: string, glofoxMemberId: string|null }} opts
 */
export async function lookupBookedMember(db, { locationId, glofoxEventId, glofoxMemberId } = {}) {
  if (!db || !locationId || !glofoxEventId || !glofoxMemberId) return false
  // UN1TBOOK.9: HR linking only ever matches a Glofox booking (a un1t row never
  // carries glofox_member_id), and the scope keeps that true by construction.
  const { data } = await scopeToCrmActionable(db
    .from('class_bookings')
    .select('id')
    .eq('location_id', locationId)
    .eq('glofox_event_id', glofoxEventId)
    .eq('glofox_member_id', glofoxMemberId)
    .not('status', 'eq', 'CANCELLED')
    .limit(1))
  return Array.isArray(data) && data.length > 0
}

// ── live-class roster panel (HR-CLASS-ALLOC.2, PR3) ──────────────

/**
 * Pure: merge the class roster (class_bookings rows for the live occurrence)
 * with the open HR sessions into one tagged list for the coach panel. Match key
 * is glofox_member_id. Three kinds of entry result:
 *   - booked + HR (member booked AND wearing a strap)
 *   - booked + no HR (member booked, no strap)
 *   - walk-in (a session with no roster match): anon=true when it has no contact
 *
 * @param {Array<{glofox_member_id, member_name, status}>} roster
 * @param {Array<{id, contactId, glofoxMemberId, contactName, currentBpm, deviceIdentifier}>} sessions  (getLiveSessions shape)
 */
export function mergeRosterWithSessions(roster = [], sessions = []) {
  const byMember = new Map()
  for (const s of sessions) if (s.glofoxMemberId) byMember.set(String(s.glofoxMemberId), s)
  const usedSessionIds = new Set()
  const out = []
  for (const r of roster) {
    if (String(r.status || '').toUpperCase() === 'CANCELLED') continue
    const s = r.glofox_member_id ? byMember.get(String(r.glofox_member_id)) : null
    if (s) usedSessionIds.add(s.id)
    out.push({
      label: r.member_name || (s ? s.contactName : null) || '—',
      booked: true,
      hasHr: !!s,
      anon: false,
      currentBpm: s?.currentBpm ?? null,
      sessionId: s?.id ?? null,
    })
  }
  for (const s of sessions) {
    if (usedSessionIds.has(s.id)) continue
    out.push({
      label: s.contactName || s.deviceIdentifier || '—',
      booked: false,
      hasHr: true,
      anon: !s.contactId,
      currentBpm: s.currentBpm ?? null,
      sessionId: s.id,
    })
  }
  return out
}

/**
 * IO: the booking roster for the class running right now at a location (the
 * class_bookings rows for that occurrence), or an empty roster when no class is
 * live. The merge with HR sessions happens in the caller, which already has the
 * sessions in hand (getLiveSessions).
 *
 * @param {object} db  service-role client
 * @param {{ locationId: string, nowMs?: number }} opts
 * @returns {Promise<{ occurrence: object|null, roster: object[] }>}
 */
export async function getClassRoster(db, { locationId, nowMs = Date.now() } = {}) {
  if (!db || !locationId) return { occurrence: null, roster: [] }
  const occ = await resolveCurrentOccurrence(db, { locationId, nowMs })
  if (!occ) return { occurrence: null, roster: [] }
  const { data } = await db
    .from('class_bookings')
    .select('glofox_member_id, member_name, status, attended, contact_id')
    .eq('location_id', locationId)
    .eq('glofox_event_id', occ.glofox_event_id)
  return { occurrence: occ, roster: data || [] }
}

// ── booking-first class selection (HR-ROUTE.3) ────────────────────

/**
 * Pure: from a member's booking rows + a map of their occurrences, pick the
 * occurrence nearest to now whose window (preMs/postMs around start/end) is live
 * and whose booking is not cancelled. Returns { glofox_event_id, class_name } | null.
 *
 * @param {Array<{glofox_event_id:string, status:string|null, starts_at:string|null}>} bookingRows
 * @param {Map<string, {glofox_event_id:string, name:string|null, starts_at:string, ends_at:string|null}>} occByEventId
 * @param {number} nowMs
 * @param {{preMs:number, postMs:number}} window
 */
export function pickNearestBookedOccurrence(bookingRows, occByEventId, nowMs, { preMs, postMs }) {
  let best = null
  let bestDist = Infinity
  for (const b of bookingRows || []) {
    if (String(b?.status || '').toUpperCase() === 'CANCELLED') continue
    const occ = occByEventId.get(b.glofox_event_id)
    if (!occ) continue
    if (!occurrenceIsLive(occ, nowMs, { preMs, postMs })) continue
    const startMs = new Date(occ.starts_at).getTime()
    const dist = Math.abs(startMs - nowMs)
    if (dist < bestDist) {
      bestDist = dist
      best = { glofox_event_id: occ.glofox_event_id, class_name: occ.name || null, ends_at: occ.ends_at ?? null }
    }
  }
  return best
}

/**
 * IO: the occurrence the member is booked into around now (booking-first class
 * selection for a registered strap). Loads the member's non-cancelled bookings
 * near now, joins their occurrences for ends_at, and picks the nearest live one.
 * Returns { glofox_event_id, class_name } | null. Fast-null when no glofoxMemberId.
 *
 * @param {object} db service-role client
 * @param {{ locationId:string, glofoxMemberId:string|null, nowMs?:number, preMs:number, postMs:number }} opts
 */
export async function resolveBookedOccurrenceForMember(db, { locationId, glofoxMemberId, nowMs = Date.now(), preMs, postMs }) {
  if (!db || !locationId || !glofoxMemberId) return null
  const sinceIso = new Date(nowMs - 3 * 60 * 60_000).toISOString()
  const untilIso = new Date(nowMs + preMs).toISOString()
  const { data: bookings } = await scopeToCrmActionable(db
    .from('class_bookings')
    .select('glofox_event_id, status, starts_at')
    .eq('location_id', locationId)
    .eq('glofox_member_id', glofoxMemberId)
    .gte('starts_at', sinceIso)
    .lte('starts_at', untilIso))
  if (!bookings || bookings.length === 0) return null

  const eventIds = [...new Set(bookings.map((b) => b.glofox_event_id).filter(Boolean))]
  const { data: occs } = await db
    .from('class_occurrences')
    .select('glofox_event_id, name, starts_at, ends_at')
    .eq('location_id', locationId)
    .in('glofox_event_id', eventIds)
    .is('cancelled_at', null)
  const occByEventId = new Map((occs || []).map((o) => [o.glofox_event_id, o]))
  return pickNearestBookedOccurrence(bookings, occByEventId, nowMs, { preMs, postMs })
}
