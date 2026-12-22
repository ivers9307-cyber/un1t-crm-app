// AGENT-HANDS.1 — the customer agent's booking tools. Two flows:
//
//   CLASSES (verified, Glofox-linked members only): list upcoming
//   classes + book one. Booking executes via the live-probed
//   createBooking helper — Glofox enforces capacity / double-booking /
//   waitlists server-side and its message_code is relayed VERBATIM,
//   so the agent can never overbook. Mode comes from
//   settings.customer_agent.booking_mode: 'auto' (default — Richard's
//   2026-06-12 call: autonomous from day one) executes immediately;
//   'draft' queues a pending agent_membership_requests row for a
//   one-tap staff approval that executes it. EVERY booking attempt —
//   auto or draft, success or failure — writes an
//   agent_membership_requests row BEFORE the Glofox call and finalises
//   it after, so a crash mid-call leaves a visible 'pending' intent row
//   rather than an untracked booking (MIA-REVIEW.3).
//
//   CONSULTATIONS (leads — no verification needed, this is the point):
//   list available slots + book one. Reuses the public booking
//   widget's exact machinery: computeAvailableSlots (extracted from
//   the slots route) + the same bookings-table insert shape as
//   /api/public/book, so the DB trigger creates/matches the contact
//   and the standard confirmation email/SMS + sequence triggers fire.
//
// Pure helpers are unit-tested in booking-tools.test.js; the executor
// does the IO and never throws (mirrors executeAccountTool).

import { bookingOpsFor } from '@/lib/booking-ops'
import {
  linkedAccountsForContact, corroborated, findBookingAcrossAccounts, hasBookableMembership,
  electWriteAccount, fanUpcomingBookings, summariseBookingFan, directSiblingRows, reusableSibling, chunkIds,
} from '@/lib/person-accounts'
import { DEFAULT_BOOKING_ISSUE_HANDOFF_TEXT } from './notify'
import { notifyAgentApprovalRequest } from './approval-notify'
import { classDayMark, formatClassTime, turnNowMs } from './dublin-format'
import { bookingEventId, classFields, classFromBookings, readGlofoxClass, suppliedTimeDisagrees } from './class-readback'
import { addRebookOptions } from './rebook-options'
import { DEFAULT_TZ, zonedWallClockToInstant } from '@/lib/location-time'
import { logError, logWarn } from '@/lib/log'
import { freshCutoff, onlyFreshEvents } from '@/lib/un1t-online-freshness'
import { refuseToolForTurn, TOOL_NOT_AT_THIS_STUDIO } from './tool-capability'
import { UN1T_ID_PREFIX, parseAgentId } from './studio-ids'
import { createBooking } from '@/lib/bookings-write'
import { renderMiaCopy } from './mia-copy'
import { NOTE_AUTHOR } from '@/lib/note-author'

// REGISTRYREAD.1b — what Mia is told when the auto lane has no usable Glofox
// credentials. A failed settings READ (creds.readError) is a blip, not "this
// studio has no booking system": tell the model the difference so it never
// says booking isn't offered here. Both answers still hand off to the team;
// only the reason the model is given changes.
//
// W1.M3b — source-aware. `sourceState` is membershipSourceState() for the
// conversation's studio: 'none' means the studio has chosen NO booking system
// (a lead-only gym), which is a fact the model may state; 'unconfigured' and
// 'unknown' are a chosen system that cannot answer right now, which is the
// unavailable copy. Without a state (legacy callers) the old answers stand.
const BOOKING_SYSTEM_UNAVAILABLE = Object.freeze({
  error: 'booking_system_unavailable',
  message: 'The booking system could not be reached just now. Offer to hand off to the team. Do not say the studio does not take bookings.',
})
export function noBookingSystemAnswer(creds, sourceState = null) {
  if (creds?.readError) return { ...BOOKING_SYSTEM_UNAVAILABLE }
  const state = sourceState?.state
  if (state === 'none') {
    return { error: 'no_booking_system', message: 'This studio has no class booking system connected — hand off to the team.' }
  }
  if (state === 'unconfigured' || state === 'unknown') return { ...BOOKING_SYSTEM_UNAVAILABLE }
  return { error: 'no_booking_system', message: 'Class booking is not connected at this studio — hand off to the team.' }
}

// The studio's membership-source state, read only on the no-credentials path
// (lazy import: the seam pulls @/lib/glofox and the connection registry).
async function bookingSourceState(db, locationId) {
  const { membershipSourceState } = await import('@/lib/membership/source')
  return membershipSourceState(db, locationId)
}

// ── Anthropic tool definitions ──────────────────────────────────────
export const BOOKING_TOOLS = [
  {
    name: 'list_upcoming_classes',
    description:
      "List the studio's upcoming classes over the next few days (name and time) so a " +
      'VERIFIED member can pick one to book. Only works after verify_identity has succeeded ' +
      'this conversation. Use when a member asks "what classes are on", "can I book a class", ' +
      '"what\'s available tomorrow". Classes carry full and limited flags, never a count — ' +
      'never tell the customer how many spaces are left. Offer an alternative to a full class.',
    input_schema: {
      type: 'object',
      properties: {
        days: {
          type: 'number',
          description:
            'How many days ahead to look (1-7). Default 7 — the full visible week. NEVER ask ' +
            'the customer how far ahead to look; infer it from their request (a named day like ' +
            '"Friday" is always within 7).',
        },
      },
    },
  },
  {
    name: 'book_class',
    description:
      'Book the VERIFIED member into a class from list_upcoming_classes. CRITICAL: before ' +
      'calling this, restate the exact class name and day/time back to the customer and get a ' +
      'clear yes — never book on an ambiguous message. Pass the event_id from ' +
      'list_upcoming_classes plus the class name and time you confirmed. If the studio is set ' +
      'to review bookings first, tell the customer the team will confirm shortly; otherwise ' +
      'relay the result honestly (booked, class full, already booked).',
    input_schema: {
      type: 'object',
      properties: {
        event_id: { type: 'string', description: 'The 24-hex Glofox event id from list_upcoming_classes.' },
        class_name: { type: 'string', description: 'The class name you confirmed with the customer.' },
        class_time: { type: 'string', description: 'The class date/time you confirmed, as shown in the list.' },
        starts_at: { type: 'string', description: 'The starts_at value for the chosen class, copied EXACTLY from list_upcoming_classes. Never invent or reformat it.' },
      },
      required: ['event_id'],
    },
  },
  {
    name: 'list_consultation_slots',
    description:
      'List available consultation (intro session) slots for a given date — for NEW or ' +
      'prospective customers; no identity verification needed. Use when someone asks to come ' +
      'in, try a class, book a consultation or intro. Returns the bookable times for that ' +
      'date; if none, try the next day. Dates are YYYY-MM-DD. Work the date out from Today in ' +
      'Context, then check the returned day_label is the day the customer asked for. Each slot ' +
      'has a label (weekday, date and time, e.g. "Fri 23 Oct, 11:00") and a slot_id: offer ' +
      'times with the day exactly as the label gives it, and book with that slot_id.',
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'The date to check, YYYY-MM-DD.' },
      },
      required: ['date'],
    },
  },
  {
    name: 'book_consultation',
    description:
      'Book a consultation slot from list_consultation_slots. If the studio already has this ' +
      "person's name and email on file (Context says their identity is known, or you already " +
      'know it from earlier in the chat), do NOT ask again — leave name/email out and the ' +
      'booking uses the details on file. Only ask a brand-new person we know nothing about for ' +
      'their name and email (a phone number too if it flows naturally). CRITICAL either way: ' +
      'restate the slot by its label (day, date and time) and get a clear yes before calling. ' +
      'Pass the slot_id from list_consultation_slots and the label you confirmed. Only a slot ' +
      'on a day list_consultation_slots returned in this conversation can be booked; if the ' +
      'listing was in an earlier message, list that same date again for its slot_id. Never ' +
      'work a date out from a weekday name. If the booking is refused, relay the reason the ' +
      'result gives and nothing else. They will receive a confirmation automatically.',
    input_schema: {
      type: 'object',
      properties: {
        slot_id: { type: 'string', description: 'The slot_id of the chosen slot, copied exactly from list_consultation_slots.' },
        confirmed_label: { type: 'string', description: 'The slot as you confirmed it with the customer, e.g. "Fri 23 Oct, 11:00".' },
        name: { type: 'string', description: "The customer's full name. Omit if already on file — do not re-ask a known person." },
        email: { type: 'string', description: "The customer's email address. Omit if already on file — do not re-ask a known person." },
        phone: { type: 'string', description: 'Phone number if given.' },
      },
      // MIACONSULT.1 — the slot_id replaced date + start_time (the executor
      // still accepts that pair, judged the same way); both required, so the
      // optional-parameter count is unchanged (tool-schemas.test.js ceiling).
      required: ['slot_id', 'confirmed_label'],
    },
  },
  {
    name: 'list_my_upcoming_bookings',
    description:
      "List the VERIFIED member's own upcoming class bookings (class, day/time, booking id) " +
      'straight from the booking system. Use when a member asks what they are booked into, or ' +
      'before cancelling/rescheduling so you have the booking_id. Only works after identity is ' +
      'verified.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'cancel_class_booking',
    description:
      "Cancel one of the VERIFIED member's upcoming bookings from list_my_upcoming_bookings. " +
      'CRITICAL: restate the exact class and day/time and get a clear yes before calling — ' +
      'never cancel on an ambiguous message. The studio may have a no-late-cancellation rule; ' +
      'if the system refuses, relay its reason honestly. For a RESCHEDULE: confirm BOTH the ' +
      'cancellation and the new class with the customer first, then cancel and book the new one.',
    input_schema: {
      type: 'object',
      properties: {
        booking_id: { type: 'string', description: 'The 24-hex booking id from list_my_upcoming_bookings.' },
        class_name: { type: 'string', description: 'The class name you confirmed with the customer.' },
        class_time: { type: 'string', description: 'The class date/time you confirmed, as shown in the list.' },
      },
      required: ['booking_id'],
    },
  },
  {
    name: 'save_lead_details',
    description:
      "Save what you've learned about the person you're talking to — their name, email, and " +
      'what they want from the studio (goal, preferred times, interest). Works for anyone, no ' +
      'verification needed. Call it once you naturally learn something new — never interrogate ' +
      'people for details. Existing contact details are never overwritten.',
    input_schema: {
      type: 'object',
      properties: {
        first_name: { type: 'string', description: 'First name, if they gave it.' },
        last_name: { type: 'string', description: 'Last name, if they gave it.' },
        email: { type: 'string', description: 'Email address, if they gave it.' },
        interest: { type: 'string', description: "What they're after — goal, classes of interest, timing. One or two sentences." },
      },
    },
  },
]

export const BOOKING_TOOL_NAMES = new Set(BOOKING_TOOLS.map(t => t.name))

// ── pure helpers ────────────────────────────────────────────────────

/** Class-booking autonomy mode from settings.customer_agent. */
export function bookingMode(settings) {
  return settings?.booking_mode === 'draft' ? 'draft' : 'auto'
}

const OBJECT_ID_RE = /^[0-9a-f]{24}$/i

