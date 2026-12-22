// Shared check-in writes (EVENT-CHECKIN.A; host check-in HOSTCHECKIN.1).
//
// The staff routes (/api/events/[id]/checkin, /all) and the host routes
// (/api/host/events/[id]/checkin, /all) resolve the person the same way and
// write the same race_checkins rows, so a check-in means one thing whoever
// taps it. Gating stays in each route: staff by `races` at the event's
// studio, hosts by owning the event.
import { followPlacementForCheckin, isPlacedRedirect, isAlreadyCheckedIn } from './placed-checkin'
import { verifyCheckinToken } from './event-checkin-tokens'
import { parseDoorCode } from './door-code'
import { emitEvent, EVENT_TYPES } from './contact-events'
import { checkinCounts } from './event-checkins'

// Load the registration, confirm it belongs to THIS event, and locate the
// member on its team. Returns { error, status } or
// { member, locationId, registrationId }.
//
// FINDTEAM.8 (I2): a placed solo row is followed to the team entry it joined
// (placed_into_registration_id) and the person's member row THERE (by
// contact, else email), so check-in and its undo land on the team, never on
// the dead solo row. registrationId is the row the check-in belongs to.
export async function resolveCheckinTarget(db, eventId, registrationId, memberId) {
  const { data: reg, error: regErr } = await db
    .from('race_registrations')
    .select('id, race_event_id, status, contact_id, placed_into_registration_id, race_events!inner ( id, location_id, host_id ), teams ( id, team_members ( id, name, email, contact_id ) )')
    .eq('id', registrationId)
    .maybeSingle()
  if (regErr) return { error: 'Could not read the registration', status: 500 }
  if (!reg || reg.race_event_id !== eventId) {
    return { error: 'Registration not found for this event', status: 404 }
  }
  const locationId = reg.race_events?.location_id
  const member = (reg.teams?.team_members || []).find((m) => m.id === memberId)
  if (!member) return { error: 'That person is not on this registration', status: 400 }
  const hostId = reg.race_events?.host_id || null
  if (!isPlacedRedirect(reg)) return { member, locationId, hostId, registrationId, registrationStatus: reg.status }
  const followed = await followPlacementForCheckin(db, {
    eventId,
    placedIntoId: reg.placed_into_registration_id,
    person: { contact_id: member.contact_id || reg.contact_id || null, email: member.email },
  })
  if (!followed.ok) {
    if (followed.reason === 'load_failed') return { error: 'Could not read the registration', status: 500 }
    if (followed.reason === 'not_found') return { error: 'Registration not found for this event', status: 404 }
    return { error: 'That person is not on this registration', status: 400 }
  }
  return { member: followed.member, locationId, hostId, registrationId: followed.registrationId, registrationStatus: followed.registrationStatus }
}

// DOORMODE.1 — a scanned ticket, on the same routes the tap uses.
//
// `code` is whatever the door's camera read: untrusted text. It names a person
// only when it carries a token THIS server signed, for THIS event. Anything
// else (another event's ticket, another host's, a menu's QR, a forged token)
// gets one plain answer and no read or write: "not a ticket for this event".
export const NOT_A_TICKET = { success: false, code: 'not_a_ticket', error: 'That is not a ticket for this event.' }

/** @returns {{ registrationId: string, memberId: string }|null} null = not a ticket for this event */
export function readDoorCode(code, eventId, secret = process.env.SUPABASE_SERVICE_ROLE_KEY) {
  const parsed = parseDoorCode(code)
  if (!parsed || !secret || !eventId) return null
  if (parsed.eventId && parsed.eventId !== eventId) return null
  const payload = verifyCheckinToken(parsed.token, secret)
  if (!payload || payload.eventId !== eventId) return null
  return { registrationId: payload.registrationId, memberId: payload.memberId }
}

/**
 * Write one check-in for a resolved target (resolveCheckinTarget's answer).
 * UNIQUE(registration, member) makes a second tap, a double scan or a replayed
 * offline check-in a no-op: it answers `already` with when the first one was
 * made, writes nothing and emits no second race.checked_in event.
 * @returns {Promise<{ error: object } | { already: boolean, checkedInAt: string|null }>}
 */
