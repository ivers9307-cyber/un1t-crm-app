// AGENT-EVENTS.1 — the customer agent's race/events tools (read-only
// phase). Events are OUR platform (race_events + race_waves +
// race_registrations, migs 082-084/122) so listings come straight
// from the DB — always fresh, no knowledge import. Kinds: race,
// workshop, seminar, open_day, masterclass.
//
// Payment NEVER happens in chat — paid events get their public
// signup link (/event/[slug]) where the Revolut widget owns card
// entry. Phase 2 adds direct booking for events that are free for
// the person asking; phase 3 adds cancel/reschedule.
//
// AUTH MODEL (MIA-REVIEW.3) — who may act on what:
//   list_upcoming_events        public listing, no identity needed.
//   get_my_event_registrations  reads the registrations of the contact
//     this conversation is bound to (verified contact preferred). Read
//     only, event name/date/wave only — no account or billing data.
//   book_event                  a brand-new person entering a FREE event
//     with their name + email needs NO verification (same call as
//     consultations: demanding a quiz mid-signup kills the entry). But
//     acting on an EXISTING MEMBER's account — a contact linked to the
//     studio's booking system — requires verify_identity, exactly like
//     the class tools.
//   cancel_event_registration /
//   reschedule_event_wave /
//   list_event_move_options /
//   move_event_entry            ALWAYS require verify_identity, like
//     cancel_class_booking. These change something the customer already
//     has; the previous `verifiedContactId || contactId` gate let an
//     unverified sender on a thread bound to a contact (a duplicate /
//     shared WhatsApp number, where auto-verify deliberately bails) cancel
//     that contact's race entry on channel possession alone.
//
// Pure helpers tested in event-tools.test.js; executor does the IO
// and never throws (mirrors executeBookingTool).
//
// PERSON-ACCT.4 — one person routinely holds 2-3 `contacts` rows (linked via
// person_groups/person_group_members), each a different account. Before this
// task get_my_event_registrations / cancel_event_registration /
// reschedule_event_wave / book_event's member gate all read the single acting
// contact row, so a customer whose registration or Glofox membership sits on
// a sibling row got told they had no registration (a live incident)
// or was charged/refused as a non-member despite a real membership on
// a sibling account. `linkedAccountsForContact`/`hasBookableMembership` are
// the shared PERSON-ACCT.1/.3 helpers — see person-accounts.js; NOT modified
// here.

import { linkedAccountsForContact, hasBookableMembership } from '@/lib/person-accounts'
import { publicPricing } from '@/lib/pricing-tiers'
import { bookingFeeCentsPerTicket } from '@/lib/event-hosts'
import { dateLabel, todayIn } from './event-date-label'
import { DEFAULT_TZ } from '@/lib/location-time'
import { bookingWindow, bookingIsOpen } from '@/lib/event-booking-window'
import { LIVE_REGISTRATION_STATUSES } from '@/lib/audience-filter'
import { EVENT_MOVE_TOOLS, executeMoveTool, policyHandoffResult } from './event-move-tools'
import { holdsPlace, pendingLapsed, selfServiceBlock } from '@/lib/entry-policy'
import { readStillGiving, readEventRaffles, givingDetails, eventDescription } from './event-giving'

