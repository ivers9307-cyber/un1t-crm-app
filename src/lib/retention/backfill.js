// @ts-check
// RETAIN.4 — rebuilds one studio's daily member record for the days before the cron began,
// from the history the CRM already holds, so warning rules can be tested against who
// really left. Run by hand through scripts/backfill-member-days.run.js; nothing schedules it.
//
// A past Glofox day (glofoxBasesOn): who held a time membership at the start of that studio
// day. The contact's status, type and state today, wound back through their
// membership_transitions (each change's "before" held until it), and never a day before the
// contact's own record was created: the transitions trigger fires on an update only, so a
// contact inserted already holding a membership has no transition. Contacts whose history
// does not chain (glofoxChainBroken) are counted, not changed. There is no Trial products
// test on a past day: the studio lists none today, and most purchase rows carry no start
// date, so a past day's membership cannot be matched to a product.
// A past un1t.online day (un1tBasesOn): each subscription is an interval, from the day it
// was created to the earlier of its own end and the person's studio row end (un1tIntervals).
// Neither platform keeps a history of end dates or charges, so leaving_on and period_end are
// unknown on every rebuilt row; at un1t.online standing is too (a pause or a debt that has
// since ended is not on record). next_booking_on is unknown and no cross-check runs
// (shapeMemberDayRows with backfilled true).
//
// Days are rebuilt oldest first, so member_since carries and each day's changes look back
// over the ok days before it, and each is written as the cron writes a day: the run row
// marked unfinished first, ok last, both with backfilled true. A day that holds a run the
// cron wrote is never touched, and a day of today or later, or before the platform's history
// (BACKFILL_START), is refused. Then the live days that look back into rebuilt days have
// their changes worked out again, and every live row's inexact member_since is carried
// again (sinceCarry). Every read happens before the first write, and any failed read
// throws; a failed write throws and leaves its day marked unfinished, and a re-run
// finishes the job. Running twice gives what running once gives. Nothing logged or
// returned names a person: ids, dates and counts only.
import { addDaysIn, dayStartMsIn, dayStrIn, strictDayStartMsIn, zoneOfLocation } from '@/lib/location-time'
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { contactsAtStudio } from '@/lib/contact-studios'
import { GLOFOX_MEMBER_STATUSES } from '@/lib/audience-fact-loaders'
import { intervalMonths } from '@/lib/membership/billing-interval'
import { GLOFOX_STANDING } from '@/lib/membership/reads/glofox-member-days'
import { STANDING_STATUSES, cycleMonthsOf, isTrialSub, loadUn1tTrialProductIds } from '@/lib/membership/reads/un1t-online-member-days'
import { dearestSub } from '@/lib/membership/reads/un1t-online-radar-shape'
import { freshCutoff } from '@/lib/un1t-online-freshness'
import { loadPersonGroups, rollUpPeople } from './person-rollup'
import { loadBookingsBetween } from './attendance-facts'
import { CHANGE_LOOKBACK_OK_DAYS, diffMemberDays, lookbackOf } from './member-changes'
import { OPEN_CANCEL_STATUSES, PREV_COLUMNS, chunks, must, shapeMemberDayRows, sinceCarry } from './member-day-write'

/** @typedef {import('./person-rollup.js').MemberBase} MemberBase */
/** @typedef {{ status: string | null, type: string | null, state: string | null }} GlofoxTriple */
/** @typedef {{ rows: MemberBase[], unrecognised: number }} PastDay */
/** @typedef {{ chain_breaks: number | null, cut_at_creation: number | null }} HistoryChecks */

/** The first day each platform's record is rebuilt from. */
export const BACKFILL_START = Object.freeze({ glofox: '2026-08-01', un1t_online: '2026-10-16' })

const SOURCES = Object.keys(BACKFILL_START)
const UPSERT_CHUNK = 500
const DELETE_CHUNK = 200
/** Days a read of stored member_days rows asks for at once, and the rows it may return. */
const DAY_CHUNK = 7
const DAY_ROW_CAP = 50000
const GLOFOX_CONTACT_COLS = 'id, created_at, glofox_membership_status, glofox_membership_type, glofox_membership_state, glofox_membership_plan, glofox_membership_price_cents, glofox_billing_interval, person_group_id'
const TRANSITION_COLS = 'id, contact_id, occurred_at, prev_status, new_status, prev_type, new_type, prev_state, new_state, kind, price_cents, billing_interval'
const UN1T_SUB_COLS = 'id, un1t_id, contact_id, product_id, product_title, status, price_cents, billing_interval, billing_interval_count, paused_at, past_due_at, remote_created_at, remote_updated_at, synced_at'
const memberStatuses = /** @type {readonly unknown[]} */ (GLOFOX_MEMBER_STATUSES)
const standingStatuses = /** @type {readonly unknown[]} */ (STANDING_STATUSES)