export async function writeCheckin(db, r, { eventId, checkedInBy = null, via = null } = {}) {
  const { error } = await db.from('race_checkins').insert({
    race_registration_id: r.registrationId,
    team_member_id: r.member.id,
    contact_id: r.member.contact_id || null,
    location_id: r.locationId,
    checked_in_by: checkedInBy,
  })
  const already = isAlreadyCheckedIn(error)
  if (error && !already) return { error }
  if (already) {
    const { data } = await db
      .from('race_checkins')
      .select('checked_in_at')
      .eq('race_registration_id', r.registrationId)
      .eq('team_member_id', r.member.id)
      .maybeSingle()
    return { already: true, checkedInAt: data?.checked_in_at || null }
  }
  if (r.member.email) {
    await emitEvent({
      db,
      eventType: EVENT_TYPES.RACE_CHECKED_IN,
      contactEmail: r.member.email,
      contactId: r.member.contact_id || null,
      locationId: r.locationId,
      sourceType: 'race_registration',
      sourceId: r.registrationId,
      metadata: { event_id: eventId, team_member_id: r.member.id, ...(via ? { via } : {}) },
    })
  }
  return { already: false, checkedInAt: null }
}

/** The body a check-in route answers with (extra fields only: old readers see `checked_in`). */
export function checkinAnswer(r, written) {
  return {
    checked_in: true,
    already_checked_in: written.already,
    checked_in_at: written.checkedInAt,
    name: r.member.name || r.member.email || 'Attendee',
    race_registration_id: r.registrationId,
    team_member_id: r.member.id,
  }
}

// The columns both door pages and both list routes read an event with.
export const DOOR_EVENT_COLUMNS = `
  waves:race_waves ( id, start_time, label, display_order, capacity ),
  registrations:race_registrations (
    id, status, wave_id, contact_id, placed_into_registration_id,
    teams ( id, name, team_members ( id, name, email, contact_id ) )
  )
`

/** What a list route answers: the door rows, the entries that cannot come in, and the headcount. */
export function doorListAnswer(roster) {
  return {
    registrations: roster.rows,
    others: roster.others,
    counts: checkinCounts(roster.rows.map((r) => ({ status: 'confirmed', team: r.team }))),
  }
}


/**
 * The confirmed door roster of one event, shaped for EventCheckinClient:
 * registrations (confirmed only) with each member's checked_in from
 * race_checkins, wave label/time/order, sorted by wave then team name.
 * `race` carries `waves` and `registrations` (id, status, wave_id,
 * teams ( id, name, team_members ( id, name, email ) )) as both check-in pages
 * select them. Reads race_checkins; returns { rows } or { error }.
 *
 * CHECKINPAID.1 — `{ withPaid: true }` also stamps what each person paid
 * (paidByMember below). DOORMODE.1 — every member also carries `pay` (a
 * label, payStatusByMember) and `checked_in_at`, and `others` lists the
 * entries that cannot come in. The registrations need contact_id and
 * placed_into_registration_id, and team_members contact_id (DOOR_EVENT_COLUMNS).
 * Returns { rows, others } or { error }.
 */