export const EVENT_TOOLS = [
  {
    name: 'list_upcoming_events',
    description:
      "List the studio's upcoming special events — races (e.g. Hyrox sims), workshops, " +
      'seminars, open days, masterclasses — with dates, start waves, pricing and ' +
      'the signup link. Waves carry full and limited flags, never a count: never tell the ' +
      'customer how many spaces are left. No verification needed. Use when someone asks about races/events, or ' +
      'AFTER answering their question when an event is genuinely relevant to their interests. ' +
      'For paid events, share the signup link — payment happens securely on that page. ' +
      'The result may also carry still_giving: events at this studio or another studio of the organisation, past, today or still to come (see when), ' +
      'whose online raffle or donation page is open and which are not in the events list. Each has the url of its page, which is the link to send. ' +
      'Copy raffle_closes_label exactly as written. ' +
      'Every event carries what its own page says: its description and, for a charity event, charity, donations_open and, ' +
      'when a raffle is selling, raffle_tickets (the ticket prices) and raffle_closes_label. That is all there is to say about an event. Call this before you answer any question about an event, a charity day, a raffle or donating, every time: its result is not kept between messages.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_my_event_registrations',
    description:
      "The customer's own upcoming event registrations (event, date, wave, status). Works for " +
      'the person this conversation belongs to. Use when they ask "am I signed up for the ' +
      'race?", "what wave am I in?".',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'book_event',
    description:
      'Register the customer (solo entry) for an upcoming event from list_upcoming_events — ' +
      'ONLY when the event is free for them (the tool refuses paid entries and tells you to ' +
      'share the signup link instead; team entries also go via the link). CRITICAL: restate ' +
      'the exact event, date and wave time and get a clear yes before calling. For someone ' +
      'new, collect their full name and email first — the confirmation goes there. For an ' +
      'existing member, identity must be verified first (the tool says so if it is not).',
    input_schema: {
      type: 'object',
      properties: {
        event_id: { type: 'string', description: 'The event_id from list_upcoming_events.' },
        wave_id: { type: 'string', description: 'The wave_id they chose (required when the event has multiple waves).' },
        event_name: { type: 'string', description: 'The event name you confirmed with the customer.' },
        event_date: { type: 'string', description: 'The date you confirmed, as shown in the list.' },
        name: { type: 'string', description: "Full name, if they're new or not on file." },
        email: { type: 'string', description: 'Email address, if not on file — confirmations go there.' },
      },
      required: ['event_id'],
    },
  },
  {
    name: 'cancel_event_registration',
    description:
      "Cancel one of the VERIFIED customer's own upcoming event registrations from " +
      'get_my_event_registrations (identity must be verified first, same as cancelling a ' +
      'class). CRITICAL: restate the exact event and date and get a clear ' +
      'yes before calling. FREE entries cancel immediately. PAID entries are passed to the ' +
      'team to confirm (they also handle any refund question) — tell the customer the team ' +
      "will confirm shortly and NEVER promise a refund yourself. A result with handoff: true " +
      'means this event does not let the customer cancel themselves (switched off, or too close ' +
      'to the start): relay its customer_message as written and hand off to the team; never ' +
      'say it is cancelled or that a request was filed.',
    input_schema: {
      type: 'object',
      properties: {
        registration_id: { type: 'string', description: 'The registration_id from get_my_event_registrations.' },
        event_name: { type: 'string', description: 'The event name you confirmed with the customer.' },
        event_date: { type: 'string', description: 'The date you confirmed.' },
      },
      required: ['registration_id'],
    },
  },
  {
    name: 'reschedule_event_wave',
    description:
      "Move the VERIFIED customer's registration to a DIFFERENT START WAVE of the SAME event " +
      '(e.g. from the 9am wave to the 10:30 wave), capacity permitting, once their identity ' +
      'is verified. Get the wave_id from ' +
      'list_upcoming_events and confirm the new time with them first. Moving to a different ' +
      'EVENT or a different date is NOT this tool, and never a cancel plus a new booking: use ' +
      'list_event_move_options, then move_event_entry. A result with handoff: true means this ' +
      'event does not let the customer change their time themselves: relay its customer_message ' +
      'as written and hand off to the team.',
    input_schema: {
      type: 'object',
      properties: {
        registration_id: { type: 'string', description: 'The registration_id from get_my_event_registrations.' },
        new_wave_id: { type: 'string', description: 'The target wave_id from list_upcoming_events.' },
        new_wave_time: { type: 'string', description: 'The new wave time you confirmed with the customer.' },
      },
      required: ['registration_id', 'new_wave_id'],
    },
  },
  // EVENT-MOVE.7 — list_event_move_options, move_event_entry (event-move-tools.js).
  ...EVENT_MOVE_TOOLS,
]

export const EVENT_TOOL_NAMES = new Set(EVENT_TOOLS.map(t => t.name))

// ── pure helpers ────────────────────────────────────────────────────

function euro(cents) {
  const n = (Number(cents) || 0) / 100
  return `€${Number.isInteger(n) ? n : n.toFixed(2)}`
}

/**
 * Human pricing summary from the mig-084 fee columns. Pure.
 * TIERS.1 — with a `pricing` block (publicPricing) the current tier leads
 * ("Early bird €25 per person (limited), then €35") and a group price
 * follows ("; 3+ people: €28 each"). Member pricing keeps its own copy.
 */
export function formatEventPrice({
  member_pricing_enabled,
  member_fee_cents,
  non_member_fee_cents,
  members_only,
} = {}, pricing = null) {
  if (!member_pricing_enabled && pricing && (pricing.current || pricing.group)) {
    const c = pricing.current
    let s = c
      ? `${c.name} ${euro(c.price_cents)} per person${members_only ? ' (members only)' : c.limited ? ' (limited)' : ''}${pricing.next ? `, then ${euro(pricing.next.price_cents)}` : ''}`
      : (non_member_fee_cents == null ? (members_only ? 'Free (members only)' : 'Free') : `${euro(non_member_fee_cents)} per person${members_only ? ' (members only)' : ''}`)
    if (pricing.group) s += `; ${pricing.group.min_people}+ people: ${euro(pricing.group.price_cents)} each`
    return s
  }
  if (member_pricing_enabled) {
    const memberPart = member_fee_cents == null ? 'Free for members' : `${euro(member_fee_cents)} members`
    if (members_only) return `${memberPart} (members only)`
    const nonMemberPart = non_member_fee_cents == null ? 'free for non-members' : `${euro(non_member_fee_cents)} non-members`
    return `${memberPart} / ${nonMemberPart}`
  }
  if (non_member_fee_cents == null) {
    return members_only ? 'Free (members only)' : 'Free'
  }
  return `${euro(non_member_fee_cents)} per person${members_only ? ' (members only)' : ''}`
}