// MIARESULT.1 — said with a done result whose class could not be read from
// the booking system: the name and time in it are the model's own.
export const NOT_READ_BACK_NOTE = 'The booking system confirmed this, but the class name and time in this result are the ones you passed in: they were not read back. Say only what you already confirmed with the customer, and add no detail.'

/**
 * MIARESULT.1 — the refusal when the id names a different class from the one
 * the model described. `done` is the word for what did not happen ('booked',
 * 'cancelled'), `idField` the input it must correct, `listTool` where the
 * right id comes from. Pure.
 */
export function classMismatchMessage(done, idField, klass, listTool) {
  const what = [klass?.class_name, klass?.class_time].filter(Boolean).join(' at ') || 'a different class'
  return `That ${idField} is ${what}, which is not the class time you passed, so nothing was ${done}. Check with the customer which class they mean, then call ${listTool} and pass the ${idField} and the time of that class exactly as listed.`
}

/** Server-side guards for book_class. Pure. */
export function classBookingGuard({ verifiedContactId, glofoxMemberId, eventId } = {}) {
  if (!verifiedContactId) {
    return { error: 'not_verified', message: 'Identity not verified yet. Call verify_identity first.' }
  }
  if (!glofoxMemberId) {
    return { error: 'not_linked', message: 'This member is not linked to the studio booking system — hand off to the team.' }
  }
  if (!OBJECT_ID_RE.test(String(eventId || ''))) {
    return { error: 'bad_event_id', message: 'event_id must be the 24-hex id from list_upcoming_classes.' }
  }
  return { ok: true }
}

// 60, not 20: the list is time-sorted, so a low cap silently truncates the
// FAR days — at ~8 classes/day a 20-row cap ends ~2.5 days out, which is how
// Mia told a customer "the schedule only goes up to Thursday" on a Monday
// (Dean, 2026-06-30). 60 rows covers 7 days of a full timetable.
const MAX_CLASS_LIST = 60
// MIACARE.1 — how far ahead a cancellation looks for the same class: the days
// list_upcoming_classes covers, so anything offered is something she can list.
const REBOOK_WINDOW_DAYS = 7

// MIA-REVIEW.3 — the formatter moved to ./dublin-format so account-tools
// (which can't import this module: it statically pulls @/lib/glofox) shares
// the exact same labelling (the studio's wall clock since TZ.5). Re-exported
// so booking-tools keeps exposing the one formatter.
export { formatClassTime }

// CAPACITY-SECRECY.1 — a class with this many spaces or fewer is "limited".
// Coarse on purpose: it lets Mia create honest urgency without ever handing
// the model a number it could relay.
const LIMITED_SPOTS_THRESHOLD = 3

/**
 * Shape a Glofox /2.0/events list for the agent: upcoming, public,
 * active classes, time-sorted, capped. Pure.
 *
 * CAPACITY-SECRECY.1 — availability is exposed as the `full` / `limited`
 * booleans ONLY. Customers must never be told how many spaces are left, and
 * the surest way to guarantee that is to never put the count in the model's
 * context (the prompt rule is the second line of defence). Operator surfaces
 * that legitimately need counts read Glofox directly, not through here.
 */
// TZ.5 — `zone` is the conversation location's (ctx.zone): the `time` label is
// that studio's wall clock.
export function shapeClassListForAgent(events, nowMs, limit = MAX_CLASS_LIST, zone = DEFAULT_TZ) {
  const nowSec = Math.floor(nowMs / 1000)
  const out = []
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== 'object') continue
    if (e.active === false || e.private === true) continue
    const startSec = Number(e.time_start)
    if (!Number.isFinite(startSec) || startSec <= nowSec) continue
    const size = Number(e.size) || 0
    const booked = Number(e.booked) || 0
    const spotsLeft = Math.max(0, size - booked)
    const full = size > 0 && spotsLeft === 0
    out.push({
      event_id: e._id || e.id || null,
      name: e.name || 'Class',
      start_sec: startSec,
      time: formatClassTime(startSec, zone),
      // MIA-BOARD.2 — machine-readable instant, relayed back via book_class so
      // the approval row is guardable against past-start execution. The
      // display `time` stays what the customer sees.
      starts_at: new Date(startSec * 1000).toISOString(),
      full,
      // MIATIME.1: today or tomorrow on the studio's calendar; absent after.
      ...classDayMark(startSec * 1000, nowMs, zone),
      ...(!full && size > 0 && spotsLeft <= LIMITED_SPOTS_THRESHOLD ? { limited: true } : {}),
    })
  }
  // Sort on the numeric instant — the wall-clock label doesn't sort lexically.
  out.sort((a, b) => a.start_sec - b.start_sec)
  return out.slice(0, limit).map(({ start_sec: _omitted, ...rest }) => rest)
}

// MIAORG.1 Task 5 — the timetable at an un1t.online studio (Hatch Street),
// from the rows the un1t-online-sync cron upserts (mig 726). Classes in the
// next UN1T_TIMETABLE_DAYS, earliest first, capped.
//
// Status filter: ONLY `status = 'scheduled'`. The sync stores the API's event
// status verbatim (un1t-online-map.js mapEvent, text(row.status)); the live
// table holds 'scheduled' (every upcoming row) and 'completed' (past), and the
// API spec names no other value. An allow-list keeps out cancelled, draft and
// hidden events, a null status, and any value un1t.online adds later, until
// someone decides it is a class customers may be told about.
//
// CAPACITY-SECRECY.1 — the payload is the class name and start time, nothing
// else: capacity, bookings_count, access_mode and raw are never selected, so
// they cannot reach the model.
//
// Cap (final review): Hatch Street runs ~59 classes in 14 days, so the old 40
// cut the end of the window and Mia could say a later day had nothing on. The
// cap is 100, and a list that reaches it says `truncated: true` (the tool
// description tells Mia the list then stops before the end of the window).
export const UN1T_TIMETABLE_DAYS = 14
export const UN1T_TIMETABLE_LIMIT = 100
export const UN1T_SCHEDULED_STATUS = 'scheduled'

/**
 * Shape un1t_events rows for the agent: `{ name, starts_at }` with starts_at
 * the studio's wall-clock label (formatClassTime, as the Glofox list's
 * `time`). Rows without a parseable start are dropped. MIATIME.1: with the
 * turn's clock (`nowMs`) a class today or tomorrow also carries `day`; with
 * no clock no row is marked. Pure.
 */
export function shapeUn1tClassesForAgent(rows, zone = DEFAULT_TZ, nowMs) {
  const out = []
  for (const r of Array.isArray(rows) ? rows : []) {
    const ms = Date.parse(r?.starts_at || '')
    if (!Number.isFinite(ms)) continue
    out.push({ name: String(r?.title || '').trim() || 'Class', starts_at: formatClassTime(Math.floor(ms / 1000), zone), ...classDayMark(ms, nowMs, zone) })
  }
  return out
}

/**
 * The timetable at one un1t.online studio. The no-booking block calls it with
 * defaults and gets `{ name, starts_at }` per class (two columns selected).
 * A `un1t_*` block passes `withEventIds` and gets `{ event_id, name, starts_at,
 * full }`: capacity and bookings_count are selected for that one case, only to
 * compute `full` inside the shaper, and are in no returned object, log or error.
 */
export async function listUn1tOnlineClasses(db, locationId, zone, nowMs = Date.now(), { withEventIds = false } = {}) {
  const fromIso = new Date(nowMs).toISOString()
  const toIso = new Date(nowMs + UN1T_TIMETABLE_DAYS * 86400_000).toISOString()
  try {
    // UN1TBOOK.19 — only classes the latest sync saw (freshCutoff; a stalled
    // sync keeps every row). An unreadable cutoff throws into the catch below:
    // the same hand-off as an unreadable timetable.
    const cutoffIso = await freshCutoff(db, 'un1t_events', locationId)
    const { data, error } = await onlyFreshEvents(db.from('un1t_events')
      .select(withEventIds ? 'un1t_id, title, starts_at, capacity, bookings_count' : 'title, starts_at')
      .eq('location_id', locationId)
      .eq('status', UN1T_SCHEDULED_STATUS)
      .gte('starts_at', fromIso)
      .lte('starts_at', toIso), cutoffIso)
      .order('starts_at', { ascending: true })
      .limit(UN1T_TIMETABLE_LIMIT)
    if (error) {
      logError('agent-timetable', 'un1t_events unreadable; Mia hands off for the timetable', { locationId, err: error })
      return noBookingSystemAnswer(null, { state: 'none' })
    }
    const rows = Array.isArray(data) ? data : []
    let classes
    if (withEventIds) {
      const { shapeUn1tTimetableForAgent } = await import('./un1t-tools')
      classes = shapeUn1tTimetableForAgent(rows, zone, nowMs)
    } else {
      classes = shapeUn1tClassesForAgent(rows, zone, nowMs)
    }
    // A full page means there may be more after the last class shown.
    return rows.length >= UN1T_TIMETABLE_LIMIT ? { classes, truncated: true } : { classes }
  } catch (err) {
    logError('agent-timetable', 'un1t_events read threw; Mia hands off for the timetable', { locationId, err })
    return noBookingSystemAnswer(null, { state: 'none' })
  }
}

const MAX_MEMBER_BOOKINGS = 10

/**
 * Shape a member's Glofox /2.0/bookings rows for the agent: future,
 * still-BOOKED rows with the booking id the cancel call needs, wall-clock
 * labels in the studio's zone (TZ.5), time-sorted, capped. Pure.
 */
export function shapeMemberBookingsForAgent(bookings, nowMs, limit = MAX_MEMBER_BOOKINGS, zone = DEFAULT_TZ) {
  const nowSec = Math.floor(nowMs / 1000)
  const out = []
  for (const b of Array.isArray(bookings) ? bookings : []) {
    if (!b || typeof b !== 'object') continue
    const status = typeof b.status === 'string' ? b.status.toUpperCase() : null
    if (status && status !== 'BOOKED') continue
    const startSec = Number(b.time_start)
    if (!Number.isFinite(startSec) || startSec <= nowSec) continue
    out.push({
      booking_id: b._id || null,
      class_name: b.event_name || b.model_name || 'Class',
      start_sec: startSec,
      time: formatClassTime(startSec, zone),
      ...classDayMark(startSec * 1000, nowMs, zone),
    })
  }
  out.sort((a, b) => a.start_sec - b.start_sec)
  return out.slice(0, limit).map(({ start_sec: _omitted, ...rest }) => rest)
}

/** Server-side guards for cancel_class_booking. Pure. */
export function cancelBookingGuard({ verifiedContactId, glofoxMemberId, bookingId } = {}) {
  if (!verifiedContactId) {
    return { error: 'not_verified', message: 'Identity not verified yet. Call verify_identity first.' }
  }
  if (!glofoxMemberId) {
    return { error: 'not_linked', message: 'This member is not linked to the studio booking system — hand off to the team.' }
  }
  if (!OBJECT_ID_RE.test(String(bookingId || ''))) {
    return { error: 'bad_booking_id', message: 'booking_id must be the 24-hex id from list_my_upcoming_bookings.' }
  }
  return { ok: true }
}

const MAX_NOTE_LEN = 500

