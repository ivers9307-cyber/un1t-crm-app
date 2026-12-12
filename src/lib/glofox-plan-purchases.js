// TRIALPRODUCTS.1 — the Glofox plan purchase record (public.glofox_plan_purchases,
// mig 892): which catalogue membership each person holds an instance of at a
// studio, and the dates a source gave for it.
//
// Two sources write it, both through record_glofox_plan_purchases():
//   - the member sync, from the single-member read (GET /2.0/members/{id}):
//       member.membership._id                  the catalogue membership
//       member.membership.user_membership_id   the member's instance of it
//       member.membership.membership_plan_name the plan's own name
//       member.membership.expiry_date          unix seconds
//       member.membership.status               CANCELLED means cancelled; any
//                                              other status says it is not
//     The list payload (GET /2.0/members) carries no usable membership object,
//     so a list-sourced member gives no row.
//   - the Glofox webhook, from a MEMBERSHIP_CREATED / _UPDATED / _DELETED
//     delivery's Payload:
//       Payload.id                             the instance (the entity id)
//       Payload.membership_definition.id       the catalogue membership
//       Payload.user_id                        the member
//       Payload.created                        when the instance was created
//       Payload.status / the _DELETED type     CANCELLED or _DELETED means
//                                              cancelled; any other status on
//                                              another type says it is not
//
// What neither source carries is stored as NULL, never guessed: the member
// read has no start date and no plan code; the webhook has no plan name, no
// plan code and no expiry (its cycle dates are a billing cycle: on a paused
// membership cycle.start_date is the RESUME date). The plan code is filled
// from the studio's catalogue only where that is unambiguous
// (planCodeFromCatalogue).
//
// The same purchase arriving both ways is one row: both parsers key it on
// (location_id, user_membership_id) and the SQL function merges, never
// replacing a known value with NULL. Two fields have their own rule there:
//   - expires_at keeps the FIRST value given. Glofox rolls the expiry forward
//     at every renewal; the row records the end the purchase had when it was
//     first seen, never a renewed one.
//   - cancelled_at follows the record's `is_cancelled` (a field of the record,
//     not a column): true keeps the first cancellation time, false clears it
//     (a reinstated membership), null says nothing.
//
// The contract end date (mig 911) is the one thing a webhook says that the
// member read does not: Payload.contract.end_date is when a live membership is
// due to end. Two answers are kept apart on the row:
//   - the event carried a contract object with an end date (a readable one) or
//     with a null / empty one: it SAID something (contract_end_known true;
//     null is "Glofox says there is no end date");
//   - the event carried no contract object, or a date outside the accepted
//     range or not a date at all: it said NOTHING (contract_end_known false);
//     the stored value stays as it was. The member read always says nothing.
//
// The parsers never throw: a date outside 1 Jan 2000 to 1 Jan 2100 (an expiry
// in microseconds, a "never" sentinel) is stored as NULL, and anything else
// unexpected gives no row.

import { logError, logWarn } from './log.js'

export const PLAN_PURCHASE_WRITE_BATCH = 200
const READ_ID_CHUNK = 100
const READ_PAGE = 1000

export const PLAN_PURCHASE_COLUMNS = 'id, location_id, contact_id, glofox_member_id, user_membership_id, glofox_membership_id, plan_code, plan_name, started_at, expires_at, cancelled_at, contract_end_at, contract_end_seen_at, source, first_seen_at, updated_at'

const REQUIRED = ['location_id', 'glofox_member_id', 'user_membership_id', 'glofox_membership_id', 'source']

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
// An id may arrive as a string or a number; anything else is not an id.
const idText = (v) => (typeof v === 'string' ? text(v) : (typeof v === 'number' && Number.isFinite(v) ? String(v) : null))
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null)

// A date a membership can really carry. Anything outside (unix microseconds
// read as seconds, a far-future "never") is not a date: null, never a throw
// (`new Date(8.64e15 + 1).toISOString()` throws a RangeError).
const MIN_DATE_MS = Date.UTC(2000, 0, 1)
const MAX_DATE_MS = Date.UTC(2100, 0, 1)
const msToIso = (ms) => (Number.isFinite(ms) && ms >= MIN_DATE_MS && ms <= MAX_DATE_MS ? new Date(ms).toISOString() : null)