/**
 * EVENTFEE.1 — the price as the event's page states it: a hosted event whose
 * checkout adds a booking fee per ticket says so. The fee is the charge's own
 * sum (bookingFeeCentsPerTicket), and a free event carries none. Pure.
 * @param {object} e  race_events row, with `host` (payment_provider, platform_fee_cents) when it has one
 */
export function eventPriceWithFee(e, pricing = null) {
  const price = formatEventPrice(e, pricing)
  const fee = bookingFeeCentsPerTicket(e?.host || null)
  const everPaid = Number(e?.non_member_fee_cents) > 0
    || (!!e?.member_pricing_enabled && Number(e?.member_fee_cents) > 0)
    || Number(pricing?.current?.price_cents) > 0
    || Number(pricing?.group?.price_cents) > 0
  if (!(fee > 0) || !everPaid) return price
  return `${price}, plus a ${euro(fee)} booking fee per ticket on a paid booking`
}

/**
 * Is this event open for registration right now? Pure. TZ.5 — `zone` is the
 * event's location zone ("today" flips at that studio's midnight).
 */
export function eventOpenForRegistration(race, nowMs, zone = DEFAULT_TZ) {
  if (!race || race.active === false) return { open: false, reason: 'inactive' }
  if (!race.race_date || String(race.race_date) < todayIn(nowMs, zone)) return { open: false, reason: 'past' }
  // BOOKWINDOW.1 — the public page's own window: with no closing time set,
  // booking shuts when the event starts.
  const state = bookingWindow(race, { now: nowMs, zone }).state
  if (state === 'not_yet_open') return { open: false, reason: 'not_open_yet' }
  if (state === 'closed') return { open: false, reason: 'closed' }
  return { open: true }
}

/** Remaining capacity for a wave (null = unlimited). Pure. */
export function waveSpotsLeft(wave, taken) {
  if (wave?.capacity == null) return null
  return Math.max(0, wave.capacity - (Number(taken) || 0))
}

/**
 * AGENT-EVENTS.3 — how a cancellation request routes. Free entries
 * cancel directly; paid entries go to human approval (refunds are
 * decided per case by the team — Richard, 2026-06-12). Pure.
 */
export function classifyEventCancellation({ isOwner, status, eventDate, paidCents, nowMs, zone = DEFAULT_TZ } = {}) {
  if (!isOwner) return { action: null, reason: 'not_yours' }
  // FINDTEAM.8 (I3) — a placed solo now races with a team; their own row is
  // history and holds their payment. The team handles it, never Mia.
  if (status === 'placed') return { action: null, reason: 'placed' }
  if (status === 'cancelled' || status === 'no_show') return { action: null, reason: 'already_cancelled' }
  if (!eventDate || String(eventDate) < todayIn(nowMs, zone)) return { action: null, reason: 'event_past' }
  return (Number(paidCents) || 0) > 0 ? { action: 'draft' } : { action: 'direct' }
}

/** CHARITYSIGNUPOFF.1 as the public page reads it: the switch counts only while charity is on. Pure. */
function signupSwitchedOff(event) {
  return event?.charity_enabled === true && event.charity?.signup_off === true
}

const MAX_EVENTS = 8

// CAPACITY-SECRECY.1 — a wave with this many places or fewer is "limited".
// Same coarse signal as the class list: urgency without a number.
const LIMITED_SPOTS_THRESHOLD = 3

/**
 * Shape race_events rows (waves embedded) for the agent: open-for-
 * registration future events with per-wave availability, pricing and
 * the public signup link. Pure.
 *
 * CAPACITY-SECRECY.1 — per-wave availability is the `full` / `limited`
 * booleans ONLY (matching the public signup widget's is_full, CHANGELOG #94).
 * The model is never handed a count, so it can never relay one — and the
 * counts here were wrong for customers anyway (a TEAM count on team events).
 *
 * @param {Array} events    race_events rows with `waves` embedded
 * @param {Object} takenByWave  wave_id → non-cancelled registration count
 * @param {number} nowMs
 * @param {string} baseUrl  origin for the signup link — the conversation
 *   location's tenant host (W1.L3b), on the canonical /event/ path: /race/ is
 *   only a next.config alias on the CRM host and is not served on a tenant host
 * @param {string} [zone] the events' location zone (TZ.5)
 * @param {Map<string, object>} [raffleByEvent] MIAEVENTFACTS.1 — each event's raffle row, by event id
 */