/** @param {unknown} v */
const msOf = (v) => {
  const n = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : null
}
/** The studio day of an instant, or null. @param {unknown} v @param {string} zone */
const dayOf = (v, zone) => {
  const ms = msOf(v)
  return ms == null ? null : dayStrIn(ms, zone)
}
const present = (/** @type {unknown} */ v) => (v == null || v === '' ? null : String(v))
const cmp = (/** @type {string} */ a, /** @type {string} */ b) => (a < b ? -1 : a > b ? 1 : 0)
/** @param {unknown} price @param {number | null} cycle */
const monthlyOf = (price, cycle) => (cycle != null && price != null && Number.isFinite(Number(price)) ? Math.round(Number(price) / cycle) : null)
/** @param {GlofoxTriple} t */
const holdsTimeMembership = (t) => memberStatuses.includes(t.status) && t.type === 'time'

// ── A past Glofox day ───────────────────────────────────────────────────────

/**
 * Pure. A contact's Glofox status, type and state at an instant: the `prev_*` of the first
 * transition after it, else the current values.
 * @param {string} atIso
 * @param {{ status?: string | null, type?: string | null, state?: string | null }} current
 * @param {any[]} transitions  the contact's membership_transitions, in any order
 * @returns {GlofoxTriple}
 */
export function glofoxTripleAt(atIso, current, transitions) {
  const at = Date.parse(atIso)
  let next = null
  let nextMs = Infinity
  for (const t of transitions ?? []) {
    const ms = msOf(t.occurred_at)
    if (ms == null || ms <= at || ms >= nextMs) continue
    next = t
    nextMs = ms
  }
  if (!next) return { status: current.status ?? null, type: current.type ?? null, state: current.state ?? null }
  return { status: next.prev_status ?? null, type: next.prev_type ?? null, state: next.prev_state ?? null }
}

/** The contact's status, type and state today. @param {any} c @returns {GlofoxTriple} */
const currentTriple = (c) => ({ status: c.glofox_membership_status ?? null, type: c.glofox_membership_type ?? null, state: c.glofox_membership_state ?? null })

/** @param {any} t */
const byOccurred = (t) => [msOf(t.occurred_at) ?? -Infinity, String(t.id ?? '')]

/**
 * Pure. Whether a contact's membership_transitions fail to chain: a change whose
 * `prev_status/prev_type/prev_state` is not the change before's `new_*`, or a last change whose
 * `new_*` is not the contact's current values. No transitions at all is not broken.
 * @param {{ status?: string | null, type?: string | null, state?: string | null }} current
 * @param {any[]} transitions  in any order
 */
export function glofoxChainBroken(current, transitions) {
  const list = [...(transitions ?? [])].sort((a, b) => {
    const [am, ai] = byOccurred(a)
    const [bm, bi] = byOccurred(b)
    return am !== bm ? /** @type {number} */ (am) - /** @type {number} */ (bm) : cmp(/** @type {string} */ (ai), /** @type {string} */ (bi))
  })
  /** @param {unknown} x @param {unknown} y */
  const same = (x, y) => (x ?? null) === (y ?? null)
  for (let i = 1; i < list.length; i++) {
    const [was, now] = [list[i - 1], list[i]]
    if (!same(now.prev_status, was.new_status) || !same(now.prev_type, was.new_type) || !same(now.prev_state, was.new_state)) return true
  }
  const last = list[list.length - 1]
  if (!last) return false
  return !same(last.new_status, current.status) || !same(last.new_type, current.type) || !same(last.new_state, current.state)
}

/**
 * The latest recurring_start on or before `day` with no recurring_cancel after it on or before
 * `day`, as a studio day; else null.
 * @param {string} day @param {any[]} own @param {string} zone
 */
function glofoxSinceOn(day, own, zone) {
  let startMs = null
  let cancelMs = null
  for (const t of own) {
    const ms = msOf(t.occurred_at)
    if (ms == null || dayStrIn(ms, zone) > day) continue
    if (t.kind === 'recurring_start' && (startMs == null || ms > startMs)) startMs = ms
    if (t.kind === 'recurring_cancel' && (cancelMs == null || ms > cancelMs)) cancelMs = ms
  }
  return startMs != null && (cancelMs == null || cancelMs <= startMs) ? dayStrIn(startMs, zone) : null
}