/**
 * AGENT-LEADCAP.1 — fill-empty-only contact enrichment. Returns the
 * fields safe to write (never overwrites a non-empty value, validates
 * the email) plus the timeline note for the interest text. Pure.
 */
export function leadDetailsPatch(existing = {}, input = {}) {
  const patch = {}
  const empty = (v) => v == null || String(v).trim() === ''
  for (const field of ['first_name', 'last_name']) {
    const v = String(input?.[field] || '').trim()
    if (v && empty(existing?.[field])) patch[field] = v.slice(0, 80)
  }
  const emailIn = String(input?.email || '').trim().toLowerCase()
  if (emailIn && EMAIL_RE.test(emailIn) && empty(existing?.email)) patch.email = emailIn
  const interest = String(input?.interest || '').trim()
  const note = interest ? `[Mia] ${interest}`.slice(0, MAX_NOTE_LEN) : null
  return { patch, note }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/

/**
 * Resolve the consultation booker's identity: prefer what the model passed,
 * fall back to the details already on the linked contact, then the channel
 * name hint. Lets Mia book a KNOWN person without re-interrogating them for a
 * name/email the studio already holds (one known lead, 2026-07-06: a verified
 * contact was asked to re-type her own on-file email, then handed to a human).
 * Only a genuinely-new person with nothing on file still gets asked. Pure.
 */
export function resolveConsultationIdentity({ input = {}, contact = {}, nameHint = null } = {}) {
  const clean = (v) => String(v ?? '').trim()
  const inName = clean(input.name)
  const contactName = [clean(contact.first_name), clean(contact.last_name)].filter(Boolean).join(' ')
  const name = inName || contactName || clean(nameHint)
  const email = (clean(input.email) || clean(contact.email)).toLowerCase()
  const phone = clean(input.phone) || clean(contact.phone)
  return { name, email, phone: phone || null }
}

/** Input validation for book_consultation. Pure. */
export function consultationInputGuard({ name, email, date, start_time } = {}) {
  if (!String(name || '').trim()) {
    return { error: 'need_name', message: "Ask for the customer's full name first." }
  }
  if (!EMAIL_RE.test(String(email || '').trim())) {
    return { error: 'need_email', message: 'Ask for a valid email address — the confirmation goes there.' }
  }
  if (!DATE_RE.test(String(date || ''))) {
    return { error: 'bad_date', message: 'Pass the slot_id from list_consultation_slots (or date as YYYY-MM-DD).' }
  }
  if (!TIME_RE.test(String(start_time || ''))) {
    return { error: 'bad_time', message: 'start_time must be HH:MM from list_consultation_slots.' }
  }
  return { ok: true }
}

/** Find a slot by start time. Pure. */
export function findSlot(slots, startTime) {
  return (slots || []).find((s) => s.start === startTime) || null
}

// ── MIACONSULT.1: a consultation slot carries its own date ──────────
//
// Live 19 Oct 2026 (Hatch Street): Mia listed Fri 23 Oct, offered "Friday at
// 11am", and on the next turn booked 2026-10-24 (a Saturday) because she had
// worked the date out again from the word "Friday". A tool result does not
// survive into the next turn's history, so the date only lived in the model's
// head. Every slot now carries a studio-zoned label (weekday + day + month +
// time) and a slot_id, and book_consultation books only a slot on a date that
// list_consultation_slots returned in this conversation.

const SLOT_ID_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/

/** The slot_id of a consultation slot: its exact date + start pair. Pure. */
export function consultationSlotId(date, start) {
  return `${date}T${start}`
}

/** Parse a slot_id back to { date, start_time }, or null when malformed. Pure. */
export function parseConsultationSlotId(slotId) {
  const m = String(slotId || '').trim().match(SLOT_ID_RE)
  return m ? { date: m[1], start_time: m[2] } : null
}

/**
 * The label the model relays for a consultation slot, e.g. "Fri 23 Oct, 11:00":
 * the studio's wall clock rendered by the agent's one class-time formatter, so
 * a consultation and a class read the same way. The weekday comes from the
 * date itself; the zone round trip keeps the wall clock on both sides of a
 * DST change. Pure.
 */
export function consultationSlotLabel(date, start, zone = DEFAULT_TZ) {
  const ms = zonedWallClockToInstant(date, start, zone)
  if (ms == null) return null
  return formatClassTime(Math.floor(ms / 1000), zone)
}

/** The day part of a slot label, e.g. "Fri 23 Oct". Pure. */
export function consultationDayLabel(date, zone = DEFAULT_TZ) {
  const label = consultationSlotLabel(date, '12:00', zone)
  return label ? label.split(',')[0] : null
}

const WEEKDAY_RE = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i
// A day of the month: 1-2 digits, an optional ordinal suffix, and not part of
// a time ("11:00", "11am", "11.30").
const DAY_OF_MONTH_RE = /(?<![\d:.])(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:[:.]\d|am\b|pm\b))/i

/**
 * Does the label the model confirmed with the customer name a different day
 * than the slot it is booking? Compares the weekday and the day of the month
 * when the confirmed label carries them; a label with neither cannot
 * disagree. Pure.
 */
export function confirmedLabelMismatch(confirmedLabel, slotLabel) {
  const said = String(confirmedLabel || '')
  const truth = String(slotLabel || '')
  if (!said.trim() || !truth) return false
  const saidDay = said.match(WEEKDAY_RE)
  const truthDay = truth.match(WEEKDAY_RE)
  if (saidDay && truthDay && saidDay[1].toLowerCase() !== truthDay[1].toLowerCase()) return true
  const saidDate = said.match(DAY_OF_MONTH_RE)
  const truthDate = truth.match(DAY_OF_MONTH_RE)
  if (saidDate && truthDate && Number(saidDate[1]) !== Number(truthDate[1])) return true
  return false
}

// How far back an earlier turn's listing still counts.
const LISTED_LOOKBACK_DAYS = 14
const LISTED_LOOKBACK_ROWS = 50
const LISTED_DATE_IN_INPUT_RE = /"date"\s*:\s*"(\d{4}-\d{2}-\d{2})"/

/**
 * The dates list_consultation_slots returned in this conversation: this
 * turn's (ctx.consultationDatesListed, filled by the list tool) plus earlier
 * turns', read from the agent_decisions trace (each row's meta.tools records
 * the call and its input). An unreadable trace leaves only this turn's dates,
 * so the book tool refuses and Mia lists the day again: never a booking on an
 * unoffered date. `known` is false when the caller gave no way to know
 * (no conversation and no turn set): nothing to check against.
 */