export async function loadCheckinRoster(db, race, { withPaid = false } = {}) {
  const all = race?.registrations || []
  const confirmed = all.filter((r) => r.status === 'confirmed')
  const regIds = confirmed.map((r) => r.id)
  const payments = []
  if (race?.id) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from('race_payments')
        .select('id, race_registration_id, status, amount_cents, refunded_amount_cents, currency, contact_id, contact_email, metadata')
        .eq('race_event_id', race.id)
        .order('id')
        .range(from, from + 999)
      if (error) return { error }
      payments.push(...(data || []))
      if (!data || data.length < 1000) break
    }
  }
  const paid = withPaid ? paidByMember(all, payments.filter((p) => p.status === 'completed')) : new Map()
  const pay = payStatusByMember(all, payments)
  const checked = new Map()
  // Paged inside each chunk of entries (a select returns at most 1,000 rows),
  // on the row's own id. A page that fails fails the read: never a part list.
  for (let i = 0; i < regIds.length; i += 200) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from('race_checkins')
        .select('id, race_registration_id, team_member_id, checked_in_at')
        .in('race_registration_id', regIds.slice(i, i + 200))
        .order('id')
        .range(from, from + 999)
      if (error) return { error }
      for (const c of data || []) checked.set(`${c.race_registration_id}:${c.team_member_id}`, c.checked_in_at || null)
      if (!data || data.length < 1000) break
    }
  }

  const wavesById = new Map((race?.waves || []).map((w) => [w.id, w]))
  const waveOf = (r) => {
    const w = wavesById.get(r.wave_id)
    const time = w?.start_time ? String(w.start_time).slice(0, 5) : null
    return { wave_id: r.wave_id, wave_label: w ? (w.label || time) : null, wave_time: time, _order: w?.display_order ?? 999 }
  }
  const rows = confirmed
    .map((r) => ({
      id: r.id,
      ...waveOf(r),
      team: {
        id: r.teams?.id || null,
        name: r.teams?.name || 'Entry',
        team_members: (r.teams?.team_members || []).map((m) => ({
          id: m.id,
          name: m.name || m.email || 'Member',
          email: m.email || null,
          checked_in: checked.has(`${r.id}:${m.id}`),
          checked_in_at: checked.get(`${r.id}:${m.id}`) ?? null,
          pay: pay.get(`${r.id}:${m.id}`) || 'none',
          ...(withPaid ? paidFields(paid.get(`${r.id}:${m.id}`)) : {}),
        })),
      },
    }))
    .sort((a, b) => a._order - b._order || a.team.name.localeCompare(b.team.name))

  // DOORMODE.1 — entries that cannot come in (never paid for, or cancelled):
  // not on the door list and not counted, but findable by name, so the door
  // can tell "not paid" from "not on the list".
  const others = all
    .filter((r) => r.status === 'pending_payment' || r.status === 'cancelled')
    .map((r) => ({
      id: r.id,
      status: r.status,
      wave_label: waveOf(r).wave_label,
      refunded: entryPayStatus(r, payments.filter((p) => p.race_registration_id === r.id)) === 'refunded',
      team: {
        name: r.teams?.name || 'Entry',
        team_members: (r.teams?.team_members || []).map((m) => ({ id: m.id, name: m.name || m.email || 'Member', email: m.email || null })),
      },
    }))
    .sort((a, b) => a.team.name.localeCompare(b.team.name))
  return { rows, others }
}

/**
 * DOORMODE.1 — what the door list says about an entry's money, from its
 * race_payments rows (any status):
 *   'added'    a hand-added entry (a completed payment flagged metadata.manual_entry)
 *   'refunded' money was taken and all of it went back
 *   'paid'     money was taken and some of it stands
 *   'free'     a completed payment of nothing
 *   'pending'  never paid for (the entry is pending_payment)
 *   'none'     no payment on record (an entry staff made, say)
 * A label only: no amount leaves here.
 */
export function entryPayStatus(reg, payments) {
  const list = payments || []
  const completed = list.filter((p) => p.status === 'completed')
  if (completed.some((p) => p.metadata?.manual_entry)) return 'added'
  let gross = 0
  let back = 0
  for (const p of completed) {
    gross += Number(p.amount_cents) || 0
    back += Number(p.refunded_amount_cents) || 0
  }
  for (const p of list) {
    if (p.status !== 'refunded') continue
    gross += Number(p.amount_cents) || 0
    back += Number(p.amount_cents) || 0
  }
  if (gross > 0) return back >= gross ? 'refunded' : 'paid'
  if (completed.length) return 'free'
  if (reg?.status === 'pending_payment') return 'pending'
  return 'none'
}

/**
 * entryPayStatus per person on the door list, keyed `${registrationId}:${memberId}`.
 * Everyone on a booking shares its status; a placed solo ("Find me a team")
 * paid on their own row, so on the team they joined they carry that row's.
 */
