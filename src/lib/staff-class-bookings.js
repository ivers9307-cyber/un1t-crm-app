// MCPWRITES.3 — the staff MCP tools' side of the Book panel. Richard, 30 Nov
// 2026: "follow the platform standard". So nothing in this file is a booking
// policy. It finds the class and the member's booking, hands the write to the
// SAME code the CRM's staff buttons use (bookingOpsFor, gateUn1tStaffBooking),
// and turns the platform's answer into one of four outcomes:
//
//   done      the platform did it ("already booked" is done)
//   refused   the platform said no, in its own words (no credits, full, a
//             late-cancel rule, writes switched off …)
//   unknown   the answer never arrived or could not be read: the write MAY
//             have landed. Never reported as failed (which invites a retry)
//             and never as done.
//   busy      un1t.online's request budget is spent for the moment
//
// This file never names a credit grant, a trial, a charge or a refund, and
// src/lib/staff-class-bookings.test.js reads its source to keep it so.
//
// Every query is on the tool's studio. The contact is the caller's to have
// resolved first (readable through the tool's ctx).

import { glofoxCredentialsForLocation, missingGlofoxCredentialsForLocation, findLandedBooking } from '@/lib/glofox'
import { bookingOpsFor } from '@/lib/booking-ops'
import { gateUn1tStaffBooking, staffWriteAnswer, findUn1tStaffBooking, un1tMoveTargetAvailable, UN1T_STAFF_COPY } from '@/lib/un1t-staff-booking'
import { Un1tSettingsReadError } from '@/lib/un1t-online-settings'
import { createUn1tWriter } from '@/lib/un1t-online-write'
import { lateCancelQuote } from '@/lib/class-fees-quote'
import { checkRateLimit } from '@/lib/rate-limit'

const UN1T_PREFIX = 'un1t:'
const done = (extra = {}) => ({ outcome: 'done', ...extra })
const refused = (message, extra = {}) => ({ outcome: 'refused', message, ...extra })
const unknown = (message) => ({ outcome: 'unknown', message })
const busy = () => ({ outcome: 'busy', message: 'The booking system is busy just now. Try again in a minute.' })
const notFound = (message) => ({ outcome: 'not_found', message })

const UNKNOWN_BOOK = 'The booking system did not answer, so it is not known whether the booking went through. Check the class roster before trying again.'
const UNKNOWN_CANCEL = 'The booking system did not answer, so it is not known whether the cancellation went through. Check the class roster before trying again.'
const UNKNOWN_MOVE = 'The booking system did not answer, so it is not known whether the move went through. Check both class rosters before trying again.'

/**
 * A class on THIS studio's timetable that the sync has not marked cancelled.
 * @returns {Promise<{ id: string, name: string, starts_at: string, platform: 'glofox'|'un1t_online', eventId: string } | null>}
 */