export function shapeEventsForAgent(events, takenByWave, nowMs, baseUrl, zone = DEFAULT_TZ, raffleByEvent = new Map()) {
  const today = todayIn(nowMs, zone)
  const out = []
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || e.active === false) continue
    if (!e.race_date || String(e.race_date) < today) continue
    if (!bookingIsOpen(e, { now: nowMs, zone })) continue
    // MIAEVENTFACTS.1 — sign-up switched off on a charity event: the page shows
    // only the donate and raffle cards and the register route refuses, so it
    // is not something to enter. It reaches Mia through still_giving instead.
    if (signupSwitchedOff(e)) continue
    const waves = (e.waves || [])
      .slice()
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
      .map((w) => {
        const taken = Number(takenByWave?.[w.id]) || 0
        const spotsLeft = w.capacity == null ? null : Math.max(0, w.capacity - taken)
        return {
          wave_id: w.id,
          time: String(w.start_time || '').slice(0, 5),
          ...(w.label ? { label: w.label } : {}),
          ...(spotsLeft === 0 ? { full: true } : {}),
          ...(spotsLeft != null && spotsLeft > 0 && spotsLeft <= LIMITED_SPOTS_THRESHOLD
            ? { limited: true }
            : {}),
        }
      })
    out.push({
      event_id: e.id,
      name: e.name,
      kind: e.kind || 'race',
      date: dateLabel(String(e.race_date)),
      race_date: String(e.race_date),
      // TIERS.1 — the tier open NOW with no sold-count read (a listing is
      // cheap; the booking itself re-resolves with the count, so a just-sold-
      // out early bird may show here and then not apply).
      price: eventPriceWithFee(e, publicPricing({ race: e, soldByTier: {} })),
      // MIAEVENTFACTS.1 — the event's own words and, for a charity event, what
      // its page offers (the charity, donations, the raffle's ticket prices).
      ...(eventDescription(e.description) ? { description: eventDescription(e.description) } : {}),
      ...(givingDetails({ event: e, raffle: raffleByEvent.get(e.id) || null, zone, nowMs }) || {}),
      waves,
      signup_url: `${baseUrl}/event/${e.slug}`,
    })
  }
  out.sort((a, b) => a.race_date.localeCompare(b.race_date))
  return out.slice(0, MAX_EVENTS).map(({ race_date: _omitted, ...rest }) => rest)
}

/**
 * The customer's live future registrations. Pure. TZ.5 — `zone` as above.
 * ENTRYPOLICY.1 — an unpaid entry past the event's hold reads `lapsed`
 * (never resumed, no longer holding a place; they register again): the rows
 * must carry `registered_at` and `race_events.entry_policy`.
 */
export function shapeMyRegistrationsForAgent(rows, nowMs, zone = DEFAULT_TZ) {
  const today = todayIn(nowMs, zone)
  const out = []
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.status === 'cancelled' || r.status === 'no_show') continue
    const ev = r.race_events || {}
    if (!ev.race_date || String(ev.race_date) < today) continue
    const lapsed = pendingLapsed(r, nowMs, ev)
    out.push({
      registration_id: r.id,
      event_name: ev.name || 'Event',
      kind: ev.kind || 'race',
      date: dateLabel(String(ev.race_date)),
      ...(r.race_waves?.start_time ? { wave_time: String(r.race_waves.start_time).slice(0, 5) } : {}),
      status: lapsed ? 'lapsed' : r.status,
      ...(lapsed ? { note: 'This unpaid entry was held for a while and has lapsed; it no longer holds a place. They can register again from the event page if places remain.' } : {}),
    })
  }
  return out
}

// PERSON-ACCT.4 — chunk any `.in()` at ≤150 ids (house rule / PostgREST
// URL-length limit, BUG-FIX #538). Person groups are 2-6 rows in practice so
// this loop almost always runs once; the cap is house law regardless.
const ID_CHUNK_SIZE = 150
function chunkIds(ids, size = ID_CHUNK_SIZE) {
  const out = []
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size))
  return out
}

// Fetch this person's group's live future registrations, chunked. Throws on
// the first Postgrest error so the caller's try/catch can fall back to the
// single-contact read — an unreadable group must never present as "no
// registrations".
async function fetchRegistrationsForContactIds(db, ids, locationId, today) {
  const rows = []
  for (const batch of chunkIds(ids)) {
    const { data, error } = await db.from('race_registrations')
      .select('id, status, registered_at, race_events!inner(name, kind, race_date, location_id, entry_policy), race_waves(start_time)')
      .in('contact_id', batch)
      .eq('race_events.location_id', locationId)
      .gte('race_events.race_date', today)
      .limit(20)
    if (error) throw error
    rows.push(...(data || []))
  }
  return rows
}