/**
 * Pure. The members of a past Glofox day, and how many held a time membership in a state
 * GLOFOX_STANDING does not know.
 * @param {string} day
 * @param {{ zone: string, contacts: any[], transitionsByContact: Map<string, any[]> }} input
 * @returns {PastDay}
 */
function glofoxDayOn(day, { zone, contacts, transitionsByContact }) {
  const atIso = new Date(dayStartMsIn(day, zone)).toISOString()
  /** @type {MemberBase[]} */
  const rows = []
  let unrecognised = 0
  for (const c of [...contacts].sort((a, b) => cmp(String(a.id), String(b.id)))) {
    // No row before the day the contact's own record was created (null: always there).
    const created = dayOf(c.created_at, zone)
    if (created != null && day < created) continue
    const own = transitionsByContact.get(String(c.id)) ?? []
    const current = currentTriple(c)
    const then = glofoxTripleAt(atIso, current, own)
    if (!holdsTimeMembership(then)) continue
    const state = then.state
    if (typeof state !== 'string' || !Object.hasOwn(GLOFOX_STANDING, state)) { unrecognised += 1; continue }

    const unknown = ['leaving_on', 'period_end']
    let planName = null
    let cycle
    let price
    if (holdsTimeMembership(current)) {
      planName = c.glofox_membership_plan ?? null
      cycle = intervalMonths(c.glofox_billing_interval)
      price = c.glofox_membership_price_cents
    } else {
      // Gone today: the plan is not on record, the price is the one stamped on their last change.
      unknown.push('plan_name')
      const last = own.reduce((best, t) => ((msOf(t.occurred_at) ?? -Infinity) > (msOf(best?.occurred_at) ?? -Infinity) ? t : best), null)
      cycle = intervalMonths(last?.billing_interval)
      price = last?.price_cents
    }
    rows.push({
      contact_id: String(c.id),
      standing: /** @type {'active'|'paused'|'behind'} */ (GLOFOX_STANDING[/** @type {'active'|'paused'|'locked'} */ (state)]),
      leaving_on: null,
      plan_name: planName,
      monthly_value_cents: monthlyOf(price, cycle),
      cycle_months: cycle,
      period_end: null,
      member_since: glofoxSinceOn(day, own, zone),
      platform_attended_30d: null,
      platform_counter_at: null,
      person_group_id: c.person_group_id ?? null,
      unknown,
    })
  }
  return { rows, unrecognised }
}

/**
 * Pure. MemberBase rows for a past Glofox day.
 * @param {string} day
 * @param {{ zone: string, contacts: any[], transitionsByContact: Map<string, any[]> }} input
 * @returns {MemberBase[]}
 */
export function glofoxBasesOn(day, input) {
  return glofoxDayOn(day, input).rows
}

// ── A past un1t.online day ──────────────────────────────────────────────────

/**
 * @typedef {object} Un1tPastInput
 * @property {string} zone
 * @property {any[]} subscriptions                 every un1t_subscriptions row of the studio
 * @property {Map<string, string|null>} endedByContact  contact_studios.membership_ended_at: can only bring a subscription's end earlier
 * @property {Set<string>} freshIds                ids of the rows the latest pull saw (freshCutoff)
 * @property {Set<string>} trialProductIds
 * @property {Map<string, string|null>} groupOf     contact id -> person_group_id
 */

/**
 * Each subscription that is not a Trial product and has a start, as an interval of studio
 * days: from the day it was created to the day it ended (not a member on the end day). A row
 * the latest pull saw in a status that holds a membership has no end. Any other row ends on
 * the EARLIER of its own last word (a row in another status: its last update, else its last
 * pull; a row still in a holding status that the pull stopped returning: the last pull that
 * saw it, else its last update) and the day the contact's studio row says their membership
 * ended, when that is set and not before the start. The studio row is one date per person,
 * so it can only bring an end earlier, never stretch an older subscription to a later end.
 * With neither date the row covers no day.
 * @param {Un1tPastInput} input
 */