export async function loadBookableClass(db, locationId, occurrenceId) {
  const { data, error } = await db.from('class_occurrences')
    .select('id, location_id, glofox_event_id, name, starts_at, source_platform')
    .eq('id', occurrenceId)
    .eq('location_id', locationId)
    .is('cancelled_at', null)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the class: ${error.message}`)
  if (!data || !data.glofox_event_id) return null
  const isUn1t = data.source_platform === 'un1t_online'
  // A un1t.online class carries its event id as 'un1t:<id>' (un1t-online-occurrences.js).
  const raw = String(data.glofox_event_id)
  const eventId = isUn1t && raw.startsWith(UN1T_PREFIX) ? raw.slice(UN1T_PREFIX.length) : raw
  return { id: data.id, name: data.name, starts_at: data.starts_at, platform: isUn1t ? 'un1t_online' : 'glofox', eventId }
}

/**
 * The floor under BOOKQUEUE.1: Glofox miscounts credits when bookings for one
 * member arrive together. One booking per member per 15 seconds. It is a
 * fixed window that fails open, not a lock: it stops an agent firing several
 * at once in the common case and nothing more. Taken by a booking only, so a
 * cancel then a booking (or the reverse) is not held up.
 */
export async function claimMemberBooking(db, contactId) {
  const r = await checkRateLimit(db, `mcp-class:${contactId}`, { max: 1, windowMs: 15_000 })
  return r.allowed
}

// ── Glofox ────────────────────────────────────────────────────────────────

/** Glofox answers a network failure as status 0 and may answer 5xx after acting: either may have landed. */
const glofoxMayHaveLanded = (raw) => raw?.status === 0 || raw?.status === undefined || raw?.status >= 500

async function glofoxContext(db, locationId, contactId) {
  const { data: contact, error } = await db.from('contacts')
    .select('id, location_id, glofox_member_id')
    .in('id', [contactId])
    .maybeSingle()
  if (error) throw new Error(`Failed to load the contact: ${error.message}`)
  // The staff route judges at the contact's HOME studio; so does this.
  if (!contact || contact.location_id !== locationId) {
    return { stop: notFound('Contact not found at this studio. A class here can be booked for someone whose home studio this is.') }
  }
  if (!contact.glofox_member_id) {
    return { stop: refused('This contact is not linked to a Glofox member, so a class cannot be booked or cancelled for them.') }
  }
  const creds = await glofoxCredentialsForLocation(db, locationId)
  if (creds.readError) throw new Error('Glofox settings could not be read')
  if (missingGlofoxCredentialsForLocation(creds).length > 0) {
    return { stop: refused('There is no booking platform set up at this studio.') }
  }
  return { creds, memberId: contact.glofox_member_id }
}

const glofoxWords = (r, fallback) => r.message || r.raw?.body?.message || r.raw?.body?.message_code || r.code || fallback

async function glofoxBook(db, { locationId, contactId, klass }) {
  const c = await glofoxContext(db, locationId, contactId)
  if (c.stop) return c.stop
  if (!(await claimMemberBooking(db, contactId))) {
    return refused('Another booking for this member is in progress. Try again in a few seconds.')
  }
  const r = await bookingOpsFor('glofox').book({ creds: c.creds }, { glofoxMemberId: c.memberId, eventId: klass.eventId })
  if (r.verdict === 'done') return done({ already_booked: r.alreadyBooked === true, booking_id: r.id ?? null })
  if (glofoxMayHaveLanded(r.raw)) return unknown(UNKNOWN_BOOK)
  return refused(`Glofox refused the booking: ${glofoxWords(r, 'no reason given')}`)
}

async function glofoxCancel(db, { locationId, contactId, klass }) {
  const c = await glofoxContext(db, locationId, contactId)
  if (c.stop) return c.stop
  // The CRM's copy of Glofox bookings can be hours behind, so the booking is
  // found with a live read. 'unknown' (a waitlist entry, or the read failed)
  // is "cannot tell", never "not booked".
  const found = await findLandedBooking(c.creds, c.memberId, klass.eventId)
  if (found.state === 'absent') return notFound('This member has no booking for that class.')
  const bookingId = found.booking?._id ?? found.booking?.id ?? null
  if (found.state !== 'landed' || !bookingId) {
    return unknown('Glofox could not confirm this member\'s booking for that class (they may be on the waitlist, or Glofox did not answer). Nothing was cancelled. Check the class in Glofox.')
  }
  const r = await bookingOpsFor('glofox').cancel({ creds: c.creds }, { glofoxMemberId: c.memberId, bookingId: String(bookingId) })
  if (r.verdict === 'done') return done({ booking_id: String(bookingId) })
  if (glofoxMayHaveLanded(r.raw)) return unknown(UNKNOWN_CANCEL)
  return refused(`Glofox refused the cancellation: ${glofoxWords(r, 'no reason given')}`)
}

// ── un1t.online ───────────────────────────────────────────────────────────

function fromStaffAnswer(r, op, unknownText) {
  const { status, body } = staffWriteAnswer(r, { op })
  if (status === 200) return done({ booking_id: body.data?.un1t_booking_id ?? null, already_booked: body.data?.already_booked === true })
  if (status === 429) return busy()
  if (status === 502) return unknown(`${body.error || ''} ${unknownText}`.trim())
  return refused(body.error || 'un1t.online refused it.')
}

async function un1tGate(db, user, { locationId, contactId }) {
  const gate = await gateUn1tStaffBooking(db, user, { locationId, contactId })
  if (gate.ok) return { gate }
  if (gate.status === 503) throw new Error(`un1t.online gate unreadable: ${gate.error}`)
  if (gate.status === 404) return { stop: notFound('Contact not found.') }
  return { stop: refused(gate.error) }
}

async function settingsSafe(run) {
  try {
    return await run()
  } catch (err) {
    if (err instanceof Un1tSettingsReadError) throw new Error(UN1T_STAFF_COPY.settingsUnreadable)
    throw err
  }
}

async function un1tBook(db, user, { locationId, contactId, klass }) {
  const g = await un1tGate(db, user, { locationId, contactId })
  if (g.stop) return g.stop
  if (!(await claimMemberBooking(db, contactId))) {
    return refused('Another booking for this member is in progress. Try again in a few seconds.')
  }
  const r = await settingsSafe(() => bookingOpsFor('un1t_online').book({ db }, {
    locationId, contactId, un1tUserId: g.gate.un1tUserId, eventId: klass.eventId, origin: 'staff', actor: { id: user.id },
  }))
  return fromStaffAnswer(r, 'book', 'Check the class roster before trying again.')
}

/**
 * Would the studio's fee rules apply a late fee or a lost credit to this
 * cancel? Reads only (src/lib/class-fees-quote.js), with un1t.online's own
 * cancellation window read live. Never charges, waives or changes anything.
 * @returns {Promise<{ applies: boolean, penalty?: string, amount_cents?: number } | { unreadable: true }>}
 */
export async function staffLateCancelNote(db, args, { writerFactory = createUn1tWriter, quote = lateCancelQuote } = {}) {
  try {
    const writer = await writerFactory(db, args.locationId)
    const q = await quote(db, {
      ...args,
      readWindowHours: async () => {
        const s = await writer.read(`/studios/${encodeURIComponent(writer.studioId)}`)
        const h = Number(s?.default_cancelation_window_hours)
        return Number.isFinite(h) && h > 0 ? h : null
      },
    })
    // No answer at all is not "no fee".
    if (!q) return { unreadable: true }
    if (!q.applies) return { applies: false }
    return { applies: true, penalty: q.penalty, ...(q.penalty === 'fee' ? { amount_cents: q.amountCents } : {}) }
  } catch {
    return { unreadable: true }
  }
}

async function un1tCancel(db, user, { locationId, contactId, klass, nowMs }) {
  const g = await un1tGate(db, user, { locationId, contactId })
  if (g.stop) return g.stop
  const found = await findUn1tStaffBooking(db, { locationId, un1tUserId: g.gate.un1tUserId, eventId: klass.eventId })
  if (!found.ok) throw new Error('un1t_bookings could not be read')
  if (!found.booking) {
    return notFound('This member has no booking for that class in the CRM\'s records. One made in the member\'s app in the last 15 minutes may not show yet.')
  }
  const bookingId = found.booking.un1t_id
  const r = await settingsSafe(() => bookingOpsFor('un1t_online').cancel({ db }, {
    locationId, contactId, un1tUserId: g.gate.un1tUserId, bookingId, origin: 'staff', actor: { id: user.id },
  }))
  const out = fromStaffAnswer(r, 'cancel', 'Check the class roster before trying again.')
  if (out.outcome !== 'done') return out
  // The studio's own fee rules decide; this only says what they will do.
  const note = await staffLateCancelNote(db, {
    locationId, un1tUserId: g.gate.un1tUserId, contactId, bookingId, eventId: klass.eventId,
    startsAt: klass.starts_at, creditCharged: found.booking.credit_charged === true, nowMs,
  })
  return { ...out, late_cancel: note }
}

async function un1tMove(db, user, { locationId, contactId, from, to, nowMs }) {
  const g = await un1tGate(db, user, { locationId, contactId })
  if (g.stop) return g.stop
  const found = await findUn1tStaffBooking(db, { locationId, un1tUserId: g.gate.un1tUserId, eventId: from.eventId })
  if (!found.ok) throw new Error('un1t_bookings could not be read')
  if (!found.booking) return notFound('This member has no booking for the class to move from.')
  const target = await un1tMoveTargetAvailable(db, { locationId, eventId: to.eventId, nowMs })
  if (!target.ok) throw new Error('un1t_events could not be read')
  if (!target.found) return refused(UN1T_STAFF_COPY.moveTargetUnavailable)
  const r = await settingsSafe(() => bookingOpsFor('un1t_online').move({ db }, {
    locationId, contactId, un1tUserId: g.gate.un1tUserId, bookingId: found.booking.un1t_id,
    eventId: to.eventId, fromEventId: found.booking.event_id ?? null, origin: 'staff', actor: { id: user.id },
  }))
  return fromStaffAnswer(r, 'move', UNKNOWN_MOVE)
}

// ── what the tools call ───────────────────────────────────────────────────

/** Book the contact into the class, on the class's own platform. */
export function staffBookClass(db, user, args) {
  return args.klass.platform === 'un1t_online' ? un1tBook(db, user, args) : glofoxBook(db, args)
}

/** Cancel the contact's booking for the class. */
export function staffCancelClass(db, user, args) {
  return args.klass.platform === 'un1t_online' ? un1tCancel(db, user, args) : glofoxCancel(db, args)
}

/** Move the contact's booking from one class to another. un1t.online only. */
export async function staffMoveClass(db, user, args) {
  if (!bookingOpsFor(args.from.platform).canMove || args.to.platform !== args.from.platform) {
    return refused('A booking cannot be moved in one step at this studio. Cancel the one class and book the other, each when the user asks for it.')
  }
  return un1tMove(db, user, args)
}