// ── executor (IO) ───────────────────────────────────────────────────
// ctx: { db, locationId, contactId, verifiedContactId, zone }
// TZ.5 — every event read here is scoped to ctx.locationId, so the
// conversation location's zone (ctx.zone) is the events' zone.
export async function executeEventTool(toolName, input, ctx) {
  const { db, locationId, contactId, verifiedContactId } = ctx
  const zone = ctx.zone || DEFAULT_TZ

  if (toolName === 'list_upcoming_events') {
    const { resolveCustomerBaseUrl } = await import('@/lib/tenant-host')
    const today = todayIn(Date.now(), zone)
    // MIAGIVING.1 — events, today's or past, still taking raffle entries or
    // donations, organisation wide; never one already in the upcoming list.
    // Unknown is said, never passed off as nothing.
    const givingPart = async (excludeEventIds) => {
      const giving = await readStillGiving(db, { threadLocationId: locationId, excludeEventIds })
      return {
        ...(giving.entries.length ? { still_giving: giving.entries } : {}),
        ...(giving.unreadable ? { still_giving_unreadable: true } : {}),
      }
    }
    const { data: events, error: eventsErr } = await db.from('race_events')
      .select('id, name, kind, slug, description, race_date, active, location_id, host_id, charity_enabled, charity, capacity_mode, entry_policy, registration_opens_at, registration_closes_at, member_pricing_enabled, member_fee_cents, non_member_fee_cents, members_only, pricing_tiers, waves:race_waves(id, start_time, capacity, label), host:event_hosts!host_id(payment_provider, platform_fee_cents)')
      .eq('location_id', locationId)
      .eq('active', true)
      .eq('status', 'published')
      .gte('race_date', today)
      .order('race_date', { ascending: true })
      .limit(15)
    // A failed read is unknown, never "nothing on".
    if (eventsErr) {
      console.error('[agent][events] list_upcoming_events read failed:', eventsErr.message || eventsErr)
      return {
        error: 'events_unreadable',
        message: 'The events could not be read just now. Say you cannot check right now and offer the team. Never say there are no events.',
      }
    }
    if (!events?.length) {
      const part = await givingPart([])
      // The upcoming answer stands whatever the giving read did.
      return part.still_giving ? { events: [], ...part } : { events: [], message: 'No upcoming special events on the calendar right now.', ...part }
    }
    const waveIds = events.flatMap((e) => (e.waves || []).map((w) => w.id))
    const takenByWave = {}
    if (waveIds.length) {
      // FINDTEAM.8 (I4) — live entries only (a placed solo is not one), and in
      // a teams-capacity wave a solo still looking for a team is a person, not
      // a team, so it takes no slot.
      const teamsModeWave = new Set(events
        .filter((e) => e.capacity_mode !== 'people')
        .flatMap((e) => (e.waves || []).map((w) => w.id)))
      // ENTRYPOLICY.1 — the hold an unpaid entry has is the EVENT's policy.
      const eventByWave = new Map(events.flatMap((e) => (e.waves || []).map((w) => [w.id, e])))
      const nowMs = Date.now()
      // eslint-disable-next-line guardrails/no-uncapped-supabase-limit -- counts only derive the full/limited flags across a race's waves; domain-bounded under 1000
      const { data: regs } = await db.from('race_registrations')
        .select('wave_id, status, registered_at, looking_for_team')
        .in('wave_id', waveIds)
        .in('status', LIVE_REGISTRATION_STATUSES)
        .limit(2000)
      for (const r of regs || []) {
        if (!r.wave_id) continue
        if (r.looking_for_team && teamsModeWave.has(r.wave_id)) continue
        if (!holdsPlace(r, nowMs, eventByWave.get(r.wave_id) || null)) continue
        takenByWave[r.wave_id] = (takenByWave[r.wave_id] || 0) + 1
      }
    }
    // W1.L3b — Mia's signup links land on HER ACTIVE LOCATION's tenant host.
    // MIAEVENTFACTS.1 — only a charity event's page sells a raffle.
    const raffles = await readEventRaffles(db, events.filter((e) => e.charity_enabled === true && !e.host_id))
    const shaped = shapeEventsForAgent(events, takenByWave, Date.now(), await resolveCustomerBaseUrl(db, locationId), zone, raffles.byEvent)
    return {
      events: shaped,
      ...(raffles.unreadable ? { raffles_unreadable: true } : {}),
      ...(await givingPart(shaped.map((e) => e.event_id))),
    }
  }

  if (toolName === 'get_my_event_registrations') {
    const targetContactId = verifiedContactId || contactId || null
    if (!targetContactId) {
      return { error: 'no_contact', message: 'No contact is linked to this conversation — ask the team to check instead.' }
    }
    const today = todayIn(Date.now(), zone)

    // PERSON-ACCT.4 — the registration can sit on ANY contact row in this
    // person's group, not just the one this conversation is bound to. Fan the
    // read out across the whole group; an unreadable group falls back to the
    // pre-existing single-contact read, never a confident "no registrations".
    let rows = null
    const linked = await linkedAccountsForContact(db, targetContactId)
    if (!linked.readFailed) {
      const ids = linked.contacts.map((c) => c?.id).filter(Boolean)
      try {
        rows = await fetchRegistrationsForContactIds(db, ids, locationId, today)
      } catch (err) {
        console.error('[agent][events] get_my_event_registrations group read failed:', err?.message || err)
        rows = null // fall through to the single-contact read below
      }
    }
    if (rows == null) {
      const { data } = await db.from('race_registrations')
        .select('id, status, registered_at, race_events!inner(name, kind, race_date, location_id, entry_policy), race_waves(start_time)')
        .eq('contact_id', targetContactId)
        .eq('race_events.location_id', locationId)
        .gte('race_events.race_date', today)
        .limit(20)
      rows = data
    }
    const registrations = shapeMyRegistrationsForAgent(rows, Date.now(), zone)
    return registrations.length
      ? { registrations }
      : { registrations: [], message: 'No upcoming event registrations found for this person.' }
  }

  if (toolName === 'book_event') {
    const targetContactId = verifiedContactId || contactId || null
    if (!targetContactId) {
      return { error: 'no_contact', message: 'No contact linked to this conversation — collect their name and email, then hand off to the team.' }
    }
    const { data: race } = await db.from('race_events')
      .select('id, name, kind, slug, description, race_date, active, location_id, charity_enabled, charity, capacity_mode, entry_policy, registration_opens_at, registration_closes_at, member_pricing_enabled, member_fee_cents, non_member_fee_cents, members_only, payment_currency, pricing_tiers, waves:race_waves(id, start_time, capacity, label), host:event_hosts!host_id(payment_provider, platform_fee_cents)')
      .eq('id', String(input?.event_id || ''))
      .eq('location_id', locationId)
      .maybeSingle()
    if (!race) return { error: 'not_found', message: 'That event was not found — re-check list_upcoming_events.' }

    // MIAEVENTFACTS.1 — the register route refuses these too (409 signup_off).
    if (signupSwitchedOff(race)) {
      return { booked: false, reason: 'signup_off', message: 'This event is not taking entries: its page takes donations and raffle entries only. Say so and send the event page link.' }
    }
    const openCheck = eventOpenForRegistration(race, Date.now(), zone)
    if (!openCheck.open) {
      return { booked: false, reason: openCheck.reason, message: 'Registration is not open for this event — say so honestly and offer alternatives.' }
    }

    // Fill-empty contact details from the conversation, then read back.
    const { data: existing } = await db.from('contacts')
      .select('id, name, first_name, last_name, email, phone, glofox_member_id')
      .eq('id', targetContactId)
      .maybeSingle()
    if (!existing) return { error: 'no_contact', message: 'Contact not found — hand off to the team.' }

    // AUTH (MIA-REVIEW.3) — see the file header. A brand-new person entering a
    // free event stays verification-free (that is the designed flow, same as
    // consultations), but the moment we would act on an EXISTING MEMBER's
    // account the class-tool rule applies: verify first. Membership is the
    // signal, because that is the account with something to lose.
    if (!verifiedContactId && existing.glofox_member_id) {
      return {
        error: 'not_verified',
        message: 'This is an existing member account — run verify_identity first, then book the entry.',
      }
    }
    const patch = {}
    const emailIn = String(input?.email || '').trim().toLowerCase()
    if (emailIn && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailIn) && !String(existing.email || '').trim()) patch.email = emailIn
    const nameIn = String(input?.name || '').trim()
    if (nameIn && !String(existing.name || '').trim()) patch.name = nameIn
    if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', targetContactId)
    const contact = { ...existing, ...patch }
    if (!String(contact.email || '').trim()) {
      return { error: 'need_email', message: 'Ask for their email address first — the confirmation goes there.' }
    }

    const auditDetails = {
      event_id: race.id,
      wave_id: input?.wave_id || null,
      event_name: input?.event_name || race.name,
      event_date: input?.event_date || String(race.race_date),
    }

    // Draft mode parity with class bookings: queue for one-tap approval.
    const { bookingMode } = await import('./booking-tools')
    if (bookingMode(ctx.settings) === 'draft') {
      const draftId = await logEventRequest(db, ctx, { kind: 'event_booking', status: 'pending', details: { ...auditDetails, mode: 'draft' } })
      const { notifyAgentApprovalRequest } = await import('./approval-notify')
      await notifyAgentApprovalRequest(db, {
        requestId: draftId, locationId: ctx.locationId, kind: 'event_booking', customerName: ctx.nameHint,
        summary: [auditDetails.event_name, auditDetails.event_date].filter(Boolean).join(' · ') || 'event booking to confirm',
      })
      return { requested: true, message: 'Queued for the team to confirm — tell the customer they will hear back shortly. Never say it is booked yet.' }
    }

    // PERSON-ACCT.4 — member pricing / members-only gates on
    // validateMemberByEmail (registerSoloEventEntry → member-validation.js),
    // which matches the acting contact's OWN email against
    // contacts.pipeline_stage_slug — it never sees a sibling contact row. The
    // person's REAL Glofox membership can live on a sibling account, so widen
    // the signal: if ANY row in this person's group carries a genuinely
    // bookable membership (hasBookableMembership — see person-accounts.js for
    // why `glofox_membership_status === 'active'` alone never fires in prod),
    // count the entrant as a member too. readFailed → no override, i.e. the
    // unchanged single-contact/email-only behaviour.
    let memberOverride = false
    if (race.member_pricing_enabled || race.members_only) {
      const linkedForMembership = await linkedAccountsForContact(db, targetContactId)
      if (!linkedForMembership.readFailed) {
        memberOverride = linkedForMembership.contacts.some((c) => hasBookableMembership(c))
      }
    }

    const { registerSoloEventEntry } = await import('@/lib/race-register-solo')
    const result = await registerSoloEventEntry(db, { race, waveId: input?.wave_id || null, contact, memberOverride })
    await logEventRequest(db, ctx, {
      kind: 'event_booking',
      status: result.ok ? 'actioned' : 'failed',
      details: { ...auditDetails, mode: 'auto', result: { ok: result.ok, reason: result.reason || null } },
    })

    if (result.ok) {
      return { booked: true, event_name: race.name, event_date: auditDetails.event_date }
    }
    if (result.reason === 'requires_payment') {
      const { resolveCustomerBaseUrl } = await import('@/lib/tenant-host')
      const baseUrl = await resolveCustomerBaseUrl(db, locationId)
      return {
        booked: false,
        requires_payment: true,
        price: eventPriceWithFee(race, publicPricing({ race, soldByTier: {} })),
        signup_url: `${baseUrl}/event/${race.slug}`,
        message: 'This entry has a fee — share the signup link so they can register and pay securely there. Never collect payment in chat.',
      }
    }
    if (result.reason === 'already_registered') {
      return { booked: false, reason: 'already_registered', message: 'They already have an entry for this event — confirm that warmly.' }
    }
    if (result.reason === 'members_only') {
      return { booked: false, reason: 'members_only', message: 'This event is members-only and they could not be verified as a member — explain and offer the team.' }
    }
    if (result.reason === 'wave_full') {
      return { booked: false, reason: 'wave_full', message: 'That wave just filled — offer another wave or event from the list.' }
    }
    if (result.reason === 'need_email') {
      return { error: 'need_email', message: 'Ask for their email address first.' }
    }
    if (result.reason === 'bad_wave') {
      return { error: 'bad_wave', message: result.message || 'Pick a wave from list_upcoming_events.' }
    }
    return { booked: false, reason: result.reason, message: 'The registration did not go through — relay honestly and offer a handoff.' }
  }

  if (toolName === 'list_event_move_options' || toolName === 'move_event_entry') {
    return executeMoveTool(toolName, input, ctx)
  }

  if (toolName === 'cancel_event_registration' || toolName === 'reschedule_event_wave') {
    // AUTH (MIA-REVIEW.3) — changing something the customer already HAS needs
    // the same hard verification as cancel_class_booking. The old
    // `verifiedContactId || contactId` gate let an unverified sender on a
    // thread bound to a contact (a duplicate / shared WhatsApp number, where
    // auto-verify deliberately bails) cancel that contact's entry on channel
    // possession alone.
    const targetContactId = verifiedContactId || null
    if (!targetContactId) {
      return contactId
        ? { error: 'not_verified', message: 'Identity not verified yet. Call verify_identity first, then retry.' }
        : { error: 'no_contact', message: 'No contact linked to this conversation — hand off to the team.' }
    }
    const { data: reg } = await db.from('race_registrations')
      .select('id, status, contact_id, wave_id, race_events!inner(id, name, race_date, location_id, entry_policy), race_waves(start_time)')
      .eq('id', String(input?.registration_id || ''))
      .eq('race_events.location_id', locationId)
      .maybeSingle()
    if (!reg) return { error: 'not_found', message: 'That registration was not found — re-check get_my_event_registrations.' }
    // ENTRYPOLICY.1 — the event's entry policy, judged at the studio's clock
    // from the entrant's wave start. A refusal is a HAND-OFF with the
    // operator's copy: never a cancel, never a draft approval request.
    const policyBlockFor = (action) => selfServiceBlock({ event: reg.race_events, wave: reg.race_waves || null, nowMs: Date.now(), zone, action })

    // PERSON-ACCT.4 — ownership must span the whole person group: the
    // registration routinely sits on a SIBLING contact row, not the verified
    // acting one. Unlike the class-booking sibling path (booking-tools.js),
    // which additionally demands corroboration (a shared phone/email) before
    // trusting a Glofox account as the same person, NO extra corroboration is
    // required here: race_registrations is a row this CRM owns outright, and
    // person_group_members is this CRM's OWN assertion that these contact
    // rows are the same human — there is no external system's competing
    // ownership claim to cross-check, the way a Glofox member id is. An
    // unreadable group (`readFailed`) falls back to the original
    // acting-contact-only check, never a confident wrong answer.
    const linkedForOwnership = await linkedAccountsForContact(db, targetContactId)
    const ownerIds = linkedForOwnership.readFailed
      ? [targetContactId]
      : linkedForOwnership.contacts.map((c) => c?.id).filter(Boolean)
    const isOwner = ownerIds.includes(reg.contact_id)

    if (toolName === 'reschedule_event_wave') {
      if (!isOwner) {
        return { error: 'not_yours', message: 'That registration belongs to someone else — hand off to the team.' }
      }
      const policyBlock = policyBlockFor('reschedule')
      if (policyBlock) return policyHandoffResult(policyBlock, 'reschedule')
      const { moveRegistrationWave } = await import('@/lib/race-cancel')
      const result = await moveRegistrationWave(db, reg.id, String(input?.new_wave_id || ''))
      await logEventRequest(db, ctx, {
        kind: 'event_booking',
        status: result.ok ? 'actioned' : 'failed',
        details: { action: 'reschedule_wave', registration_id: reg.id, event_name: reg.race_events.name, new_wave_id: input?.new_wave_id || null, result },
      })
      if (result.ok) {
        return { rescheduled: true, event_name: reg.race_events.name, new_wave_time: input?.new_wave_time || null }
      }
      if (result.error === 'wave_full') {
        return { rescheduled: false, reason: 'wave_full', message: 'That wave is full — offer another wave from the list.' }
      }
      if (result.error === 'wrong_event') {
        return { error: 'wrong_event', message: 'That wave belongs to a different event. A different event is not a cancel and rebook: use list_event_move_options, then move_event_entry.' }
      }
      return { rescheduled: false, reason: result.error, message: 'The move did not go through — relay honestly and offer a handoff.' }
    }

    // cancel_event_registration
    const { registrationPaidCents, cancelRaceRegistration } = await import('@/lib/race-cancel')
    // FINDTEAM.8 (I3) — an unreadable amount is never "free": no cancel, hand off.
    let paidCents
    try {
      paidCents = await registrationPaidCents(db, reg.id)
    } catch {
      return { cancelled: false, reason: 'payment_unknown', message: 'Could not check what was paid for this entry — do not cancel it; hand off to the team.' }
    }
    const decision = classifyEventCancellation({
      isOwner,
      status: reg.status,
      eventDate: String(reg.race_events.race_date),
      paidCents,
      nowMs: Date.now(),
      zone,
    })
    const auditDetails = {
      registration_id: reg.id,
      event_id: reg.race_events.id,
      event_name: input?.event_name || reg.race_events.name,
      event_date: input?.event_date || String(reg.race_events.race_date),
      paid_cents: paidCents,
    }
    // A live, cancellable entry (free or paid) still meets the event's policy
    // first: switched off or inside the cutoff is a hand-off, whatever was paid.
    if (decision.action === 'direct' || decision.action === 'draft') {
      const policyBlock = policyBlockFor('cancel')
      if (policyBlock) return policyHandoffResult(policyBlock, 'cancel')
    }
    if (decision.action === 'direct') {
      const result = await cancelRaceRegistration(db, reg.id)
      await logEventRequest(db, ctx, {
        kind: 'event_cancellation',
        status: result.ok ? 'actioned' : 'failed',
        details: { ...auditDetails, mode: 'auto', result },
      })
      if (result.ok) return { cancelled: true, event_name: auditDetails.event_name, event_date: auditDetails.event_date }
      // FINDTEAM.9 — cancelRaceRegistration refuses a team that solos were
      // placed into (their rows point at it); inherited here, never worked around.
      if (result.error === 'has_placed_solos') {
        return { cancelled: false, reason: 'has_placed_solos', message: 'Other entrants were placed into this team, so it cannot be cancelled from here. Do not cancel it — hand off to the team.' }
      }
      return { cancelled: false, message: 'The cancellation did not go through — relay honestly and offer a handoff.' }
    }
    if (decision.action === 'draft') {
      const draftId = await logEventRequest(db, ctx, {
        kind: 'event_cancellation',
        status: 'pending',
        details: { ...auditDetails, mode: 'draft' },
      })
      const { notifyAgentApprovalRequest } = await import('./approval-notify')
      await notifyAgentApprovalRequest(db, {
        requestId: draftId, locationId: ctx.locationId, kind: 'event_cancellation', customerName: ctx.nameHint,
        summary: [auditDetails.event_name, auditDetails.event_date].filter(Boolean).join(' · ') || 'paid entry cancellation',
      })
      return {
        requested: true,
        message: 'This was a PAID entry, so the team will confirm the cancellation and handle any refund question. Tell the customer they will hear back shortly — never promise a refund.',
      }
    }
    if (decision.reason === 'not_yours') {
      return { error: 'not_yours', message: 'That registration belongs to someone else — hand off to the team.' }
    }
    if (decision.reason === 'already_cancelled') {
      return { cancelled: true, message: 'It was already cancelled — confirm that warmly.' }
    }
    if (decision.reason === 'placed') {
      return { cancelled: false, reason: 'placed', message: 'This person was placed into a team, so their entry now belongs to that team. Do not cancel it — hand off to the team.' }
    }
    return { cancelled: false, reason: decision.reason, message: 'This event has already taken place — nothing to cancel.' }
  }

  return { error: 'unknown_tool', tool: toolName }
}

// Audit-trail writer — same queue/audit table as class bookings (mig
// 264 added the event kinds). Best-effort: an audit hiccup never
// blocks the customer-facing outcome.
async function logEventRequest(db, ctx, { kind, status, details }) {
  try {
    const { data, error } = await db.from('agent_membership_requests').insert({
      location_id: ctx.locationId,
      contact_id: ctx.verifiedContactId || ctx.contactId || null,
      kind,
      channel: ctx.channel || null,
      conversation_id: ctx.conversationId || null,
      details,
      status,
    }).select('id').single()
    if (error) console.warn(`[agent][events] audit insert failed: ${error.message}`)
    return data?.id || null
  } catch (e) {
    console.warn(`[agent][events] audit insert failed: ${e?.message || e}`)
    return null
  }
}