function un1tIntervals({ zone, subscriptions, endedByContact, freshIds, trialProductIds }) {
  const out = []
  for (const sub of subscriptions) {
    if (isTrialSub(sub, trialProductIds)) continue
    const start = dayOf(sub.remote_created_at, zone)
    if (start == null) continue
    const contactId = present(sub.contact_id)
    const holding = standingStatuses.includes(sub.status)
    let end = null
    if (!(freshIds.has(String(sub.id)) && holding)) {
      const ownEnd = holding
        ? dayOf(sub.synced_at, zone) ?? dayOf(sub.remote_updated_at, zone)
        : dayOf(sub.remote_updated_at, zone) ?? dayOf(sub.synced_at, zone)
      const ended = contactId == null ? null : dayOf(endedByContact.get(contactId), zone)
      const studioEnd = ended != null && ended >= start ? ended : null
      end = ownEnd != null && studioEnd != null ? (ownEnd < studioEnd ? ownEnd : studioEnd) : ownEnd ?? studioEnd ?? start
    }
    out.push({ sub, contactId, start, end })
  }
  return out
}

/**
 * Pure. The members of a past un1t.online day, and how many covering subscriptions have no contact.
 * @param {string} day
 * @param {Un1tPastInput} input
 * @returns {PastDay}
 */
function un1tDayOn(day, input) {
  const { zone, groupOf } = input
  const intervals = un1tIntervals(input)
  /** @type {Map<string, any[]>} */
  const covering = new Map()
  /** @type {Map<string, string>} */
  const firstStart = new Map()
  let unrecognised = 0
  for (const { sub, contactId, start, end } of intervals) {
    if (start > day || (end != null && day >= end)) continue
    if (contactId == null) { unrecognised += 1; continue }
    // member_since: the earliest start among the subscriptions that cover the day, as the live
    // adapter takes it over the live ones, so a re-join starts a new run.
    if (!firstStart.has(contactId) || start < /** @type {string} */ (firstStart.get(contactId))) firstStart.set(contactId, start)
    const list = covering.get(contactId)
    if (list) list.push(sub)
    else covering.set(contactId, [sub])
  }

  /** @type {MemberBase[]} */
  const rows = []
  for (const contactId of [...covering.keys()].sort(cmp)) {
    const subs = /** @type {any[]} */ (covering.get(contactId))
    const behind = subs.some((s) => { const d = dayOf(s.past_due_at, zone); return d != null && d <= day })
    const running = subs.some((s) => { const d = dayOf(s.paused_at, zone); return d == null || d > day })
    const plan = /** @type {any} */ (dearestSub(subs))
    const cycle = cycleMonthsOf(plan)
    rows.push({
      contact_id: contactId,
      standing: behind ? 'behind' : running ? 'active' : 'paused',
      leaving_on: null,
      plan_name: present(plan?.product_title),
      monthly_value_cents: monthlyOf(plan?.price_cents, cycle),
      cycle_months: cycle,
      period_end: null,
      member_since: firstStart.get(contactId) ?? null,
      platform_attended_30d: null,
      platform_counter_at: null,
      person_group_id: groupOf.get(contactId) ?? null,
      unknown: ['leaving_on', 'period_end', 'standing'],
    })
  }
  return { rows, unrecognised }
}

/**
 * Pure. MemberBase rows for a past un1t.online day.
 * @param {string} day
 * @param {Un1tPastInput} input
 * @returns {MemberBase[]}
 */
export function un1tBasesOn(day, input) {
  return un1tDayOn(day, input).rows
}

// ── Cancellation requests on a past day ─────────────────────────────────────

/**
 * Pure. The dates of the cancellation requests open on a past day: made on or before it, and
 * still open today or decided after it. The latest date wins when a person has several.
 * @param {string} day
 * @param {Array<{ contact_id: string | null, status: string, created_at: string, decided_at: string | null }>} requests  the studio's cancellation requests
 * @param {string} zone
 * @returns {Map<string, string>}  contact_id → 'YYYY-MM-DD'
 */