function unixToIso(v) {
  if (typeof v !== 'number' && typeof v !== 'string') return null
  if (typeof v === 'string' && !v.trim()) return null
  return msToIso(Number(v) * 1000)
}
function isoText(v) {
  if (typeof v !== 'string' || !v.trim()) return null
  return msToIso(new Date(v).getTime())
}
// Glofox spells a cancelled booking CANCELED; accept both for a membership.
const isCancelled = (status) => ['CANCELLED', 'CANCELED'].includes(String(status || '').trim().toUpperCase())
// What a status says of the instance: true cancelled, false not, null when
// the record carries no status (nothing is said, a stored cancellation stays).
const cancelledByStatus = (status) => (text(status) == null ? null : isCancelled(status))
function nowIso(now) {
  const ms = now == null ? NaN : now instanceof Date ? now.getTime() : Number(now)
  return new Date(Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : Date.now()).toISOString()
}
// A parser failure is logged (the error only, never the record) and gives no row.
function parserThrew(which, e) {
  try { logWarn('glofox-plan-purchases', `${which} parser threw; no row`, { error: e?.message || 'threw' }) } catch { /* never throw */ }
  return null
}

/**
 * The purchase row a single-member Glofox record gives, or null when the
 * record carries no membership instance id or no catalogue membership id
 * (the list payload, a lead, a pay-as-you-go record). Pure.
 *
 * @param {object} member  the member object of GET /2.0/members/{id}
 * @param {{ locationId: string, contactId?: string|null, now?: Date|number }} opts
 */
export function planPurchaseFromMember(member, opts) {
  try {
    return memberPurchase(member, opts ?? {})
  } catch (e) {
    return parserThrew('member', e)
  }
}

function memberPurchase(member, { locationId, contactId = null, now } = {}) {
  const m = obj(member)
  const mem = obj(m?.membership)
  if (!m || !mem || !locationId) return null
  const memberId = idText(m._id) || idText(m.id) || idText(m.member_id)
  const userMembershipId = text(mem.user_membership_id)
  const membershipId = idText(mem._id)
  if (!memberId || !userMembershipId || !membershipId) return null
  const cancelled = cancelledByStatus(mem.status)
  return {
    location_id: locationId,
    contact_id: contactId || null,
    glofox_member_id: memberId,
    user_membership_id: userMembershipId,
    glofox_membership_id: membershipId,
    plan_code: null,
    plan_name: text(mem.membership_plan_name),
    started_at: null,
    expires_at: unixToIso(mem.expiry_date),
    cancelled_at: cancelled === true ? nowIso(now) : null,
    is_cancelled: cancelled,
    contract_end_at: null,
    contract_end_known: false,
    source: 'sync',
  }
}

function webhookEventType(payload) {
  const raw = payload.event_type ?? payload.eventType ?? payload.type ?? payload.Type ?? payload.event
  return typeof raw === 'string' ? raw.trim().toUpperCase().replace(/[.\-]/g, '_') : ''
}

/**
 * The purchase row a Glofox MEMBERSHIP_* webhook delivery gives, or null for
 * any other event and for a payload with no entity id, no
 * membership_definition.id or no member id. Pure.
 *
 * @param {object} payload  the whole delivery ({ Type, Payload, Metadata })
 * @param {{ locationId: string, contactId?: string|null, now?: Date|number }} opts
 */
export function planPurchaseFromWebhook(payload, opts) {
  try {
    return webhookPurchase(payload, opts ?? {})
  } catch (e) {
    return parserThrew('webhook', e)
  }
}

// The event type and Payload of a MEMBERSHIP_* delivery, or null for any other
// event or a delivery with no Payload.
function membershipEvent(payload) {
  const ev = obj(payload)
  if (!ev) return null
  const type = webhookEventType(ev)
  if (!['MEMBERSHIP_CREATED', 'MEMBERSHIP_UPDATED', 'MEMBERSHIP_DELETED'].includes(type)) return null
  const p = obj(ev.Payload) || obj(ev.payload)
  return p ? { type, p } : null
}

