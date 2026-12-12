// @ts-check
// RETAIN.2 — the un1t.online half of the daily member record: who is a member at
// this studio today, and on what terms, as MemberBase rows. Registered on
// un1tOnlineReads as `memberDayRows`.
//
// It reads the CRM's own mirror (un1t_subscriptions, un1t_invoices through
// loadBilling, un1t_clients, contacts), never the platform. Every query is scoped
// to `locationId` in code (service role: RLS does nothing here). Any failed read
// THROWS: a studio is never answered in part, and a failed read is never "no
// members". "Which rows are current" is asked only of freshCutoff (listFresh).
// un1t_clients is not unique per contact, so it is read on its own and summed
// here, never joined.
//
// un1t-online.js registers this read and this file imports it back: a cycle, safe
// because both sides touch the other's bindings only at call time (this is an
// `async function` declaration, hoisted).
import { selectAllByKeys } from '@/lib/select-all'
import { dayStrIn } from '@/lib/location-time'
import { loadTrialProducts } from '@/lib/trial-products'
import { isActiveRecurring } from './un1t-online-shape'
import { pickLiveMembership, dearestSub } from './un1t-online-radar-shape'
import { listFresh, loadBilling } from './un1t-online'

/** @typedef {import('@/lib/retention/person-rollup.js').MemberBase} MemberBase */

/** The subscription statuses that hold a membership in the record. */
export const STANDING_STATUSES = Object.freeze(['active', 'past_due', 'paused'])
const CONTACT_CHUNK = 300
const SUB_COLS = 'un1t_id, un1t_user_id, contact_id, product_id, product_title, status, price_cents, billing_interval, billing_interval_count, current_period_end, cancel_at_period_end, paused_at, paused_until, past_due_at, remote_created_at'
const CLIENT_COLS = 'contact_id, bookings_30d_attended, synced_at'

/** @param {unknown} v */
const ms = (v) => {
  const n = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : null
}
const present = (/** @type {unknown} */ v) => (v == null || v === '' ? null : String(v))

/**
 * Months in a billing cycle, or null when the subscription does not say.
 * @param {any} sub
 */
export function cycleMonthsOf(sub) {
  const count = Number(sub?.billing_interval_count)
  if (!Number.isFinite(count) || count <= 0) return null
  const unit = String(sub?.billing_interval ?? '').trim().toLowerCase()
  if (unit === 'month') return count
  if (unit === 'year') return count * 12
  return null
}

/**
 * The studio's un1t.online Trial products, as product ids. Throws on a failed read.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @returns {Promise<Set<string>>}
 */
export async function loadUn1tTrialProductIds(db, locationId) {
  return new Set(
    (await loadTrialProducts(db, locationId)).filter((t) => t.platform === 'un1t_online').map((t) => String(t.product_id)),
  )
}

/**
 * Whether a subscription is for one of the studio's Trial products: no membership.
 * @param {{ product_id?: unknown }} sub
 * @param {Set<string>} trialProductIds
 */
export const isTrialSub = (sub, trialProductIds) => sub.product_id != null && trialProductIds.has(String(sub.product_id))

/**
 * One contact's platform counter: the sum over its client rows and the newest
 * `synced_at`; null for both when it has no client row or any row's counter is null.
 * @param {any[]} rows
 * @returns {{ attended: number|null, at: string|null }}
 */
function counterOf(rows) {
  if (rows.length === 0 || rows.some((r) => r.bookings_30d_attended == null)) return { attended: null, at: null }
  let at = null
  let atMs = -Infinity
  for (const r of rows) {
    const t = ms(r.synced_at)
    if (t != null && t > atMs) { atMs = t; at = r.synced_at }
  }
  return { attended: rows.reduce((n, r) => n + Number(r.bookings_30d_attended), 0), at }
}

/**
 * Pure shaping: the live subscriptions (trial products already left out), the
 * past-due rows, the studio's client rows and each contact's person group in;
 * MemberBase rows (ascending contact_id) out.
 * @param {object} input
 * @param {any[]} input.subs                every subscription of a member contact
 * @param {any[]} input.pastDue             loadBilling(...).pastDue
 * @param {any[]} input.clients             fresh un1t_clients rows
 * @param {Map<string, string|null>} input.groupOf  contact id -> person_group_id
 * @param {string} input.zone
 * @param {number} input.nowMs
 * @returns {MemberBase[]}
 */