export function cancelRequestsOn(day, requests, zone) {
  /** @type {Map<string, string>} */
  const out = new Map()
  for (const r of requests) {
    if (!r.contact_id) continue
    const on = dayOf(r.created_at, zone)
    if (on == null || on > day) continue
    const decided = dayOf(r.decided_at, zone)
    if (!(OPEN_CANCEL_STATUSES.includes(r.status) || (decided != null && decided > day))) continue
    const had = out.get(r.contact_id)
    if (!had || on > had) out.set(r.contact_id, on)
  }
  return out
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** @param {{ ok: boolean, rows?: any[], error?: string }} result */
function studioRows(result) {
  if (!result.ok) throw new Error(result.error || 'contact_studios read failed')
  return result.rows ?? []
}

/**
 * Everything a past Glofox day is worked out from: the studio's relationship contacts and
 * every transition of theirs (read by contact, never by the transition's location_id, which
 * is the contact's home studio), and the checks on them for a rebuild from `start`: how many
 * histories do not chain, and how many contacts held a membership at the start of the day
 * their record was created, after `start`, and so lose the rebuilt days before it.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string} zone
 * @param {string} start
 * @returns {Promise<{ dayOn: (day: string) => PastDay, checks: HistoryChecks }>}
 */
async function readGlofoxHistory(db, locationId, zone, start) {
  const ids = [...new Set(studioRows(await contactsAtStudio(db, locationId)).map((r) => String(r.contact_id)))].sort(cmp)
  const contacts = await selectAllByKeys(ids, (keys, from, to) => db
    .from('contacts').select(GLOFOX_CONTACT_COLS).in('id', keys).order('id').range(from, to))
  const transitions = await selectAllByKeys(ids, (keys, from, to) => db
    .from('membership_transitions').select(TRANSITION_COLS).in('contact_id', keys).order('id').range(from, to))
  /** @type {Map<string, any[]>} */
  const transitionsByContact = new Map()
  for (const t of transitions) {
    const list = transitionsByContact.get(String(t.contact_id))
    if (list) list.push(t)
    else transitionsByContact.set(String(t.contact_id), [t])
  }
  let chainBreaks = 0
  let cutAtCreation = 0
  for (const c of contacts) {
    const own = transitionsByContact.get(String(c.id)) ?? []
    if (glofoxChainBroken(currentTriple(c), own)) chainBreaks += 1
    const created = dayOf(c.created_at, zone)
    if (created != null && created > start
      && holdsTimeMembership(glofoxTripleAt(new Date(dayStartMsIn(created, zone)).toISOString(), currentTriple(c), own))) cutAtCreation += 1
  }
  return {
    dayOn: (day) => glofoxDayOn(day, { zone, contacts, transitionsByContact }),
    checks: { chain_breaks: chainBreaks, cut_at_creation: cutAtCreation },
  }
}

/**
 * Everything a past un1t.online day is worked out from: every subscription row of the studio,
 * which of them the latest pull saw, the Trial products, the contacts' studio rows and groups.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string} zone
 * @returns {Promise<{ dayOn: (day: string) => PastDay, checks: HistoryChecks }>}
 */
async function readUn1tHistory(db, locationId, zone) {
  const cutoffIso = await freshCutoff(db, 'un1t_subscriptions', locationId)
  const subscriptions = await selectAll((from, to) => db
    .from('un1t_subscriptions').select(UN1T_SUB_COLS).eq('location_id', locationId).order('id').range(from, to))
  const cutoffMs = cutoffIso == null ? null : Date.parse(cutoffIso)
  const freshIds = new Set(subscriptions
    .filter((s) => cutoffMs != null && (msOf(s.synced_at) ?? -Infinity) >= cutoffMs)
    .map((s) => String(s.id)))
  const trialProductIds = await loadUn1tTrialProductIds(db, locationId)
  const contactIds = [...new Set(subscriptions.map((s) => present(s.contact_id)).filter((id) => id != null))].sort(cmp)
  const endedByContact = new Map(studioRows(await contactsAtStudio(db, locationId, { contactIds: /** @type {any} */ (contactIds) }))
    .map((r) => [String(r.contact_id), r.membership_ended_at ?? null]))
  const contacts = await selectAllByKeys(contactIds, (keys, from, to) => db
    .from('contacts').select('id, person_group_id').in('id', keys).order('id').range(from, to))
  const groupOf = new Map(contacts.map((c) => [String(c.id), c.person_group_id ?? null]))
  const input = { zone, subscriptions, endedByContact, freshIds, trialProductIds, groupOf }
  return { dayOn: (day) => un1tDayOn(day, input), checks: { chain_breaks: 0, cut_at_creation: 0 } }
}

/**
 * Stored member_days rows of the studio on these days. Throws on a failed read, and when a
 * chunk of days reaches its row cap, so a read never comes back short without an error.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {string[]} days
 * @param {string} columns
 * @param {{ dayChunk: number, rowCap: number }} limits
 * @returns {Promise<any[]>}
 */
async function readStoredDays(db, locationId, days, columns, limits) {
  const rows = []
  for (const part of chunks(days, limits.dayChunk)) {
    const got = await selectAll((lo, hi) => db
      .from('member_days').select(columns).eq('location_id', locationId).in('day', part).order('day').order('contact_id').range(lo, hi),
    { hardCap: limits.rowCap })
    if (got.length >= limits.rowCap) throw new Error('member_days read hit its row cap')
    rows.push(...got)
  }
  return rows
}

// ── Writes ──────────────────────────────────────────────────────────────────

/**
 * Replaces the studio's member_changes filed under one run day.
 * @param {import('@/lib/supabase').Db} db @param {string} locationId @param {string} runDay
 * @param {import('./member-changes.js').MemberChange[]} changes
 */
async function replaceChanges(db, locationId, runDay, changes) {
  must(await db.from('member_changes').delete().eq('location_id', locationId).eq('run_day', runDay))
  for (const part of chunks(changes, UPSERT_CHUNK)) {
    must(await db.from('member_changes').upsert(
      part.map((c) => ({ location_id: locationId, contact_id: c.contact_id, occurred_on: c.occurred_on, kind: c.kind, run_day: runDay })),
      { onConflict: 'location_id,contact_id,occurred_on,kind', ignoreDuplicates: true },
    ))
  }
}

/**
 * Writes one rebuilt day in the writer's order: the run row marked unfinished, the rows, the
 * day's stored rows no longer in the set removed, the day's changes replaced, the run row ok.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ day: string, rows: any[], changes: import('./member-changes.js').MemberChange[], unrecognised: number }} built
 * @param {string[]} storedIds  the contact ids the day held before this run
 * @param {string} ranAt
 */
async function writeRebuiltDay(db, locationId, { day, rows, changes, unrecognised }, storedIds, ranAt) {
  must(await db.from('member_day_runs').upsert(
    { location_id: locationId, day, status: 'failed', members: null, with_unknown: null, unrecognised: null, backfilled: true, error: 'write not finished', ran_at: ranAt },
    { onConflict: 'location_id,day' },
  ))
  for (const part of chunks(rows, UPSERT_CHUNK)) {
    must(await db.from('member_days').upsert(part, { onConflict: 'location_id,contact_id,day' }))
  }
  const keep = new Set(rows.map((r) => r.contact_id))
  for (const part of chunks(storedIds.filter((id) => !keep.has(id)), DELETE_CHUNK)) {
    must(await db.from('member_days').delete().eq('location_id', locationId).eq('day', day).in('contact_id', part))
  }
  await replaceChanges(db, locationId, day, changes)
  must(await db.from('member_day_runs').upsert(
    { location_id: locationId, day, status: 'ok', members: rows.length, with_unknown: rows.filter((r) => r.unknown.length > 0).length, unrecognised, backfilled: true, error: null, ran_at: ranAt },
    { onConflict: 'location_id,day' },
  ))
}

// ── The rebuild ─────────────────────────────────────────────────────────────

/** kind → count, keys in alphabetical order. @param {Array<{ kind: string }>} changes */
function countByKind(changes) {
  /** @type {Record<string, number>} */
  const counts = {}
  for (const c of changes) counts[c.kind] = (counts[c.kind] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => cmp(a, b)))
}