async function consultationDatesListed(db, ctx, nowMs = Date.now()) {
  const dates = new Set(ctx.consultationDatesListed || [])
  if (!ctx.conversationId) return { dates, known: !!ctx.consultationDatesListed }
  try {
    let q = db.from('agent_decisions')
      .select('meta')
      .eq('conversation_id', ctx.conversationId)
    if (ctx.channel) q = q.eq('channel', ctx.channel)
    const { data, error } = await q
      .gte('created_at', new Date(nowMs - LISTED_LOOKBACK_DAYS * 86400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(LISTED_LOOKBACK_ROWS)
    if (error) {
      logWarn('agent-consultation', 'earlier slot listings unreadable; only this turn counts', { conversationId: ctx.conversationId, err: error })
      return { dates, known: true }
    }
    for (const row of Array.isArray(data) ? data : []) {
      for (const t of Array.isArray(row?.meta?.tools) ? row.meta.tools : []) {
        if (t?.name !== 'list_consultation_slots') continue
        const m = String(t.input || '').match(LISTED_DATE_IN_INPUT_RE)
        if (m) dates.add(m[1])
      }
    }
  } catch (err) {
    logWarn('agent-consultation', 'earlier slot listings read threw; only this turn counts', { conversationId: ctx.conversationId, err })
  }
  return { dates, known: true }
}

// A refused consultation booking: the precise reason, the slot as it really
// is, and what Mia may say. booked:false so nothing reads it as a success.
function consultationRefusal(reason, message, extra = {}) {
  return { booked: false, error: reason, reason, ...extra, message }
}

// The zone a consultation type's slots are written in (its studio's). A failed
// zone read is a refusal to the model, never a guessed clock.
const CONSULTATION_ZONE_UNREADABLE = Object.freeze({
  error: 'availability_unreadable',
  message: 'Consultation times could not be checked just now. Do not offer or confirm a time. Offer to hand off to the team.',
})
async function consultationZone(db, eventType) {
  const { eventTypeZone } = await import('@/lib/booking-slots')
  try {
    return await eventTypeZone(db, eventType)
  } catch (err) {
    logWarn('agent-consultation', 'consultation studio zone unreadable', { locationId: eventType?.location_id, errClass: err?.name })
    return null
  }
}

// ── IO helpers ──────────────────────────────────────────────────────

// Resolve the location's consultation booking type: the explicit
// settings.customer_agent.consultation_event_type_id wins; otherwise
// the first active event type whose name mentions consult/intro/taster.
//
// MIAORG.1 Task 5 — the pinned type must be THIS studio's. A pinned id whose
// event type belongs to another studio (a Stillorgan id pinned at Hatch, say)
// is ignored and discovery runs, so Mia never offers or books another
// studio's consultation slots.
export async function resolveConsultationEventType(db, locationId, settings) {
  const cols = 'id, name, slug, duration_minutes, buffer_minutes, availability, max_advance_days, location_id'
  if (settings?.consultation_event_type_id) {
    const { data } = await db.from('event_types')
      .select(cols)
      .eq('id', settings.consultation_event_type_id)
      .eq('active', true)
      .maybeSingle()
    if (data && data.location_id === locationId) return data
  }
  const { data: candidates } = await db.from('event_types')
    .select(cols)
    .eq('location_id', locationId)
    .eq('active', true)
    .or('name.ilike.%consult%,name.ilike.%intro%,name.ilike.%taster%')
    .order('created_at', { ascending: true })
    .limit(1)
  return candidates?.[0] || null
}

// Audit-trail writer — every agent booking action lands in the same
// queue/audit table the pause/cancel requests use (mig 258 extended
// kind + status). Best-effort: an audit hiccup never blocks the
// customer-facing outcome.
//
// MIA-REVIEW.3 — auto mode now writes the INTENT row (status 'pending',
// details.stage 'executing') BEFORE the Glofox call and finalises it after,
// the way the draft path already did. Writing only afterwards meant a crash
// or timeout between the Glofox call and the log left a real booking /
// cancellation with no audit row at all, so the trail could never be treated
// as complete for reconciliation. A row left behind by a crash stays
// 'pending' and surfaces in the approvals queue, where approving it re-runs
// the action (Glofox is the arbiter of double-booking).
//
// PERSON-ACCT.7 — `contactId` overrides which contact the row is filed
// against. book_class elects ONE of a person's linked accounts for the write,
// and the approval executor re-runs the action against row.contact_id's
// account, so a row filed against the anchor while the booking was elected to
// a sibling would execute on the wrong account. Every booking-shaped row this
// module files names the contact whose account the write belongs to.
async function logBookingRequest(db, ctx, { kind, status, details, customerNote = null, contactId = null }) {
  try {
    const { data, error } = await db.from('agent_membership_requests').insert({
      location_id: ctx.locationId,
      contact_id: contactId || ctx.verifiedContactId || ctx.contactId || null,
      kind,
      channel: ctx.channel || null,
      conversation_id: ctx.conversationId || null,
      details,
      customer_note: customerNote,
      status,
    }).select('id').single()
    // supabase-js resolves PostgREST errors instead of throwing — without
    // this check a rejected insert is a silent no-row (MIA-BOOK.1).
    if (error) console.error(`[agent][booking] audit insert failed (${kind}): ${error.message}`)
    return data?.id || null
  } catch (e) {
    console.warn(`[agent][booking] audit insert failed: ${e?.message || e}`)
    return null
  }
}

// Close out the intent row written before the side effect. Falls back to a
// fresh insert when the pre-write failed (or returned no id), so the outcome
// is always recorded somewhere. Best-effort, same as the writer above — but
// a failure here is now LOUD, because it means a real Glofox action has no
// complete audit row.
async function finalizeBookingRequest(db, ctx, requestId, { kind, status, details }) {
  if (!requestId) {
    await logBookingRequest(db, ctx, { kind, status, details })
    return
  }
  try {
    const { error } = await db.from('agent_membership_requests')
      .update({ status, details, updated_at: new Date().toISOString() })
      .eq('id', requestId)
    if (error) {
      console.error(`[agent][booking] audit finalise failed (${kind} ${requestId}): ${error.message}`)
    }
  } catch (e) {
    console.error(`[agent][booking] audit finalise threw (${kind} ${requestId}): ${e?.message || e}`)
  }
}

// MIA-BOOK.1 — routing for a rejected booking. Codes staff cannot fix (the
// class itself is gone or full) stay in-chat as an honest reply + an
// alternative; everything else — credits, membership, UNKNOWN codes —
// becomes a pending approval a human resolves (fail safe: a spurious card
// beats a false "you're booked"). Grow this set as real codes appear in
// agent_membership_requests.details.result.message_code.
const CUSTOMER_ANSWERABLE_CODES = new Set(['EVENT_HAS_BEEN_CANCELLED', 'EVENT_FULL'])
export function bookingRejectionRoute(messageCode) {
  return CUSTOMER_ANSWERABLE_CODES.has(messageCode) ? 'reply' : 'approval'
}

// One pending approval per (PERSON, event): a retried tool call must not
// double-card staff. Best-effort — on lookup failure we'd rather risk a
// duplicate card than lose the fallback entirely.
//
// PERSON-ACCT.7 deduped against the contact the row would be FILED against
// (the elected account) rather than the anchor. PERSON-ACCT.9 widens that to
// the whole PERSON: one human holds 2-3 contacts rows, so a card already
// sitting on a sibling — filed by an earlier turn that elected a different
// account, or by the /start funnel — is a duplicate of this one even though
// no single contact_id matches. `personIds` carries the group plus the direct
// siblings the REUSE rule accepts (never a phone-only match — that may be a
// partner, see reusableSibling); the elected/anchor id is always included.
// Chunked at ≤150 per `.in()` (PostgREST URL length).
//
// ACCEPTED LIMITATION: still SELECT-then-INSERT with no DB constraint behind
// it (no unique index on (contact_id, kind, details->>event_id)), so two
// concurrent turns can both miss and both file. This shrinks the window; it
// does not close the race.
async function pendingBookingApprovalId(db, ctx, eventId, excludeId, contactId = null, personIds = null) {
  const ids = [...new Set([
    contactId || ctx.verifiedContactId || ctx.contactId,
    ...(Array.isArray(personIds) ? personIds : []),
  ].filter(Boolean))]
  if (!ids.length) return null
  try {
    for (const batch of chunkIds(ids)) {
      const { data } = await db.from('agent_membership_requests')
        .select('id')
        .in('contact_id', batch)
        .eq('kind', 'class_booking')
        .eq('status', 'pending')
        .contains('details', { event_id: eventId })
        .limit(5)
      const hit = (data || []).map((r) => r.id).find((id) => id && id !== excludeId)
      if (hit) return hit
    }
    return null
  } catch { return null }
}

// PERSON-ACCT.7 — live entitlement probe for ONE account, used both to
// verify a conflict before it costs a human's attention and to rescue a
// confirmed-empty election onto a sibling that still holds credits.
//
// The balance is the only per-account LIVE signal on this path, so it is
// paired with the CRM's membership flag: a genuine membership books with no
// credit records at all, and credits alone would demote every unlimited
// member. `readOk: false` is NOT a confident "no" — callers treat an
// unverifiable candidate as "not a live conflict" (which proceeds to a
// booking Glofox still arbitrates), never as "this account is empty".
async function probeAccountCredits(creds, account, fetchUserCreditsResult, computeCreditsRemaining) {
  try {
    const { ok, credits } = await fetchUserCreditsResult(creds, account.glofox_member_id)
    if (!ok) return { account, readOk: false, credits: null, entitled: false }
    const remaining = computeCreditsRemaining(credits)
    return {
      account,
      readOk: true,
      credits: remaining,
      entitled: remaining > 0 || hasBookableMembership(account),
    }
  } catch {
    return { account, readOk: false, credits: null, entitled: false }
  }
}

// Probe several accounts at once. allSettled, not all: one dead account must
// never lose the others' answers.
async function probeAccounts(creds, accounts, fetchUserCreditsResult, computeCreditsRemaining) {
  const settled = await Promise.allSettled(
    accounts.map((a) => probeAccountCredits(creds, a, fetchUserCreditsResult, computeCreditsRemaining)),
  )
  return settled.map((r, i) => (
    r.status === 'fulfilled' ? r.value : { account: accounts[i], readOk: false, credits: null, entitled: false }
  ))
}

/**
 * PERSON-ACCT.7 — the elected account is confirmed empty. Before anyone is
 * told "no credits", check the REST of this person's accounts LIVE:
 * contacts.trial_credits_remaining is a sync artefact, so a sibling can hold
 * credits the CRM-ranked election could not see.
 *
 * Eligibility mirrors electWriteAccount's rule 1 deliberately — corroborated
 * with the anchor (never a stranger's account), never classpass_payg (those
 * bookings are governed by ClassPass's own ledger). The id sort makes the
 * rescue a pure function of the account SET, not of fetch order.
 */
async function reelectSiblingWithCredits({
  creds, accounts, anchorRow, excludeMemberId, fetchUserCreditsResult, computeCreditsRemaining,
}) {
  const siblings = accounts
    .filter((a) => a && a.glofox_member_id && a.glofox_member_id !== excludeMemberId)
    .filter((a) => a.glofox_membership_status !== 'classpass_payg')
    .filter((a) => corroborated(anchorRow, a))
    .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
  if (!siblings.length) return null
  const probes = await probeAccounts(creds, siblings, fetchUserCreditsResult, computeCreditsRemaining)
  return probes.find((p) => p.entitled)?.account || null
}

// UN1TMOVE.1 — move_class_booking with a booking or class that is not
// un1t.online's: nothing is read or sent.
const MOVE_NOT_UN1T = Object.freeze({
  moved: false,
  error: 'not_a_un1t_booking',
  message: 'move_class_booking only moves a "un1t:" booking to a "un1t:" class at the same studio, so nothing was changed. For any other booking, confirm both halves with the customer, then cancel_class_booking and book_class.',
})

// MIAHATCH.2 — book_class / cancel_class_booking named a `un1t:` id. Only
// the dual block offers those tools beside un1t.online reads; there the
// member's un1t.online studio answers with its chat_booking_unavailable_text
// ({studio}, {link} = that studio's booking_url, from its own resolved
// settings). No answerable un1t.online studio: the not-at-this-studio refusal.
// MIAHATCH.5 — block 3b never reaches this: it books and cancels through
// un1t-booking.js (Tasks 16 and 17).
async function un1tChatBookingAnswer(toolName, ctx) {
  const studio = ctx?.turn?.block === 'un1t_read_dual'
    ? (ctx.turn.answerable || []).find((s) => s?.providerKey === 'un1t_online')
    : null
  if (!studio) return { ...TOOL_NOT_AT_THIS_STUDIO }
  let settings = null
  try {
    settings = typeof ctx.actionStudio === 'function' ? await ctx.actionStudio(studio.locationId) : null
  } catch { settings = null }
  if (!settings && studio.locationId === ctx.locationId) settings = ctx.settings || null
  const text = renderMiaCopy('chat_booking_unavailable_text', settings, { studio: studio.name, link: settings?.booking_url || null })
  // MIAFLOW.1 — where this turn offers the thread studio's booking form
  // (booking-flow.js), a booking there points to it before the link.
  const bookingForm = toolName === 'book_class' && ctx?.bookingFlow?.offered === true && studio.locationId === ctx.locationId
    ? { booking_form: 'Call send_booking_flow to send the booking form into the chat instead of sending this text.' }
    : {}
  return toolName === 'book_class'
    ? { booked: false, chat_booking_unavailable: true, text, ...bookingForm }
    : { cancelled: false, chat_booking_unavailable: true, text }
}

// MIAHATCH.5 — the answerable un1t.online studio a block 3b write acts at:
// the one whose mirror holds the `un1t:` id (`studioFor`), else the first.
// null when the turn has none.
async function un1tActionStudio(db, ctx, rawId, studioFor) {
  const un1tStudios = (ctx?.turn?.answerable || []).filter((s) => s?.providerKey === 'un1t_online')
  if (!un1tStudios.length) return null
  const parsed = parseAgentId(rawId)
  const held = parsed?.provider === 'un1t_online' ? await studioFor(db, un1tStudios, parsed.id) : null
  return held || un1tStudios[0]
}

// ── executor (IO) ───────────────────────────────────────────────────
// ctx: { db, conversationId, conversationsTable, contactId,
//        verifiedContactId, locationId, channel, nameHint, settings }
export async function executeBookingTool(toolName, input, ctx) {
  const { db, locationId, verifiedContactId, settings } = ctx

  // MIAORG.1 Task 5 — defence in depth: a booking-system tool at a studio
  // whose source takes no bookings is refused before any read or Glofox call.
  const refused = refuseToolForTurn(toolName, ctx)
  if (refused) return refused

  // MIAHATCH.5 Task 17 — request_refund is offered in block 3b only (refused
  // above everywhere else): a record-only refund card at the un1t.online
  // studio (un1t-booking.js, loaded lazily). Nothing is refunded and
  // un1t.online is not called.
  if (toolName === 'request_refund') {
    if (ctx?.turn?.block !== 'un1t_full') return { ...TOOL_NOT_AT_THIS_STUDIO }
    const { requestRefund, un1tStudioForBooking } = await import('./un1t-booking')
    const studio = await un1tActionStudio(db, ctx, input?.booking_id, un1tStudioForBooking)
    return studio ? requestRefund(ctx, input, studio) : { ...TOOL_NOT_AT_THIS_STUDIO }
  }

  // UN1TMOVE.1 — move_class_booking is offered in block 3b only (refused above
  // everywhere else): ONE D moveBooking at the un1t.online studio that holds
  // the booking (un1t-booking.js, loaded lazily). Both ids must be `un1t:`; a
  // Glofox booking reschedules as cancel then book, so anything else is
  // refused before any read.
  if (toolName === 'move_class_booking') {
    if (ctx?.turn?.block !== 'un1t_full') return { ...TOOL_NOT_AT_THIS_STUDIO }
    const ids = [input?.booking_id, input?.event_id]
    if (!ids.every((v) => typeof v === 'string' && v.startsWith(UN1T_ID_PREFIX))) return { ...MOVE_NOT_UN1T }
    const { un1tMoveBooking, un1tStudioForBooking } = await import('./un1t-booking')
    const studio = await un1tActionStudio(db, ctx, input.booking_id, un1tStudioForBooking)
    return studio ? un1tMoveBooking(ctx, input, studio) : { ...TOOL_NOT_AT_THIS_STUDIO }
  }

  // MIAHATCH.2 — a `un1t:` event or booking id is a un1t.online class. Outside
  // block 3b chat booking there is not live (slice 1): in the dual block the answer is
  // the studio's operator-editable "not from chat yet" line with its booking
  // link; anywhere else (no un1t.online studio answerable for this sender, or
  // a block without one) it is no studio Mia answers for. Decided before any
  // read: a `un1t:` id never reaches Glofox.
  if (toolName === 'book_class' || toolName === 'cancel_class_booking') {
    // The prefix itself: a bare `un1t:` (no id after it) is still never a
    // Glofox id.
    const raw = toolName === 'book_class' ? input?.event_id : input?.booking_id
    if (typeof raw === 'string' && raw.startsWith(UN1T_ID_PREFIX)) {
      // MIAHATCH.5 Tasks 16 and 17 — block 3b books and cancels at the
      // un1t.online studio through D's book and cancel (un1t-booking.js,
      // loaded lazily so no other turn imports the write side). Every other
      // block keeps the slice 1 answer.
      if (ctx?.turn?.block === 'un1t_full') {
        const { un1tBookClass, un1tCancelBooking, un1tStudioForEvent, un1tStudioForBooking } = await import('./un1t-booking')
        const isBook = toolName === 'book_class'
        const studio = await un1tActionStudio(db, ctx, raw, isBook ? un1tStudioForEvent : un1tStudioForBooking)
        if (!studio) return { ...TOOL_NOT_AT_THIS_STUDIO }
        return isBook ? un1tBookClass(ctx, input, studio) : un1tCancelBooking(ctx, input, studio)
      }
      return un1tChatBookingAnswer(toolName, ctx)
    }
  }

  // MIAHATCH.2 Task 6 — on a turn whose tool block reads un1t.online the
  // timetable comes from the answerable studios (event ids and `full`), not the
  // thread studio. A turn without one is untouched; the module loads lazily so
  // a Glofox turn never imports it. No verification: the timetable is public.
  if (toolName === 'list_upcoming_classes' && String(ctx.turn?.block || '').startsWith('un1t_')) {
    const { executeUn1tTimetable } = await import('./un1t-tools')
    return executeUn1tTimetable(input, ctx, ctx.turn.answerable)
  }

  if (toolName === 'list_upcoming_classes' && ctx.canBook === false) {
    // MIAORG.1 Task 5 — no Glofox here. un1t.online studios answer from their
    // synced un1t_events; any other no-booking studio has no timetable.
    if (ctx.membershipSourceKey !== 'un1t_online') return noBookingSystemAnswer(null, { state: 'none' })
    return listUn1tOnlineClasses(db, locationId, ctx.zone || DEFAULT_TZ, turnNowMs(ctx))
  }

  if (toolName === 'list_upcoming_classes') {
    if (!verifiedContactId) {
      return { error: 'not_verified', message: 'Identity not verified yet. Call verify_identity first.' }
    }
    const { glofoxCredentialsForLocation, missingGlofoxCredentialsForLocation, fetchUpcomingEvents } =
      await import('@/lib/glofox')
    const creds = await glofoxCredentialsForLocation(db, locationId)
    if (!creds || missingGlofoxCredentialsForLocation(creds).length) {
      return noBookingSystemAnswer(creds, await bookingSourceState(db, locationId))
    }
    const days = Math.min(7, Math.max(1, Number(input?.days) || 7))
    // MIATIME.1: one clock for the window, the "not started" cut and each
    // row's day: the turn's, which the prompt's "Time now" is rendered from.
    const nowMs = turnNowMs(ctx)
    const start = Math.floor(nowMs / 1000)
    const { ok, events } = await fetchUpcomingEvents(creds, { start, end: start + days * 86400, limit: 100 })
    if (!ok) return { error: 'list_failed', message: 'Could not load the timetable just now — offer to hand off.' }
    return { classes: shapeClassListForAgent(events, nowMs, MAX_CLASS_LIST, ctx.zone || DEFAULT_TZ) }
  }

  if (toolName === 'book_class') {
    // Re-read the verified contact's Glofox link server-side — never
    // trust the model for identity-adjacent state.
    let glofoxMemberId = null
    let membershipRow = null
    if (verifiedContactId) {
      const { data } = await db.from('contacts')
        .select('glofox_member_id, glofox_membership_status, glofox_membership_state')
        .eq('id', verifiedContactId)
        .maybeSingle()
      glofoxMemberId = data?.glofox_member_id || null
      membershipRow = data || null
    }
    const guard = classBookingGuard({ verifiedContactId, glofoxMemberId, eventId: input?.event_id })
    if (!guard.ok) return guard

    const mode = bookingMode(settings)
    // MIA-BOARD.2 — normalise the relayed instant; stamp only when it parses.
    // The list emits it and the schema says copy-exactly, so a missing or
    // junk value degrades to the legacy unguarded shape, never to a wrong
    // expiry.
    const relayedStartMs = Date.parse(input?.starts_at || '')

    const {
      glofoxCredentialsForLocation, missingGlofoxCredentialsForLocation,
      fetchUserBookingsResult, fetchUserCreditsResult, fetchUpcomingEvents,
    } = await import('@/lib/glofox')
    const { computeCreditsRemaining } = await import('@/lib/glofox-sync')
    const creds = await glofoxCredentialsForLocation(db, locationId)
    // Resolved here rather than returned on: draft mode has never needed
    // Glofox credentials and must keep drafting without them (the auto lane
    // below still answers noBookingSystemAnswer(creds)).
    const credsUsable = !!creds && missingGlofoxCredentialsForLocation(creds).length === 0

    // MIARESULT.1 — the class this event_id IS, read from the timetable. Every
    // answer below names it from that read; the name and time the model passed
    // are used only when the read gave nothing, and are then marked
    // `read_back: false`. When the model's own words positively name a
    // different day or time (suppliedTimeDisagrees), nothing is booked: it
    // confirmed one class with the customer and passed the id of another.
    // A timetable that cannot be read never blocks a booking.
    const nowMs = turnNowMs(ctx)
    const zone = ctx.zone || DEFAULT_TZ
    const listed = credsUsable
      ? await readGlofoxClass(fetchUpcomingEvents, creds, { eventId: input.event_id, relayedStartMs, nowMs })
      : { state: 'unreadable' }
    const held = listed.state === 'found' ? listed : null
    const klass = classFields(held, { suppliedName: input.class_name, suppliedTime: input.class_time, zone, nowMs })
    if (suppliedTimeDisagrees(held, { startsAt: input.starts_at, classTime: input.class_time }, zone)) {
      return { booked: false, error: 'class_mismatch', ...klass, message: classMismatchMessage('booked', 'event_id', klass, 'list_upcoming_classes') }
    }
    const bookedAnswer = () => ({ booked: true, ...klass, ...(held ? {} : { message: NOT_READ_BACK_NOTE }) })
    // The instant the approval row is guarded by: the class's own start when
    // it was read, else the relayed one (MIA-BOARD.2).
    const startsAtMs = held ? held.startSec * 1000 : relayedStartMs

    // PERSON-ACCT.7 — one person routinely holds 2-3 contacts rows, each
    // linked to a DIFFERENT Glofox account, and the conversation is attached
    // to whichever one the inbound number matched. Booking that one is how a
    // real member's booking lands on an empty account. Read the whole person,
    // then elect ONE account for the write. readFailed is never "this person
    // has no accounts": it falls back to the single account this conversation
    // is attached to, i.e. the pre-election behaviour.
    const linked = verifiedContactId
      ? await linkedAccountsForContact(db, verifiedContactId)
      : { readFailed: true, contacts: [], accounts: [] }
    const accounts = linked.readFailed ? [] : linked.accounts
    const anchorRow = linked.contacts.find((c) => c && c.id === verifiedContactId) || null

    // PERSON-ACCT.9 — every contact id that is THIS PERSON, for the approval
    // dedupe below: the person group, plus the rows a direct phone/email
    // search finds that the REUSE rule accepts (a contact created by a public
    // form minutes ago is in no group yet — the group only forms when
    // detection runs). Election inputs are deliberately unchanged: this widens
    // what counts as an existing card, not what may receive a booking.
    //
    // reusableSibling, NOT corroborated: a phone-only match may be the
    // customer's partner, and couples train together, so same-number +
    // same-class is exactly the collision. Suppressing this customer's card
    // because their partner already has one leaves a real request with no card
    // at all — a silent loss, against a duplicate card staff can dismiss.
    const direct = anchorRow ? await directSiblingRows(db, { anchorRow, locationId }) : { rows: [] }
    const personIds = [...new Set([
      verifiedContactId,
      ...linked.contacts.map((c) => c && c.id),
      ...direct.rows.filter((r) => reusableSibling(anchorRow, r)).map((r) => r.id),
    ].filter(Boolean))]

    let concernsMemberIds = []
    if (credsUsable && accounts.length) {
      const fan = summariseBookingFan(
        await fanUpcomingBookings(creds, accounts, fetchUserBookingsResult),
        input.event_id,
      )
      concernsMemberIds = fan.concernsMemberIds
      if (fan.alreadyBookedOn) {
        // Glofox dedupes per member id, so its own already-booked guard
        // CANNOT see a booking sitting on this person's other account: the
        // customer ends up in the class twice, paying twice on a credits
        // account. Answer exactly as interpretBookingResult's alreadyBooked
        // path already does — the member IS in the class. No audit row is
        // written on purpose: nothing was attempted, so there is no attempt
        // to record (the existing booking has its own history).
        //
        // An UNREADABLE account is not proof of absence, but it is not
        // grounds to refuse the booking either: proceeding leaves Glofox to
        // arbitrate the elected account, which is what happened before this
        // backstop existed.
        return bookedAnswer()
      }
    }

    const election = electWriteAccount({ accounts, anchorContactId: verifiedContactId, concernsMemberIds, locationId })
    // 'none' — no account is readable, or every one is classpass/
    // uncorroborated — keeps the pre-election lanes exactly as they were:
    // the contact this conversation is attached to (already guarded above for
    // not_linked, and still subject to the no_credits pre-flight below).
    const elected = election.outcome === 'elected' ? election.account : null
    let electedMemberId = elected?.glofox_member_id || glofoxMemberId
    let electedContactId = elected?.id || null
    let electedRow = elected || membershipRow

    const bookingDetails = (extra = {}) => ({
      event_id: input.event_id,
      class_name: klass.class_name,
      class_time: klass.class_time,
      ...(Number.isFinite(startsAtMs) ? { starts_at: new Date(startsAtMs).toISOString() } : {}),
      mode,
      // PERSON-ACCT.7 — every booking-shaped row names the account the write
      // ran (or will run) against. The approval executor refuses to execute a
      // row whose contact no longer carries this id (ACCOUNT_MISMATCH)
      // instead of booking a class on an account nobody chose.
      elected_glofox_member_id: electedMemberId,
      ...extra,
    })

    if (election.outcome === 'conflict') {
      // PERSON-ACCT.7 — two accounts tie at the top on what the CRM knows.
      // A CRM tie is not evidence of a LIVE tie (trial_credits_remaining is a
      // sync artefact and an account can have been closed in Glofox since),
      // and a card staff cannot act on is worse than no card. Verify against
      // Glofox first: only a tie that survives live verification is worth a
      // human's attention; anything less resolves itself here.
      const candidates = election.candidates
      const probes = await probeAccounts(creds, candidates, fetchUserCreditsResult, computeCreditsRemaining)
      const live = probes.filter((p) => p.entitled)

      if (live.length >= 2) {
        const top = candidates[0]
        electedMemberId = top.glofox_member_id
        electedContactId = top.id
        electedRow = top
        // The ambiguity is STRUCTURED data, never free text stuffed into
        // details.reason (which is a machine code on class_booking rows and
        // is read as one by whyFlagged and the approval cards).
        const candidateDetails = probes.map((p) => ({
          contact_id: p.account.id,
          glofox_member_id: p.account.glofox_member_id,
          name: p.account.name || null,
          membership_status: p.account.glofox_membership_status || null,
          // null = we could not read it. NEVER rendered as zero.
          credits: p.credits,
        }))
        const summary = [klass.class_name, klass.class_time, 'two live accounts — Mia would not guess']
          .filter(Boolean).join(' · ')
        let approvalId = await pendingBookingApprovalId(db, ctx, input.event_id, null, top.id, personIds)
        if (!approvalId) {
          approvalId = await logBookingRequest(db, ctx, {
            kind: 'class_booking', status: 'pending', contactId: top.id,
            details: bookingDetails({ reason: 'account_conflict', candidates: candidateDetails }),
          })
          if (approvalId) {
            await notifyAgentApprovalRequest(db, {
              requestId: approvalId, locationId, kind: 'class_booking', customerName: ctx.nameHint, summary,
            })
          }
        }
        return {
          booked: false,
          account_conflict: true,
          message: 'This customer has more than one account that could hold this booking, so nothing was booked. The team has been alerted and is taking over this conversation now — your reply will not be sent, so do not compose one.',
        }
      }

      // Fewer than two verified: elect the live one, or (nothing verified at
      // all — every read down) the top-ranked candidate. A broken pre-check
      // must never block a booking that would have worked.
      const fallback = live.length === 1 ? live[0].account : candidates[0]
      electedMemberId = fallback.glofox_member_id
      electedContactId = fallback.id
      electedRow = fallback
    }

    // MIA-CREDITS.1 — pre-flight the balance BEFORE drafting or executing.
    // Every historical agent booking failure was Glofox's
    // YOU_HAVE_NO_CREDITS_LEFT discovered at execute time; check first and,
    // when the account has nothing to book with, escalate to a human while
    // the customer is still in the conversation (Richard 2026-08-25: "I
    // want to avoid an opportunity of a potential customer being dropped").
    // Same gate as the funnel pipeline (AGENT-FUNNEL-CREDITS.1): credits > 0
    // or a CRM-synced active membership proceeds; an UNREADABLE balance also
    // proceeds — a broken pre-check must never block a booking that would
    // have worked (Glofox still arbitrates at execute time).
    // PERSON-ACCT.7 — run against THE ELECTED ACCOUNT, not the anchor.
    {
      let credits = null
      let readFailed = false
      if (!credsUsable) {
        readFailed = true // no usable Glofox here — the execute path answers noBookingSystemAnswer(creds)
      } else {
        try {
          // ok-aware read: a Glofox blip must NOT escalate every booking to
          // a human — only a confirmed-empty balance does.
          const { ok, credits: rows } = await fetchUserCreditsResult(creds, electedMemberId)
          if (!ok) readFailed = true
          else credits = computeCreditsRemaining(rows)
        } catch { readFailed = true }
      }
      // hasBookableMembership, NOT status === 'active' — that string never
      // occurs in contacts.glofox_membership_status (see person-accounts.js);
      // this exact check was dead code until PERSON-ACCT.3 fixed it here.
      const activeMembership = hasBookableMembership(electedRow)
      if (!readFailed && !(credits > 0) && !activeMembership) {
        // PERSON-ACCT.7 — the elected account has nothing, but this person
        // may have credits sitting on a sibling the CRM ranking could not
        // see. Re-elect to it rather than escalating a customer who is, in
        // fact, entitled to book.
        const rescue = credsUsable
          ? await reelectSiblingWithCredits({
            creds, accounts, anchorRow, excludeMemberId: electedMemberId,
            fetchUserCreditsResult, computeCreditsRemaining,
          })
          : null
        if (rescue) {
          electedMemberId = rescue.glofox_member_id
          electedContactId = rescue.id
          electedRow = rescue
        } else {
          // File the booking intent as a pending approval (deduped per
          // contact+event) so staff keep the one-tap grant-then-book flow the
          // approvals queue provides; the auto-reply loop sees no_credits on
          // this result and hands the THREAD off deterministically (script +
          // park + manager push) — the customer is never left with silence.
          let approvalId = await pendingBookingApprovalId(db, ctx, input.event_id, null, electedContactId, personIds)
          if (!approvalId) {
            approvalId = await logBookingRequest(db, ctx, {
              kind: 'class_booking', status: 'pending', contactId: electedContactId,
              details: bookingDetails({ reason: 'no_credits' }),
            })
            if (approvalId) {
              await notifyAgentApprovalRequest(db, {
                requestId: approvalId, locationId, kind: 'class_booking', customerName: ctx.nameHint,
                summary: [klass.class_name, klass.class_time, 'no credits — Mia escalated'].filter(Boolean).join(' · '),
              })
            }
          }
          return {
            booked: false,
            no_credits: true,
            message: 'The customer has no class credits and no active membership, so this booking cannot proceed. The team has been alerted and is taking over this conversation now — your reply will not be sent, so do not compose one.',
          }
        }
      }
    }

    if (mode === 'draft') {
      const draftId = await logBookingRequest(db, ctx, {
        kind: 'class_booking', status: 'pending', contactId: electedContactId, details: bookingDetails(),
      })
      await notifyAgentApprovalRequest(db, {
        requestId: draftId, locationId, kind: 'class_booking', customerName: ctx.nameHint,
        summary: [klass.class_name, klass.class_time].filter(Boolean).join(' · ') || 'class booking to confirm',
      })
      return {
        requested: true,
        message: 'Queued for the team to confirm — tell the customer they will hear back shortly. Never say it is booked yet.',
      }
    }

    if (!credsUsable) {
      return noBookingSystemAnswer(creds, await bookingSourceState(db, locationId))
    }
    // Intent BEFORE the side effect (see logBookingRequest).
    const auditId = await logBookingRequest(db, ctx, {
      kind: 'class_booking', status: 'pending', contactId: electedContactId,
      details: bookingDetails({ stage: 'executing' }),
    })
    // BOOKLAYER.1 — through the shared booking layer, which judges Glofox's
    // 200-with-a-failure-body (YOU_HAVE_NO_CREDITS_LEFT) and counts "already
    // booked" as done: the member IS in the class (e.g. staff booked them
    // manually before approving a fallback card).
    const booking = await bookingOpsFor('glofox').book({ creds }, { glofoxMemberId: electedMemberId, eventId: input.event_id })
    const result = booking.raw
    const success = booking.verdict === 'done'
    const bookingId = booking.id
    // Glofox's own code; a bare HTTP status is no code (the old judge's null).
    const messageCode = !success && booking.code && !String(booking.code).startsWith('status_') ? booking.code : null
    const resultDetails = { ok: success, status: result?.status, message_code: messageCode, glofox_booking_id: bookingId }
    if (success) {
      await finalizeBookingRequest(db, ctx, auditId, {
        kind: 'class_booking', status: 'actioned',
        details: bookingDetails({ result: resultDetails }),
      })
      return bookedAnswer()
    }
    if (bookingRejectionRoute(messageCode) === 'reply') {
      await finalizeBookingRequest(db, ctx, auditId, {
        kind: 'class_booking', status: 'failed',
        details: bookingDetails({ result: resultDetails }),
      })
      return {
        booked: false,
        reason: messageCode || 'BOOKING_FAILED',
        message: 'The booking did not go through — relay the reason honestly and offer an alternative or a handoff.',
      }
    }
    // MIA-BOOK.1 — account-shaped (or unknown) rejection: hand to a human.
    // The intent row becomes the approval card; approving re-runs the booking
    // after staff fix the account. Never tell the customer it's booked.
    const dupId = await pendingBookingApprovalId(db, ctx, input.event_id, auditId, electedContactId, personIds)
    const summary = `Glofox rejected this booking (${messageCode || `status_${result.status}`}). Fix the member's account (credits/membership), then Approve to retry the booking.`
    await finalizeBookingRequest(db, ctx, auditId, {
      kind: 'class_booking',
      status: dupId ? 'failed' : 'pending',
      details: bookingDetails({
        reason: dupId ? 'superseded_duplicate' : 'booking_rejected',
        ...(dupId ? { duplicate_of: dupId } : { summary }),
        result: resultDetails,
      }),
    })
    if (!dupId) {
      await notifyAgentApprovalRequest(db, {
        requestId: auditId, locationId, kind: 'class_booking', customerName: ctx.nameHint,
        summary,
      })
    }
    const handoffText = String(settings?.booking_issue_handoff_text || '').trim() || DEFAULT_BOOKING_ISSUE_HANDOFF_TEXT
    return {
      requested: true,
      booked: false,
      reason: messageCode || 'BOOKING_FAILED',
      message: `There is an account issue the team has been asked to fix before this booking can go through. Tell the customer, staying close to this wording: "${handoffText}". Never say the booking is confirmed.`,
    }
  }

  if (toolName === 'list_my_upcoming_bookings') {
    if (!verifiedContactId) {
      return { error: 'not_verified', message: 'Identity not verified yet. Call verify_identity first.' }
    }
    // MIAHATCH.2 — on a turn whose tool block reads un1t.online (ctx.turn.block
    // starts with `un1t_`) the list comes from the answerable studios. A turn
    // without one is untouched; the module loads lazily so a Glofox turn never
    // imports it.
    if (String(ctx.turn?.block || '').startsWith('un1t_')) {
      const { executeUn1tRead } = await import('./un1t-tools')
      return executeUn1tRead(toolName, input, ctx, ctx.turn.answerable)
    }
    // PERSON-ACCT.2 — one person routinely holds 2-3 `contacts` rows, each
    // linked to a DIFFERENT Glofox account, and the conversation is attached
    // to whichever one the inbound number matched. Reading that one account
    // is how Mia told a real member "you have no upcoming bookings" while the
    // booking sat on a sibling account. Read the whole person instead.
    const linked = await linkedAccountsForContact(db, verifiedContactId)
    const { glofoxCredentialsForLocation, missingGlofoxCredentialsForLocation, fetchUserBookingsResult } =
      await import('@/lib/glofox')

    let accounts
    if (linked.readFailed) {
      // Could not resolve the person at all — fall back to the one account
      // this conversation is attached to. Behaviourally identical to the
      // pre-PERSON-ACCT.2 lane (same row shape, same sort, same cap); it
      // just runs through the shared merge below. readFailed is never
      // "this person has no accounts".
      const { data: contact } = await db.from('contacts')
        .select('glofox_member_id')
        .eq('id', verifiedContactId)
        .maybeSingle()
      if (!contact?.glofox_member_id) {
        return { error: 'not_linked', message: 'This member is not linked to the studio booking system — hand off to the team.' }
      }
      accounts = [{ id: verifiedContactId, glofox_member_id: contact.glofox_member_id }]
    } else if (linked.accounts.length) {
      accounts = linked.accounts
    } else if (linked.contacts.length) {
      // Rows read fine and not one of them carries a Glofox link: the
      // existing not_linked lane is the honest answer.
      return { error: 'not_linked', message: 'This member is not linked to the studio booking system — hand off to the team.' }
    } else {
      // No error, but no rows either — nothing here justifies telling the
      // customer they are not linked, so answer with the honest uncertainty.
      return { error: 'list_failed', message: 'Could not load their bookings just now — offer to hand off.' }
    }

    const creds = await glofoxCredentialsForLocation(db, locationId)
    if (!creds || missingGlofoxCredentialsForLocation(creds).length) {
      return noBookingSystemAnswer(creds, await bookingSourceState(db, locationId))
    }
    // PERSON-ACCT.7 — the shared fan-out (windowDays:0 → upcoming only;
    // allSettled, so one dead account never loses the others' rows). book_class
    // and cancel_class_booking read the same helper, so the window, the cap and
    // what counts as an unreadable account cannot drift between them.
    const reads = await fanUpcomingBookings(creds, accounts, fetchUserBookingsResult)

    const nowMs = turnNowMs(ctx)
    // Shape ONE raw row at a time: same helper, same filtering (still-BOOKED,
    // still in the future, same studio-clock labels), but each shaped row keeps
    // the numeric start it came from — the shaper drops it, since it is not
    // part of the model's view, and the wall-clock label does not sort.
    //
    // The rows handed back carry NOTHING about which account they came from.
    // The whole tool result is JSON-stringified into the model's context, so
    // a per-row glofox_member_id would put internal account ids in front of
    // the model on every list turn for no gain: cancel_class_booking
    // re-locates ownership server-side (findBookingAcrossAccounts) and never
    // trusts the model for it.
    const merged = []
    let failedReads = 0
    reads.forEach((res) => {
      if (!res.ok) {
        failedReads += 1
        return
      }
      for (const raw of res.bookings) {
        const [shaped] = shapeMemberBookingsForAgent([raw], nowMs, MAX_MEMBER_BOOKINGS, ctx.zone || DEFAULT_TZ)
        if (!shaped) continue
        // No `|| 0` fallback: the shaper only emits a row whose time_start is
        // finite and in the future, so an unparseable start cannot reach here
        // — and a NaN sort key surfacing loudly beats one silently sorting a
        // junk row to the top of the customer's list.
        merged.push({ row: shaped, start: Number(raw.time_start) })
      }
    })

    // Stable sort on equal starts keeps account order, so the copy kept for a
    // booking visible on two accounts is the first one reported.
    merged.sort((a, b) => a.start - b.start)
    const seen = new Set()
    const bookings = []
    for (const { row } of merged) {
      if (row.booking_id) {
        if (seen.has(row.booking_id)) continue
        seen.add(row.booking_id)
      }
      bookings.push(row)
      if (bookings.length >= MAX_MEMBER_BOOKINGS) break
    }

    // An unreadable account must NEVER surface as "you have nothing booked" —
    // that false negative is the whole reason this task exists. With nothing
    // to show and a read we could not complete, answer the honest
    // could-not-load instead (byte-for-byte the pre-existing lane). This one
    // clause covers the all-failed case too: `accounts` is never empty here
    // (the zero-account lanes returned above), so every read failing implies
    // no rows.
    if (failedReads > 0 && bookings.length === 0) {
      return { error: 'list_failed', message: 'Could not load their bookings just now — offer to hand off.' }
    }
    if (failedReads > 0) {
      return {
        bookings,
        incomplete: true,
        message: 'One of this member\'s linked accounts could not be read, so this list may be missing bookings. Relay the ones shown, say you may not be seeing everything, and offer to check with the team.',
      }
    }
    return bookings.length
      ? { bookings }
      : { bookings: [], message: 'No upcoming bookings found for this member.' }
  }

  if (toolName === 'cancel_class_booking') {
    let glofoxMemberId = null
    if (verifiedContactId) {
      const { data } = await db.from('contacts')
        .select('glofox_member_id')
        .eq('id', verifiedContactId)
        .maybeSingle()
      glofoxMemberId = data?.glofox_member_id || null
    }
    const guard = cancelBookingGuard({ verifiedContactId, glofoxMemberId, bookingId: input?.booking_id })
    if (!guard.ok) return guard

    const mode = bookingMode(settings)

    const { glofoxCredentialsForLocation, missingGlofoxCredentialsForLocation, fetchUserBookingsResult, fetchUpcomingEvents } =
      await import('@/lib/glofox')
    const creds = await glofoxCredentialsForLocation(db, locationId)
    // Resolved here rather than returned on, because draft mode has never
    // needed Glofox credentials and must keep drafting without them.
    const credsUsable = !!creds && missingGlofoxCredentialsForLocation(creds).length === 0

    // PERSON-ACCT.2 — the booking the customer is talking about often lives
    // on a SIBLING contact's Glofox account (list_my_upcoming_bookings now
    // shows all of them), and cancelling it against the acting contact's
    // account simply fails. Find the account that actually holds it, BEFORE
    // the draft branch: the class_cancellation approval executor cancels
    // against row.contact_id's account, so until it honours an
    // executing_contact_id override (PR2) a sibling-owned draft would
    // execute against the wrong account just as surely as an auto cancel.
    let executingMemberId = glofoxMemberId
    let ownerDetails = {}
    // MIARESULT.1 — the booking's own row, when a read below finds it: the
    // class this booking_id IS, in the booking system's words.
    let heldRow = null
    const linked = credsUsable ? await linkedAccountsForContact(db, verifiedContactId) : { readFailed: true, contacts: [], accounts: [] }
    if (!linked.readFailed && linked.accounts.length) {
      const { owner, unreadable, booking: ownedRow } = await findBookingAcrossAccounts(
        creds, linked.accounts, input.booking_id, fetchUserBookingsResult,
      )
      heldRow = ownedRow || null
      if (!owner && unreadable.length) {
        // An account we could not read is not evidence of absence. Never let
        // it become "that booking does not exist".
        return {
          cancelled: false,
          reason: 'CANCELLATION_UNCERTAIN',
          message: 'The system could not check all of this member\'s linked accounts just now, so nothing was cancelled. Do NOT say the booking does not exist — say you cannot check it right now and offer to hand off to the team.',
        }
      }
      if (owner && owner.glofox_member_id !== glofoxMemberId) {
        // Acting on another contact's account is only safe when this really
        // is the same person (shared phone or email) AND that account is one
        // we control — a ClassPass PAYG booking is managed by ClassPass, so
        // staff handle it out of band. In DRAFT mode no sibling qualifies at
        // all, corroborated or not: the executor would run it against the
        // wrong account (see above), so staff take it by hand.
        //
        // None of these lanes file an approval row on purpose: an
        // approvals-queue class_cancellation re-runs the cancel against the
        // ACTING contact's account, which is precisely the wrong account
        // here. The handoff the message asks for is the right escalation
        // (it pages managers and parks the thread).
        const anchorRow = linked.contacts.find((c) => c && c.id === verifiedContactId) || null
        const classpass = owner.glofox_membership_status === 'classpass_payg'
        if (mode === 'draft' || classpass || !corroborated(anchorRow, owner)) {
          return {
            cancelled: false,
            needs_staff: true,
            message: 'This booking is managed outside the direct account (or on a linked account we could not confirm). Tell the customer the team will sort the cancellation now, and hand off.',
          }
        }
        executingMemberId = owner.glofox_member_id
        ownerDetails = { executing_contact_id: owner.id, executing_glofox_member_id: owner.glofox_member_id }
      }
      // owner === null with every account readable falls through on purpose:
      // Glofox arbitrates, exactly as it did before this task. The lookup
      // window is upcoming-only, so "not in the list" is not proof of
      // absence (a class that started minutes ago is already out of it) and
      // Glofox's own reason — usually a late-cancellation rule — is the
      // honest answer.
    }

    // MIARESULT.1 — the class is named from the row the ownership read found.
    // No read is added for it: when the linked accounts could not be read, or
    // the booking was not in the upcoming list, the answer carries the words
    // passed in and says so (read_back: false).
    const nowMs = turnNowMs(ctx)
    const zone = ctx.zone || DEFAULT_TZ
    const held = classFromBookings(heldRow ? [heldRow] : [], { bookingId: input.booking_id })
    const klass = classFields(held, { suppliedName: input.class_name, suppliedTime: input.class_time, zone, nowMs })
    // The model confirmed one class with the customer and passed the id of
    // another: nothing is cancelled.
    if (suppliedTimeDisagrees(held, { classTime: input.class_time }, zone)) {
      return { cancelled: false, error: 'class_mismatch', ...klass, message: classMismatchMessage('cancelled', 'booking_id', klass, 'list_my_upcoming_bookings') }
    }
    const baseDetails = {
      booking_id: input.booking_id,
      class_name: klass.class_name,
      class_time: klass.class_time,
      mode,
    }

    // The booking is on the acting contact's own account (or ownership could
    // not be resolved at all) — draft exactly as before.
    if (mode === 'draft') {
      const draftId = await logBookingRequest(db, ctx, {
        kind: 'class_cancellation', status: 'pending', details: baseDetails,
      })
      await notifyAgentApprovalRequest(db, {
        requestId: draftId, locationId, kind: 'class_cancellation', customerName: ctx.nameHint,
        summary: [klass.class_name, klass.class_time].filter(Boolean).join(' · ') || 'class cancellation to confirm',
      })
      return {
        requested: true,
        message: 'Queued for the team to confirm — tell the customer the cancellation will be confirmed shortly. Never say it is cancelled yet.',
      }
    }

    if (!credsUsable) {
      return noBookingSystemAnswer(creds, await bookingSourceState(db, locationId))
    }

    const details = { ...baseDetails, ...ownerDetails }
    // Intent BEFORE the side effect (see logBookingRequest).
    const auditId = await logBookingRequest(db, ctx, {
      kind: 'class_cancellation', status: 'pending', details: { ...details, stage: 'executing' },
    })
    // BOOKLAYER.1 — the shared layer also reads a late-cancel refusal Glofox
    // sends as a 200 with success:false; judged on HTTP ok alone that was
    // reported to the customer as cancelled.
    const cancel = await bookingOpsFor('glofox').cancel({ creds }, { glofoxMemberId: executingMemberId, bookingId: input.booking_id })
    const result = cancel.raw
    const cancelled = cancel.verdict === 'done'
    const messageCode = cancelled ? null : (result?.body?.message_code || result?.body?.message || null)
    await finalizeBookingRequest(db, ctx, auditId, {
      kind: 'class_cancellation',
      status: cancelled ? 'actioned' : 'failed',
      details: { ...details, result: { ok: cancelled, status: result?.status, message_code: messageCode } },
    })
    if (!cancelled) {
      return {
        cancelled: false,
        reason: messageCode || 'CANCELLATION_FAILED',
        message: 'The cancellation did not go through — relay the reason honestly (studios often block late cancellations) and offer a handoff.',
      }
    }
    const done = { cancelled: true, ...klass, ...(held ? {} : { message: NOT_READ_BACK_NOTE }) }
    // MIACARE.1 — the next sessions of the same class, for the agent to offer
    // once. Only when the booking's own row named the class and its session:
    // a name the model passed is nothing to match a timetable on. The read is
    // best effort (addRebookOptions): the cancellation is already done and
    // recorded, and nothing here can change how it is reported.
    if (!held?.name) return done
    return addRebookOptions(done, { className: held.name, cancelledEventId: bookingEventId(heldRow) }, async () => {
      const start = Math.floor(nowMs / 1000)
      const { ok, events } = await fetchUpcomingEvents(creds, { start, end: start + REBOOK_WINDOW_DAYS * 86400, limit: 100 })
      // The whole window, not the list tool's cap: the class may sit late in it.
      return ok ? shapeClassListForAgent(events, nowMs, events.length, zone) : null
    })
  }

  if (toolName === 'save_lead_details') {
    const targetContactId = verifiedContactId || ctx.contactId || null
    if (!targetContactId) {
      return { error: 'no_contact', message: 'No contact linked to this conversation yet — carry on without saving.' }
    }
    const { data: existing } = await db.from('contacts')
      .select('first_name, last_name, email')
      .eq('id', targetContactId)
      .maybeSingle()
    const { patch, note } = leadDetailsPatch(existing || {}, input || {})
    const saved = []
    if (Object.keys(patch).length > 0) {
      const { error } = await db.from('contacts').update(patch).eq('id', targetContactId)
      if (!error) saved.push(...Object.keys(patch))
    }
    let noteAdded = false
    if (note) {
      // NOTEAUTHOR.1 — Mia wrote it, and the row says so (never a person's note).
      const { error } = await db.from('notes').insert({ contact_id: targetContactId, content: note, author: NOTE_AUTHOR.MIA })
      noteAdded = !error
    }
    return { saved: true, updated_fields: saved, note_added: noteAdded }
  }

  if (toolName === 'list_consultation_slots') {
    const { computeAvailableSlots } = await import('@/lib/booking-slots')
    const eventType = await resolveConsultationEventType(db, locationId, settings)
    if (!eventType) {
      return { error: 'no_consultation_type', message: 'No consultation booking type is configured — hand off to the team.' }
    }
    if (!DATE_RE.test(String(input?.date || ''))) {
      return { error: 'bad_date', message: 'date must be YYYY-MM-DD.' }
    }
    const zone = await consultationZone(db, eventType)
    if (!zone) return CONSULTATION_ZONE_UNREADABLE
    const slots = await computeAvailableSlots(db, eventType, input.date, { zone })
    // MIACONSULT.1 — remember the date for book_consultation (this turn; later
    // turns read it back from the agent_decisions trace).
    ctx.consultationDatesListed?.add(input.date)
    return {
      date: input.date,
      day_label: consultationDayLabel(input.date, zone),
      booking_type: eventType.name,
      slots: slots.map((s) => ({
        slot_id: consultationSlotId(input.date, s.start),
        label: consultationSlotLabel(input.date, s.start, zone),
        start: s.start,
        end: s.end,
      })),
    }
  }

  if (toolName === 'book_consultation') {
    // Pre-fill from the linked contact so a KNOWN person (returning lead or
    // verified member) is never re-asked for a name/email already on file —
    // the model only needs to supply what's genuinely missing. Best-effort:
    // if there's no contact yet, resolution falls back to the model's input.
    const consultContactId = verifiedContactId || ctx.contactId || null
    let consultContact = {}
    if (consultContactId) {
      const { data } = await db.from('contacts')
        .select('first_name, last_name, email, phone')
        .eq('id', consultContactId)
        .maybeSingle()
      consultContact = data || {}
    }
    // MIACONSULT.1 — the slot comes from its slot_id (the exact date + time
    // pair list_consultation_slots returned); a bare date + start_time is
    // still accepted and judged the same way. Both given and disagreeing is the
    // live-incident shape (a date recomputed from a weekday): refused.
    const raw = input || {}
    let want = { date: raw.date, start_time: raw.start_time }
    if (raw.slot_id != null && String(raw.slot_id).trim()) {
      const parsed = parseConsultationSlotId(raw.slot_id)
      if (!parsed) {
        return consultationRefusal('not_a_listed_slot',
          'That slot_id is not one list_consultation_slots returned. Copy the slot_id exactly from the list (list the day again if it was in an earlier message). Do not tell the customer the slot was taken.')
      }
      if ((raw.date && raw.date !== parsed.date) || (raw.start_time && raw.start_time !== parsed.start_time)) {
        return consultationRefusal('wrong_date',
          `The slot_id is for ${parsed.date} at ${parsed.start_time}, but you also passed ${raw.date || parsed.date} at ${raw.start_time || parsed.start_time}. Book with the slot_id alone, for the slot whose label you confirmed with the customer. Do not tell the customer the slot was taken.`)
      }
      want = parsed
    }
    const identity = resolveConsultationIdentity({ input: raw, contact: consultContact, nameHint: ctx.nameHint })
    const guard = consultationInputGuard({ ...raw, ...want, name: identity.name, email: identity.email })
    if (!guard.ok) return guard

    const { findBookableSlot, daySlotGrid } = await import('@/lib/booking-slots')
    const eventType = await resolveConsultationEventType(db, locationId, settings)
    if (!eventType) {
      return { error: 'no_consultation_type', message: 'No consultation booking type is configured — hand off to the team.' }
    }
    const zone = await consultationZone(db, eventType)
    if (!zone) return CONSULTATION_ZONE_UNREADABLE
    const requested = consultationSlotLabel(want.date, want.start_time, zone) || `${want.date} ${want.start_time}`

    // The day the customer agreed to must be the day being booked.
    if (confirmedLabelMismatch(raw.confirmed_label, requested)) {
      return consultationRefusal('wrong_date',
        `You confirmed "${raw.confirmed_label}" with the customer, but ${want.date} at ${want.start_time} is ${requested}. Nothing was booked. Check which day the customer agreed to, using the labels from list_consultation_slots, and confirm again. Do not tell the customer the slot was taken.`,
        { requested })
    }

    // Only a slot on a day list_consultation_slots returned in this
    // conversation (the live incident booked a Saturday nobody offered).
    const listed = await consultationDatesListed(db, ctx)
    if (listed.known && !listed.dates.has(want.date)) {
      const offeredDays = [...listed.dates].sort().map((d) => consultationDayLabel(d, zone))
      return consultationRefusal('not_a_listed_slot',
        `${requested} was never offered: list_consultation_slots has not returned ${want.date} in this conversation${offeredDays.length ? ` (it returned ${offeredDays.join(', ')})` : ''}. Nothing was booked. Do not say the slot was taken. Use the slot_id for the slot you actually offered (list that day again if it was in an earlier message), or check the day with the customer.`,
        { requested, offered_days: offeredDays })
    }

    // The write path's check (BOOKINGSELF.1): fails closed on an unreadable
    // bookings/blocked read, never "free".
    const { slot, error: slotErr } = await findBookableSlot(db, eventType, want.date, want.start_time, { zone })
    if (slotErr) {
      logWarn('agent-consultation', 'slot availability unreadable; consultation not booked', { locationId, err: slotErr })
      return consultationRefusal('availability_unreadable',
        'Availability could not be checked just now, so nothing was booked. Do not say the slot was taken. Offer to hand off to the team.',
        { requested })
    }
    if (!slot) {
      const onGrid = daySlotGrid(eventType, want.date).some((s) => s.start === want.start_time)
      if (!onGrid) {
        return consultationRefusal('not_a_listed_slot',
          `${requested} is not one of the consultation times on that day, so nothing was booked. Do not say the slot was taken. Offer the times list_consultation_slots returned, by their labels.`,
          { requested })
      }
      return consultationRefusal('slot_taken',
        `${requested} was booked by someone else since it was offered. Nothing was booked. Say exactly that, re-run list_consultation_slots for that day and offer the fresh times by their labels.`,
        { requested })
    }

    // BOOKONE.1 — the shared create (the slot was found just above, so it is
    // passed in rather than checked twice). The handle_new_booking DB trigger
    // creates/matches the contact + deal. The database refuses an overlap
    // that slips in between (mig 842), which is the same refusal as a slot
    // taken since it was offered.
    const created = await createBooking(db, {
      event: { ...eventType, location_id: eventType.location_id || locationId || null },
      date: want.date,
      startTime: slot.start,
      slot,
      customer: { name: identity.name, email: identity.email, phone: identity.phone },
      source: 'agent',
    })
    if (!created.ok && created.code === 'slot_taken') {
      return consultationRefusal('slot_taken',
        `${requested} was booked by someone else since it was offered. Nothing was booked. Say exactly that, re-run list_consultation_slots for that day and offer the fresh times by their labels.`,
        { requested })
    }
    if (!created.ok) {
      return { error: 'booking_failed', message: 'The booking could not be created — offer to hand off.' }
    }
    const booking = created.booking

    // Same fire-and-forget side-effects the public route runs:
    // sequences + the standard confirmation email/SMS.
    try {
      const { triggerSequencesForBooking, triggerSequencesForFirstBooking } = await import('@/lib/sequences')
      await triggerSequencesForBooking(booking.id)
      await triggerSequencesForFirstBooking(booking.id)
    } catch (e) {
      console.warn(`[agent][booking] sequence trigger error: ${e?.message || e}`)
    }
    try {
      const { sendBookingConfirmation } = await import('@/lib/booking-confirmations')
      await sendBookingConfirmation(db, booking.id)
    } catch (e) {
      console.warn(`[agent][booking] confirmation send error: ${e?.message || e}`)
    }

    await logBookingRequest(db, ctx, {
      kind: 'consultation',
      status: 'actioned',
      details: {
        booking_id: booking.id,
        booking_type: eventType.name,
        date: want.date,
        start_time: slot.start,
        customer_name: identity.name,
        mode: 'auto',
      },
    })
    return {
      booked: true,
      booking_type: eventType.name,
      date: want.date,
      start_time: slot.start,
      slot_id: consultationSlotId(want.date, slot.start),
      label: requested,
      note: 'A confirmation is being sent to their email/phone automatically.',
    }
  }

  return { error: 'unknown_tool', tool: toolName }
}