export function payStatusByMember(registrations, payments) {
  const byReg = new Map()
  for (const p of payments || []) {
    if (!p?.race_registration_id) continue
    const list = byReg.get(p.race_registration_id) || []
    list.push(p)
    byReg.set(p.race_registration_id, list)
  }
  const regs = Array.isArray(registrations) ? registrations : []
  const confirmedById = new Map(regs.filter((r) => r.status === 'confirmed').map((r) => [r.id, r]))
  const out = new Map()
  for (const r of confirmedById.values()) {
    const status = entryPayStatus(r, byReg.get(r.id))
    for (const m of r.teams?.team_members || []) out.set(`${r.id}:${m.id}`, status)
  }
  for (const r of regs) {
    if (r.status !== 'placed') continue
    const target = confirmedById.get(r.placed_into_registration_id)
    if (!target) continue
    const status = entryPayStatus(r, byReg.get(r.id))
    if (status === 'none') continue
    const solo = r.teams?.team_members?.[0] || {}
    const who = findMember(target.teams?.team_members || [], { contactId: solo.contact_id || r.contact_id || null, email: solo.email || null })
    if (who) out.set(`${target.id}:${who.id}`, status)
  }
  return out
}

function paidFields(p) {
  return p ? { paid_cents: p.cents, paid_for: p.people, paid_currency: p.currency } : { paid_cents: null, paid_for: null, paid_currency: null }
}

const lower = (s) => String(s ?? '').trim().toLowerCase()

function findMember(members, { contactId, email }) {
  let m = contactId ? members.find((x) => x.contact_id && x.contact_id === contactId) : null
  const e = lower(email)
  if (!m && e) m = members.find((x) => lower(x.email) === e)
  return m || null
}

/**
 * CHECKINPAID.1 — who paid what, keyed `${registrationId}:${memberId}` on the
 * door roster. Completed payments only, less anything refunded; a booking's
 * payments (entry and any date-change top-up) are added together.
 *
 * - A confirmed booking's money sits beside the person who paid it (matched
 *   on the payment's contact, else email; else the booking's contact; else
 *   the first name), with `people` = everyone on that booking.
 * - A placed solo ("Find me a team") keeps the payment on their own row: it
 *   is followed to the team entry they joined and set beside their name
 *   there, the same contact-then-email match the check-in uses.
 *
 * Returns Map<key, { cents, people, currency }>.
 */
export function paidByMember(registrations, payments) {
  const byReg = new Map()
  for (const p of payments || []) {
    if (!p?.race_registration_id) continue
    const net = Math.max(0, (Number(p.amount_cents) || 0) - (Number(p.refunded_amount_cents) || 0))
    const cur = byReg.get(p.race_registration_id) || { cents: 0, currency: p.currency || 'EUR', payer: null }
    cur.cents += net
    if (!cur.payer && (p.contact_id || p.contact_email)) cur.payer = { contactId: p.contact_id || null, email: p.contact_email || null }
    byReg.set(p.race_registration_id, cur)
  }

  const regs = Array.isArray(registrations) ? registrations : []
  const confirmedById = new Map(regs.filter((r) => r.status === 'confirmed').map((r) => [r.id, r]))
  const out = new Map()
  const add = (key, cents, people, currency) => {
    const prev = out.get(key)
    out.set(key, prev ? { cents: prev.cents + cents, people: Math.max(prev.people, people), currency: prev.currency } : { cents, people, currency })
  }

  for (const r of regs) {
    const pay = byReg.get(r.id)
    if (!pay || pay.cents <= 0) continue
    const own = r.teams?.team_members || []
    if (r.status === 'confirmed') {
      if (!own.length) continue
      const who = (pay.payer && findMember(own, pay.payer))
        || (r.contact_id && findMember(own, { contactId: r.contact_id }))
        || own[0]
      add(`${r.id}:${who.id}`, pay.cents, own.length, pay.currency)
    } else if (r.status === 'placed') {
      const target = confirmedById.get(r.placed_into_registration_id)
      if (!target) continue
      const solo = own[0] || {}
      const who = findMember(target.teams?.team_members || [], {
        contactId: solo.contact_id || r.contact_id || pay.payer?.contactId || null,
        email: solo.email || pay.payer?.email || null,
      })
      if (who) add(`${target.id}:${who.id}`, pay.cents, 1, pay.currency)
    }
  }
  return out
}