/**
 * Rebuilds [from, to] for one studio. Skips any day that already has a run that is not backfilled.
 * `from` defaults to BACKFILL_START for the studio's platform; `to` to the day before the
 * studio's first run that is not backfilled, else yesterday on the studio's clock (`nowMs`).
 * Refused before anything is read: a day that is not a real date, a `to` of today or later on
 * the studio's clock, a `from` before BACKFILL_START, and a `from` after the `to`.
 * With `apply` false nothing is written, and the counts are what an apply would write
 * (`changes` and `changesByKind` count the rebuilt days' changes and the re-worked live days').
 * @param {import('@/lib/supabase').Db} db
 * @param {{ id: string, timezone: string | null, source: string }} location
 * @param {{ from?: string, to?: string, apply?: boolean, nowMs?: number, limits?: { dayChunk: number, rowCap: number } }} [opts]  limits: for tests only
 */
export async function backfillMemberDays(db, location, { from, to, apply = false, nowMs = Date.now(), limits = { dayChunk: DAY_CHUNK, rowCap: DAY_ROW_CAP } } = {}) {
  const source = location?.source
  if (!location?.id) throw new Error('backfill: no studio')
  if (!SOURCES.includes(source)) throw new Error('backfill: the studio has no membership platform the record knows')
  const locationId = location.id
  const zone = zoneOfLocation(location)
  const firstDay = /** @type {Record<string, string>} */ (BACKFILL_START)[source]
  const today = dayStrIn(nowMs, zone)
  for (const [name, d] of /** @type {Array<[string, string | undefined]>} */ ([['from', from], ['to', to]])) {
    if (d != null && strictDayStartMsIn(d, zone) == null) throw new Error(`backfill: ${name} ${d} is not a real day (YYYY-MM-DD)`)
  }
  if (to != null && to >= today) throw new Error(`backfill: to must be before today (${today} on the studio's clock)`)
  if (from != null && from < firstDay) throw new Error(`backfill: from must be on or after ${firstDay}, the first day of the platform's history`)
  if (from != null && to != null && from > to) throw new Error('backfill: from is after to')

  const runs = await selectAll((lo, hi) => db
    .from('member_day_runs').select('day, status, backfilled').eq('location_id', locationId).order('day').range(lo, hi))
  // A run row that is not marked backfilled is the cron's, whatever its status.
  const liveRunDays = runs.filter((r) => r.backfilled !== true).map((r) => r.day).sort(cmp)
  const start = from ?? firstDay
  const end = to ?? (liveRunDays.length ? addDaysIn(liveRunDays[0], -1, zone) : addDaysIn(today, -1, zone))
  if (start > end) throw new Error(`backfill: from ${start} is after to ${end} (the day before the first live run)`)

  /** @type {string[]} */
  const days = []
  for (let d = start; d <= end; d = addDaysIn(d, 1, zone)) days.push(d)
  const liveSet = new Set(liveRunDays)
  const rebuild = days.filter((d) => !liveSet.has(d))
  const skipped = days.length - rebuild.length
  if (rebuild.length === 0) {
    return {
      from: start, to: end, days: 0, rows: 0, changes: 0, changesByKind: {}, unrecognised: 0,
      rowsPerDay: { min: null, max: null }, checks: { chain_breaks: null, cut_at_creation: null }, skipped, byDay: [],
    }
  }
  const rebuildSet = new Set(rebuild)

  // The ok days once the rebuild is written: every rebuilt day, and every other day already ok.
  const okDays = [...new Set([...runs.filter((r) => r.status === 'ok' && !rebuildSet.has(r.day)).map((r) => r.day), ...rebuild])].sort(cmp)
  /** The `n` ok days before `day`, newest first. @param {string} day @param {number} n */
  const okBefore = (day, n) => okDays.filter((d) => d < day).slice(-n).reverse()
  const liveOk = runs.filter((r) => r.status === 'ok' && r.backfilled !== true).map((r) => r.day).sort(cmp)
  // A live day whose look-back holds a rebuilt day: its changes are worked out again.
  const rework = liveOk.filter((d) => okBefore(d, CHANGE_LOOKBACK_OK_DAYS).some((x) => rebuildSet.has(x)))

  // The stored days any of that reads: the look-backs, and every live day (the carry runs over all).
  /** @type {Set<string>} */
  const stored = new Set()
  for (const d of rebuild) for (const x of okBefore(d, CHANGE_LOOKBACK_OK_DAYS)) stored.add(x)
  for (const d of rework) for (const x of okBefore(d, CHANGE_LOOKBACK_OK_DAYS)) stored.add(x)
  for (const d of liveOk) {
    stored.add(d)
    for (const x of okBefore(d, 2)) stored.add(x)
  }
  for (const d of rebuild) stored.delete(d)

  // ── Every read, before anything is written ──
  const { dayOn, checks } = source === 'glofox' ? await readGlofoxHistory(db, locationId, zone, start) : await readUn1tHistory(db, locationId, zone)
  const past = rebuild.map((day) => ({ day, ...dayOn(day) }))
  const groups = await loadPersonGroups(db, past.flatMap((p) => p.rows.map((b) => b.person_group_id)))
  const people = past.map((p) => ({ ...p, people: rollUpPeople(p.rows, groups) }))
  const bookingIds = [...new Set(people.flatMap((p) => p.people.flatMap((b) => b.attendance_contact_ids)))].sort(cmp)
  const bookingsByContact = await loadBookingsBetween(db, locationId, bookingIds, {
    fromIso: new Date(dayStartMsIn(addDaysIn(start, -365, zone), zone)).toISOString(),
    toIso: new Date(dayStartMsIn(addDaysIn(end, 1, zone), zone)).toISOString(),
  })
  const requests = await selectAll((lo, hi) => db
    .from('agent_membership_requests')
    .select('id, contact_id, status, created_at, decided_at')
    .eq('location_id', locationId)
    .eq('kind', 'cancellation')
    .order('id')
    .range(lo, hi))
  const storedRows = await readStoredDays(db, locationId, [...stored].sort(cmp), PREV_COLUMNS, limits)
  const rebuiltStored = apply ? await readStoredDays(db, locationId, rebuild, 'contact_id, day', limits) : []

  /** @type {Map<string, any[]>} */
  const rowsByDay = new Map()
  for (const r of storedRows) {
    const list = rowsByDay.get(r.day)
    if (list) list.push(r)
    else rowsByDay.set(r.day, [r])
  }

  // ── The rebuilt days, oldest first ──
  const built = people.map(({ day, people: bases, unrecognised }) => {
    const { prevDay, prev, prev2, earlier } = lookbackOf(okBefore(day, CHANGE_LOOKBACK_OK_DAYS), rowsByDay)
    const rows = shapeMemberDayRows({
      bases,
      bookingsByContact,
      cancelRequests: cancelRequestsOn(day, requests, zone),
      prevRowsByContact: sinceCarry(prev, prev2),
      locationId,
      zone,
      platform: source,
      day,
      backfilled: true,
    })
    const changes = prevDay ? diffMemberDays({ day, today: rows, prevDay, prev: prev ?? [], prev2, earlier }) : []
    rowsByDay.set(day, rows)
    return { day, rows, changes, unrecognised }
  })

  // ── The live days that look back into rebuilt days ──
  const reworked = rework.map((day) => {
    const { prevDay, prev, prev2, earlier } = lookbackOf(okBefore(day, CHANGE_LOOKBACK_OK_DAYS), rowsByDay)
    const today = rowsByDay.get(day) ?? []
    return { day, changes: prevDay ? diffMemberDays({ day, today, prevDay, prev: prev ?? [], prev2, earlier }) : [] }
  })

  // ── The live rows' "since at least" date, carried again oldest first ──
  /** @type {Array<{ day: string, member_since: string, member_since_exact: boolean, contactIds: string[] }>} */
  const sinceUpdates = []
  for (const day of liveOk) {
    const [p1, p2] = okBefore(day, 2)
    const carry = sinceCarry(p1 ? rowsByDay.get(p1) ?? [] : null, p2 ? rowsByDay.get(p2) ?? [] : null)
    /** @type {Map<string, { day: string, member_since: string, member_since_exact: boolean, contactIds: string[] }>} */
    const byValue = new Map()
    for (const row of rowsByDay.get(day) ?? []) {
      if (row.member_since_exact !== false) continue
      const from = carry.get(row.contact_id)
      if (!from?.member_since) continue
      const exact = from.member_since_exact === true
      if (from.member_since === row.member_since && exact === row.member_since_exact) continue
      // Updated in memory too, so the next live day carries the new value.
      row.member_since = from.member_since
      row.member_since_exact = exact
      const key = `${from.member_since}|${exact}`
      const group = byValue.get(key) ?? { day, member_since: from.member_since, member_since_exact: exact, contactIds: /** @type {string[]} */ ([]) }
      group.contactIds.push(row.contact_id)
      byValue.set(key, group)
    }
    sinceUpdates.push(...byValue.values())
  }

  if (apply) {
    const ranAt = new Date(nowMs).toISOString()
    /** @type {Map<string, string[]>} */
    const storedIdsByDay = new Map()
    for (const r of rebuiltStored) {
      const list = storedIdsByDay.get(r.day)
      if (list) list.push(r.contact_id)
      else storedIdsByDay.set(r.day, [r.contact_id])
    }
    for (const b of built) await writeRebuiltDay(db, locationId, b, storedIdsByDay.get(b.day) ?? [], ranAt)
    for (const { day, changes } of reworked) await replaceChanges(db, locationId, day, changes)
    for (const u of sinceUpdates) {
      for (const part of chunks(u.contactIds, DELETE_CHUNK)) {
        must(await db.from('member_days')
          .update({ member_since: u.member_since, member_since_exact: u.member_since_exact })
          .eq('location_id', locationId)
          .eq('day', u.day)
          .in('contact_id', part))
      }
    }
  }

  const allChanges = [...built, ...reworked].flatMap((x) => x.changes)
  const perDay = built.map((b) => b.rows.length)
  return {
    from: start,
    to: end,
    days: built.length,
    rows: perDay.reduce((n, x) => n + x, 0),
    changes: allChanges.length,
    changesByKind: countByKind(allChanges),
    unrecognised: built.reduce((n, b) => n + b.unrecognised, 0),
    rowsPerDay: { min: Math.min(...perDay), max: Math.max(...perDay) },
    checks,
    skipped,
    byDay: built.map((b) => ({ day: b.day, rows: b.rows.length, changes: b.changes.length, changesByKind: countByKind(b.changes) })),
  }
}
