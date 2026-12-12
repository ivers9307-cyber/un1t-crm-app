// @ts-check
// RETAIN.2 — the Glofox half of the daily member record: who is a member at this
// studio today, and on what terms, as MemberBase rows. Registered on glofoxReads as
// `memberDayRows`.
//
// It reads the CRM's own rows and never calls Glofox: the contact (the member sync
// keeps its membership facts current), glofox_plan_purchases (the dated purchase and
// its contract end) and membership_transitions (each change of membership). Every
// query runs on the service role, so each is scoped in code: the member ids come from
// currentMemberIds at this studio, the purchases are read at this studio, and the
// contacts and transitions only for those ids (a member's home studio can be the
// sister studio, so neither is filtered by contacts.location_id / the transition's
// location_id). Any failed read THROWS: a studio is never answered in part.
import { selectAllByKeys } from '@/lib/select-all'
import { dayStrIn } from '@/lib/location-time'
import { loadTrialProducts } from '@/lib/trial-products'
import { currentMemberIds, GLOFOX_MEMBER_STATUSES } from '@/lib/audience-fact-loaders'
import { intervalMonths } from '@/lib/membership/billing-interval'

/** @typedef {import('@/lib/retention/person-rollup.js').MemberBase} MemberBase */

/** Glofox's membership state, as the standing the record keeps. */
export const GLOFOX_STANDING = Object.freeze({ active: 'active', paused: 'paused', locked: 'behind' })

const CHUNK = 300
const memberStatuses = /** @type {readonly unknown[]} */ (GLOFOX_MEMBER_STATUSES)
const CONTACT_COLS = 'id, glofox_membership_status, glofox_membership_type, glofox_membership_state, glofox_membership_plan, glofox_membership_price_cents, glofox_billing_interval, glofox_membership_expiry, glofox_user_membership_id, total_attended_30d, glofox_synced_at, person_group_id'
const PURCHASE_COLS = 'user_membership_id, glofox_membership_id, plan_code, contract_end_at, contract_end_seen_at'
const TRANSITION_COLS = 'contact_id, occurred_at, kind'