export function shapeMemberDays({ subs, pastDue, clients, groupOf, zone, nowMs }) {
  /** @type {Map<string, any[]>} */
  const byContact = new Map()
  for (const s of subs) {
    const list = byContact.get(String(s.contact_id))
    if (list) list.push(s)
    else byContact.set(String(s.contact_id), [s])
  }
  /** @type {Map<string, any[]>} */
  const clientsBy = new Map()
  for (const c of clients) {
    const k = present(c.contact_id)
    if (k == null) continue
    const list = clientsBy.get(k)
    if (list) list.push(c)
    else clientsBy.set(k, [c])
  }
  const behindContacts = new Set()
  const behindUsers = new Set()
  for (const row of pastDue) {
    if (present(row.contactId) != null) behindContacts.add(String(row.contactId))
    if (present(row.un1tUserId) != null) behindUsers.add(String(row.un1tUserId))
  }
  const dayOf = (/** @type {unknown} */ v) => (ms(v) == null ? null : dayStrIn(/** @type {number} */ (ms(v)), zone))

  /** @type {MemberBase[]} */
  const rows = []
  for (const contactId of [...byContact.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const own = /** @type {any[]} */ (byContact.get(contactId))
    const behind = behindContacts.has(contactId)
      || own.some((s) => present(s.un1t_user_id) != null && behindUsers.has(String(s.un1t_user_id)))
    const standing = behind ? 'behind' : own.some(isActiveRecurring) ? 'active' : 'paused'
    /** @type {any} */
    const plan = pickLiveMembership(own, nowMs)?.sub ?? dearestSub(own)
    /** @type {string[]} */
    const unknown = []

    const allLeaving = own.every((s) => s.cancel_at_period_end === true)
    const periodEnd = dayOf(plan?.current_period_end)
    let leavingOn = null
    if (allLeaving) {
      leavingOn = periodEnd
      if (leavingOn == null) unknown.push('leaving_on')
    }
    if (periodEnd == null) unknown.push('period_end')

    const cycle = cycleMonthsOf(plan)
    const price = plan?.price_cents
    const created = own.map((s) => ms(s.remote_created_at)).filter((n) => n != null)
    const counter = counterOf(clientsBy.get(contactId) ?? [])
    rows.push({
      contact_id: contactId,
      standing,
      leaving_on: leavingOn,
      plan_name: present(plan?.product_title),
      monthly_value_cents: cycle != null && price != null && Number.isFinite(Number(price)) ? Math.round(Number(price) / cycle) : null,
      cycle_months: cycle,
      period_end: periodEnd,
      member_since: created.length ? dayStrIn(Math.min(.../** @type {number[]} */ (created)), zone) : null,
      platform_attended_30d: counter.attended,
      platform_counter_at: counter.at,
      person_group_id: groupOf.get(contactId) ?? null,
      unknown,
    })
  }
  return rows
}

/**
 * Who is a member at the studio now, and on what terms. Throws on any failed read.
 * `day` is the caller's studio day; this read is of the platform as it stands now.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ day?: string, zone: string, nowMs?: number }} opts
 * @returns {Promise<{ rows: MemberBase[], unrecognised: number }>}
 */
export async function un1tOnlineMemberDayRows(db, locationId, { zone, nowMs = Date.now() }) {
  if (!locationId) throw new Error('member days: no location')
  const all = await listFresh(db, locationId, 'un1t_subscriptions', SUB_COLS)
  const trialProducts = await loadUn1tTrialProductIds(db, locationId)
  const live = all.filter((s) => STANDING_STATUSES.includes(s.status) && !isTrialSub(s, trialProducts))
  const subs = live.filter((s) => present(s.contact_id) != null)
  const unrecognised = live.length - subs.length
  if (subs.length === 0) return { rows: [], unrecognised }

  const contactIds = [...new Set(subs.map((s) => String(s.contact_id)))].sort()
  const [billing, clients, contacts] = await Promise.all([
    loadBilling(db, locationId, null),
    listFresh(db, locationId, 'un1t_clients', CLIENT_COLS),
    selectAllByKeys(contactIds, (keys, from, to) => db
      .from('contacts')
      .select('id, person_group_id')
      .in('id', keys)
      .order('id')
      .range(from, to), { chunkSize: CONTACT_CHUNK }),
  ])
  const groupOf = new Map(contacts.map((c) => [String(c.id), c.person_group_id ?? null]))
  return { rows: shapeMemberDays({ subs, pastDue: billing.pastDue, clients, groupOf, zone, nowMs }), unrecognised }
}