// What a Payload says of the contract end: { contract_end_at, contract_end_known }.
// Known only when Payload.contract is an object that carries end_date as null,
// an empty string or a date inside the accepted range.
function contractEndOf(p) {
  const contract = obj(p.contract)
  const none = { contract_end_at: null, contract_end_known: false }
  if (!contract || !('end_date' in contract)) return none
  const v = contract.end_date
  if (v == null || (typeof v === 'string' && !v.trim())) return { contract_end_at: null, contract_end_known: true }
  const at = isoText(v)
  return at ? { contract_end_at: at, contract_end_known: true } : none
}

/**
 * What a MEMBERSHIP_* delivery says of the contract end date, or null when it
 * is not a membership delivery with an entity id or says nothing about the
 * contract (see contractEndOf). Pure; never throws.
 *
 * @param {object} payload  the whole delivery ({ Type, Payload, Metadata })
 * @returns {{ user_membership_id: string, contract_end_at: string|null }|null}
 */
export function contractEndFromWebhook(payload) {
  try {
    const m = membershipEvent(payload)
    const userMembershipId = m ? idText(m.p.id) : null
    if (!m || !userMembershipId) return null
    const { contract_end_at, contract_end_known } = contractEndOf(m.p)
    return contract_end_known ? { user_membership_id: userMembershipId, contract_end_at } : null
  } catch (e) {
    return parserThrew('contract end', e)
  }
}

function webhookPurchase(payload, { locationId, contactId = null, now } = {}) {
  if (!obj(payload) || !locationId) return null
  const m = membershipEvent(payload)
  if (!m) return null
  const { type, p } = m
  const userMembershipId = idText(p.id)
  const membershipId = idText(obj(p.membership_definition)?.id)
  const memberId = idText(p.user_id) || idText(obj(p.user)?.id)
  if (!userMembershipId || !membershipId || !memberId) return null
  // A delete is a cancellation whatever status it carries; otherwise the status says.
  const cancelled = type === 'MEMBERSHIP_DELETED' ? true : cancelledByStatus(p.status)
  return {
    location_id: locationId,
    contact_id: contactId || null,
    glofox_member_id: memberId,
    user_membership_id: userMembershipId,
    glofox_membership_id: membershipId,
    plan_code: null,
    plan_name: null,
    started_at: isoText(p.created),
    expires_at: null,
    cancelled_at: cancelled === true ? (isoText(p.modified) || nowIso(now)) : null,
    is_cancelled: cancelled,
    ...contractEndOf(p),
    source: 'webhook',
  }
}

/**
 * The plan code of a catalogue membership's plan, only where it is certain:
 * the membership has exactly one plan, or exactly one of its plans carries
 * the member's plan name. Otherwise null. Pure.
 *
 * @param {Array<{code?: string, name?: string}>} plans  glofox_memberships.plans
 * @param {string|null} planName                          the purchase's plan_name
 */
export function planCodeFromCatalogue(plans, planName) {
  const withCode = (Array.isArray(plans) ? plans : []).filter((p) => obj(p) && text(p.code))
  if (withCode.length === 1) return text(withCode[0].code)
  const wanted = text(planName)?.toLowerCase()
  if (!wanted) return null
  const named = withCode.filter((p) => text(p.name)?.toLowerCase() === wanted)
  return named.length === 1 ? text(named[0].code) : null
}

const isWritable = (r) => !!obj(r) && REQUIRED.every((k) => text(r[k]))
const keyOf = (r) => `${r.location_id}|${r.user_membership_id}`