/** @param {unknown} v */
const msOf = (v) => {
  const n = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : null
}
const cmp = (/** @type {string} */ a, /** @type {string} */ b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Pure shaping: the studio's member contacts, their purchase rows, their membership
 * transitions and the Glofox Trial products entries in; MemberBase rows (ascending
 * contact_id) and the count of members whose state is not known out.
 * @param {object} input
 * @param {any[]} input.contacts       member contacts (status, type already judged)
 * @param {any[]} input.purchases      glofox_plan_purchases rows of this studio
 * @param {any[]} input.transitions    recurring_start / recurring_cancel rows
 * @param {Array<{ product_id: string, plan_code: string | null }>} input.trialEntries  Trial products for platform glofox
 * @param {string} input.zone
 * @returns {{ rows: MemberBase[], unrecognised: number }}
 */
export function shapeGlofoxMemberDays({ contacts, purchases, transitions, trialEntries, zone }) {
  const purchaseOf = new Map(purchases.map((p) => [String(p.user_membership_id), p]))
  /** @type {Map<string, any[]>} */
  const transitionsOf = new Map()
  for (const t of transitions) {
    const list = transitionsOf.get(String(t.contact_id))
    if (list) list.push(t)
    else transitionsOf.set(String(t.contact_id), [t])
  }
  const dayOf = (/** @type {unknown} */ v) => (msOf(v) == null ? null : dayStrIn(/** @type {number} */ (msOf(v)), zone))
  const isTrial = (/** @type {any} */ p) => p != null && trialEntries.some((e) => String(p.glofox_membership_id) === e.product_id
    && (e.plan_code == null || String(p.plan_code) === e.plan_code))

  /** @type {MemberBase[]} */
  const rows = []
  let unrecognised = 0
  for (const c of [...contacts].sort((a, b) => cmp(String(a.id), String(b.id)))) {
    const purchase = c.glofox_user_membership_id == null ? undefined : purchaseOf.get(String(c.glofox_user_membership_id))
    if (isTrial(purchase)) continue
    const state = c.glofox_membership_state
    if (typeof state !== 'string' || !Object.hasOwn(GLOFOX_STANDING, state)) { unrecognised += 1; continue }
    const standing = /** @type {'active'|'paused'|'behind'} */ (GLOFOX_STANDING[/** @type {'active'|'paused'|'locked'} */ (state)])

    /** @type {string[]} */
    const unknown = []
    let leavingOn = null
    if (purchase == null || purchase.contract_end_seen_at == null) unknown.push('leaving_on')
    else leavingOn = dayOf(purchase.contract_end_at)
    const periodEnd = dayOf(c.glofox_membership_expiry)
    if (periodEnd == null) unknown.push('period_end')

    const cycle = intervalMonths(c.glofox_billing_interval)
    const price = c.glofox_membership_price_cents
    const own = transitionsOf.get(String(c.id)) ?? []
    let startMs = null
    let cancelMs = null
    for (const t of own) {
      const at = msOf(t.occurred_at)
      if (at == null) continue
      if (t.kind === 'recurring_start' && (startMs == null || at > startMs)) startMs = at
      if (t.kind === 'recurring_cancel' && (cancelMs == null || at > cancelMs)) cancelMs = at
    }
    const sinceMs = startMs != null && (cancelMs == null || cancelMs <= startMs) ? startMs : null

    rows.push({
      contact_id: String(c.id),
      standing,
      leaving_on: leavingOn,
      plan_name: c.glofox_membership_plan ?? null,
      monthly_value_cents: cycle != null && price != null && Number.isFinite(Number(price)) ? Math.round(Number(price) / cycle) : null,
      cycle_months: cycle,
      period_end: periodEnd,
      member_since: sinceMs == null ? null : dayStrIn(sinceMs, zone),
      platform_attended_30d: c.total_attended_30d ?? null,
      platform_counter_at: c.glofox_synced_at ?? null,
      person_group_id: c.person_group_id ?? null,
      unknown,
    })
  }
  return { rows, unrecognised }
}

/**
 * Who is a member at the studio now, and on what terms. Throws on any failed read.
 * `day` is the caller's studio day; this read is of the platform as it stands now.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ day?: string, zone: string }} opts
 * @returns {Promise<{ rows: MemberBase[], unrecognised: number }>}
 */
export async function glofoxMemberDayRows(db, locationId, { zone }) {
  if (!locationId) throw new Error('member days: no location')
  const ids = [...new Set((await currentMemberIds(db, locationId, 'here')).map(String))].sort(cmp)
  const trialEntries = (await loadTrialProducts(db, locationId))
    .filter((t) => t.platform === 'glofox')
    .map((t) => ({ product_id: String(t.product_id), plan_code: t.plan_code ?? null }))

  const read = await selectAllByKeys(ids, (keys, from, to) => db
    .from('contacts')
    .select(CONTACT_COLS)
    .in('id', keys)
    .order('id')
    .range(from, to), { chunkSize: CHUNK })
  const contacts = read.filter((c) => memberStatuses.includes(c.glofox_membership_status) && c.glofox_membership_type === 'time')
  if (contacts.length === 0) return { rows: [], unrecognised: 0 }

  const membershipIds = [...new Set(contacts.map((c) => c.glofox_user_membership_id).filter((v) => v != null).map(String))].sort(cmp)
  const purchases = await selectAllByKeys(membershipIds, (keys, from, to) => db
    .from('glofox_plan_purchases')
    .select(PURCHASE_COLS)
    .eq('location_id', locationId)
    .in('user_membership_id', keys)
    .order('id')
    .range(from, to), { chunkSize: CHUNK })
  const transitions = await selectAllByKeys(contacts.map((c) => String(c.id)), (keys, from, to) => db
    .from('membership_transitions')
    .select(TRANSITION_COLS)
    .in('contact_id', keys)
    .in('kind', ['recurring_start', 'recurring_cancel'])
    .order('id')
    .range(from, to), { chunkSize: CHUNK })
  return shapeGlofoxMemberDays({ contacts, purchases, transitions, trialEntries, zone })
}