function chunk(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * Fill plan_code on rows that have none, from the studio's catalogue
 * (glofox_memberships.plans): one read per studio and 100 memberships. Best effort: a failed read leaves the codes
 * empty and is logged; it never throws. Returns new row objects.
 */
export async function fillPlanCodes(db, rows) {
  const list = (Array.isArray(rows) ? rows : []).filter(isWritable)
  const wanting = list.filter((r) => !text(r.plan_code))
  if (wanting.length === 0) return list
  const plansByKey = new Map()
  const byLocation = new Map()
  for (const r of wanting) {
    if (!byLocation.has(r.location_id)) byLocation.set(r.location_id, new Set())
    byLocation.get(r.location_id).add(r.glofox_membership_id)
  }
  try {
    for (const [locationId, ids] of byLocation) {
      for (const part of chunk([...ids], READ_ID_CHUNK)) {
        const { data, error } = await db.from('glofox_memberships')
          .select('glofox_membership_id, location_id, plans')
          .eq('location_id', locationId)
          .in('glofox_membership_id', part)
        if (error) throw new Error(error.message)
        for (const c of data || []) plansByKey.set(`${locationId}|${c.glofox_membership_id}`, c.plans)
      }
    }
  } catch (e) {
    logWarn('glofox-plan-purchases', 'catalogue unreadable; plan codes left empty', { error: e?.message || 'threw', rows: wanting.length })
    return list
  }
  return list.map((r) => (text(r.plan_code)
    ? r
    : { ...r, plan_code: planCodeFromCatalogue(plansByKey.get(`${r.location_id}|${r.glofox_membership_id}`), r.plan_name) }))
}

// What a record says of the instance: its own is_cancelled, else (a record
// that only carries a time) cancelled; else nothing.
const saysCancelled = (r) => (r.is_cancelled === true || r.is_cancelled === false ? r.is_cancelled : (r.cancelled_at ? true : null))

// Two records of one instance in a batch: one row, the later record's values
// where it has them, the same rules the SQL function applies across calls
// (the first expiry is kept; the later record decides whether it is cancelled).
function mergeBatch(rows) {
  const byKey = new Map()
  for (const r of rows) {
    const prev = byKey.get(keyOf(r))
    if (!prev) { byKey.set(keyOf(r), { ...r }); continue }
    const sameMembership = prev.glofox_membership_id === r.glofox_membership_id
    byKey.set(keyOf(r), {
      ...prev,
      contact_id: r.contact_id ?? prev.contact_id ?? null,
      glofox_member_id: r.glofox_member_id,
      glofox_membership_id: r.glofox_membership_id,
      plan_code: sameMembership ? (r.plan_code ?? prev.plan_code ?? null) : (r.plan_code ?? null),
      plan_name: sameMembership ? (r.plan_name ?? prev.plan_name ?? null) : (r.plan_name ?? null),
      started_at: r.started_at ?? prev.started_at ?? null,
      expires_at: prev.expires_at ?? r.expires_at ?? null,
      cancelled_at: r.is_cancelled === false ? null
        : r.is_cancelled === true ? (prev.cancelled_at ?? r.cancelled_at ?? null)
          : prev.cancelled_at,
      is_cancelled: r.is_cancelled ?? prev.is_cancelled,
      // The later record that SAID something about the contract wins both fields.
      contract_end_at: r.contract_end_known === true ? (r.contract_end_at ?? null) : (prev.contract_end_at ?? null),
      contract_end_known: r.contract_end_known === true || prev.contract_end_known === true,
    })
  }
  return [...byKey.values()]
}

const toRow = (r) => {
  const cancelled = saysCancelled(r)
  return {
    location_id: r.location_id,
    contact_id: r.contact_id || null,
    glofox_member_id: r.glofox_member_id,
    user_membership_id: r.user_membership_id,
    glofox_membership_id: r.glofox_membership_id,
    plan_code: text(r.plan_code),
    plan_name: text(r.plan_name),
    started_at: r.started_at || null,
    expires_at: r.expires_at || null,
    // A record that says "not cancelled" never carries a time.
    cancelled_at: cancelled === false ? null : (r.cancelled_at || null),
    is_cancelled: cancelled,
    contract_end_at: r.contract_end_known === true ? (r.contract_end_at || null) : null,
    contract_end_known: r.contract_end_known === true,
    source: r.source,
  }
}

/**
 * Upsert purchase rows on (location_id, user_membership_id) through
 * record_glofox_plan_purchases (mig 892), in batches: one round trip per
 * batch. Nulls and half rows are dropped. Throws on a write error.
 *
 * `inserted` names the instances that did not exist before (the function's
 * own answer), so a caller looks up a plan code only for a new one.
 *
 * @returns {Promise<{ written: number, inserted: Array<{ location_id: string, user_membership_id: string }> }>}
 */
export async function recordPlanPurchases(db, rows) {
  const list = mergeBatch((Array.isArray(rows) ? rows : []).filter(isWritable).map(toRow))
  let written = 0
  const inserted = []
  for (const part of chunk(list, PLAN_PURCHASE_WRITE_BATCH)) {
    const { data, error } = await db.rpc('record_glofox_plan_purchases', { p_rows: part })
    if (error) throw new Error(`glofox_plan_purchases write failed: ${error.message}`)
    written += Number(obj(data)?.written) || 0
    for (const k of Array.isArray(obj(data)?.inserted) ? data.inserted : []) {
      if (text(k?.location_id) && text(k?.user_membership_id)) inserted.push({ location_id: k.location_id, user_membership_id: k.user_membership_id })
    }
  }
  return { written, inserted }
}

/**
 * The best-effort door for the sync and the webhook: write, and never throw.
 * A failure is logged at error level under `scope` (ids and counts only) and
 * reported as { ok: false, error }, so the caller's own work is never failed
 * by it.
 *
 * Round trips: ONE for instances the table already holds (every booking
 * webhook re-syncs its member, so this is the steady state). Only an instance
 * the write INSERTED, and that came with no plan code, costs more: one
 * catalogue read (fillPlanCodes) and, when the catalogue can name the code, a
 * second write that fills it. That follow-up is best effort on its own: the
 * purchase is already recorded, so its failure is a warning and the answer is
 * still ok. A plan code is therefore looked up once, when the instance is
 * first seen.
 *
 * @returns {Promise<{ ok: boolean, written: number, error?: string }>}
 */
export async function recordPlanPurchasesSafely(db, rows, { scope = 'glofox-plan-purchases', locationId = null } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(isWritable)
  if (list.length === 0) return { ok: true, written: 0 }
  let written = 0
  let inserted = []
  try {
    ({ written, inserted } = await recordPlanPurchases(db, list))
  } catch (e) {
    const error = e?.message || 'threw'
    logError(scope, 'Glofox plan purchases not recorded', { locationId, rows: list.length, error })
    return { ok: false, written: 0, error }
  }
  try {
    const isNew = new Set(inserted.map(keyOf))
    // The batch as it was written (one record per instance), new and codeless only.
    const wanting = mergeBatch(list.map(toRow)).filter((r) => isNew.has(keyOf(r)) && !text(r.plan_code))
    if (wanting.length > 0) {
      const named = (await fillPlanCodes(db, wanting)).filter((r) => text(r.plan_code))
      if (named.length > 0) await recordPlanPurchases(db, named)
    }
  } catch (e) {
    logWarn(scope, 'Glofox plan codes not filled for new purchases', { locationId, rows: inserted.length, error: e?.message || 'threw' })
  }
  return { ok: true, written }
}

/**
 * The purchase rows at one studio for a set of contacts: chunked by contact,
 * paged past the 1,000-row cap, oldest first. Throws on a read error.
 *
 * @param {{ locationId: string, contactIds: string[] }} args
 */
export async function readPlanPurchases(db, { locationId, contactIds } = {}) {
  if (!locationId) throw new Error('readPlanPurchases: locationId is required')
  if (!Array.isArray(contactIds)) throw new Error('readPlanPurchases: contactIds must be an array')
  const ids = [...new Set(contactIds.filter((c) => typeof c === 'string' && c))]
  const out = []
  for (const part of chunk(ids, READ_ID_CHUNK)) {
    for (let from = 0; ; from += READ_PAGE) {
      const { data, error } = await db.from('glofox_plan_purchases')
        .select(PLAN_PURCHASE_COLUMNS)
        .eq('location_id', locationId)
        .in('contact_id', part)
        .order('first_seen_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + READ_PAGE - 1)
      if (error) throw new Error(`glofox_plan_purchases read failed: ${error.message}`)
      out.push(...(data || []))
      if (!data || data.length < READ_PAGE) break
    }
  }
  return out
}
