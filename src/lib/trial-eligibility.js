// TRIALSTUDIO.3 — the eligibility reads behind the public /trial routes.
//
// Stillorgan (Glofox) must refuse a buyer who has already had a trial BEFORE
// money is taken; Hatch Street (un1t.online) refuses only a buyer with an
// active membership. Reads only: no HTTP, no alerts, no writes. Every read is
// scoped to the studio's location id, so a trial at a sibling studio never
// counts. A read that fails is { ok: false } and the caller treats it as
// "cannot tell", never as a verdict either way.
//
// Logs carry ids only (location, contact), never a name, email or phone.
import { logWarn } from '@/lib/log'
import { glofoxCorpPromoPlanNames } from '@/lib/corp-promo-glofox-plans'
import { MEMBERSHIP_ACTIVE_STATUSES } from '@/lib/un1t-online-map'
import { isBoughtOnceRefusal } from '@/lib/trial-purchase-review'

const TRIAL_STATUSES = new Set(['trial', 'no_sale_trial'])
const TRIAL_PLAN = /trial/i
// A paid Stillorgan trial the processor has not granted yet (or stopped on).
const PAID_PENDING_STATUSES = Object.freeze(['queued', 'processing', 'needs_review'])
// TRIALHAND.1 — how many of one person's refunded purchases at one studio are
// looked at. One is the norm; the bound keeps the read small.
const REFUNDED_SCAN = 20

// One existence read. Resolves { ok: true, found } or { ok: false, reason }.
// `build` receives the table's query builder (already select()ed and scoped by
// location) and adds the signal's own filters. A supabase builder is a
// thenable with no .catch, so a thrown read is caught with try/await.
async function exists(db, table, { locationId, contactId, columns = 'id', build }) {
  try {
    const q = db.from(table).select(columns).eq('location_id', locationId)
    const { data, error } = await build(q).limit(1)
    if (error) {
      logWarn('trial-eligibility', `${table} read failed`, { table, locationId, contactId })
      return { ok: false, reason: `${table}_unreadable` }
    }
    return { ok: true, found: Array.isArray(data) && data.length > 0, row: data?.[0] ?? null }
  } catch {
    logWarn('trial-eligibility', `${table} read threw`, { table, locationId, contactId })
    return { ok: false, reason: `${table}_unreadable` }
  }
}

// TRIALHAND.1 — this contact's paid trials at this studio that a person closed
// as refunded, with why each one stopped. { ok: true, rows } or { ok: false }.
async function refundedPurchases(db, { locationId, contactId }) {
  try {
    const { data, error } = await db.from('trial_purchases').select('id, last_error, "grant"')
      .eq('location_id', locationId).eq('contact_id', contactId).eq('status', 'refunded')
      .limit(REFUNDED_SCAN)
    if (error) {
      logWarn('trial-eligibility', 'trial_purchases read failed', { table: 'trial_purchases', locationId, contactId })
      return { ok: false, reason: 'trial_purchases_unreadable' }
    }
    return { ok: true, rows: Array.isArray(data) ? data : [] }
  } catch {
    logWarn('trial-eligibility', 'trial_purchases read threw', { table: 'trial_purchases', locationId, contactId })
    return { ok: false, reason: 'trial_purchases_unreadable' }
  }
}

// Has this contact already had a trial at this Stillorgan location? Signals,
// in order: the contact's own columns (no read), a live Glofox trial claim, an
// account created with the trial attached, a granted paid trial, a paid trial
// not granted yet (queued, processing or needs_review), and a paid trial that
// Glofox refused as "once per person" and a person then refunded.
export async function stillorganTrialHistory(db, { locationId, contact }) {
  const reasons = []
  const status = contact?.glofox_membership_status
  // NEWSTART.1g — a New Start claim parks the contact on a Glofox 'trial'
  // status under the promo's own plan. That is the free trial (the grant
  // refuses them later), never a bar to buying the €39 Reset, so the status
  // reason and the plan-name reason (the plan is called "New Start Free
  // Trial") are dropped for that plan only. Every other signal is unchanged.
  // WAYSIN.2: the promo plans are this studio's Glofox corp_promos rows, read
  // only when the contact has a plan; a failed read is "cannot tell".
  const plan = String(contact?.glofox_membership_plan || '').trim().toLowerCase()
  let onPromoPlan = false
  if (plan !== '') {
    const promoPlans = await glofoxCorpPromoPlanNames(db, locationId)
    if (!promoPlans.ok) {
      logWarn('trial-eligibility', 'corp_promos read failed', { table: 'corp_promos', locationId, contactId: contact?.id ?? null })
      return { ok: false, reason: 'corp_promos_unreadable' }
    }
    onPromoPlan = promoPlans.names.includes(plan)
  }
  if (TRIAL_STATUSES.has(status) && !(status === 'trial' && onPromoPlan)) reasons.push(`membership_status=${status}`)
  if (!onPromoPlan && TRIAL_PLAN.test(contact?.glofox_membership_plan || '')) reasons.push('membership_plan_trial')

  const contactId = contact?.id ?? null
  const memberId = contact?.glofox_member_id ?? null

  if (memberId) {
    const claim = await exists(db, 'glofox_trial_claims', {
      locationId, contactId,
      build: (q) => q.eq('glofox_member_id', memberId).is('released_at', null),
    })
    if (!claim.ok) return claim
    if (claim.found) reasons.push('glofox_trial_claim')
  }

  const push = await exists(db, 'glofox_push_events', {
    locationId, contactId,
    build: (q) => q.eq('contact_id', contactId).eq('status', 'created'),
  })
  if (!push.ok) return push
  // NEWSTART.1: if mig 277's glofox_push_events_source_check is ever widened
  // to admit source 'corp_promo', every new-account New Start claimant would
  // gain this reason and be barred from the €39 Reset, so that change must
  // exempt corp_promo here.
  if (push.found) reasons.push('glofox_push_created')

  const paid = await exists(db, 'trial_purchases', {
    locationId, contactId,
    build: (q) => q.eq('contact_id', contactId).eq('status', 'granted'),
  })
  if (!paid.ok) return paid
  if (paid.found) reasons.push('paid_trial_granted')

  // A paid trial still on its way to Glofox (paid, not granted yet, or
  // stopped for a hand) is a trial too: a second purchase would charge them
  // twice for the buy-once plan.
  const pending = await exists(db, 'trial_purchases', {
    locationId, contactId,
    build: (q) => q.eq('contact_id', contactId).eq('payment_status', 'paid').in('status', PAID_PENDING_STATUSES),
  })
  if (!pending.ok) return pending
  if (pending.found) reasons.push('paid_trial_pending')

  // TRIALHAND.1 — a purchase closed as refunded leaves both reads above. When
  // Glofox refused it as "once per person", what Glofox said still stands:
  // this person has had the plan before (in a way no read above can see), and
  // another purchase would be refused again after their money is taken. Judged
  // by the one rule the Approvals card uses, never a pattern of its own. A
  // refund for any other reason shuts no door.
  const refunded = await refundedPurchases(db, { locationId, contactId })
  if (!refunded.ok) return refunded
  if (refunded.rows.some((row) => isBoughtOnceRefusal(row))) reasons.push('glofox_bought_once')

  return { ok: true, hadTrial: reasons.length > 0, reasons }
}

// Does this contact hold an active membership at this Hatch Street location?
export async function hatchActiveMembership(db, { locationId, contactId }) {
  const reasons = []

  const sub = await exists(db, 'un1t_subscriptions', {
    locationId, contactId, columns: 'id, status',
    build: (q) => q.eq('contact_id', contactId).in('status', [...MEMBERSHIP_ACTIVE_STATUSES]),
  })
  if (!sub.ok) return sub
  if (sub.found) reasons.push(`un1t_subscription=${sub.row?.status ?? 'active'}`)

  // ORGCONTACTS.7 (mig 770): an active un1t.online membership is a fact on the relationship row here
  const membership = await exists(db, 'contact_studios', {
    locationId, contactId, columns: 'contact_id',
    build: (q) => q.eq('contact_id', contactId).eq('membership_status', 'active'),
  })
  if (!membership.ok) return membership
  if (membership.found) reasons.push('contact_membership_active')

  return { ok: true, active: reasons.length > 0, reasons }
}

// 'trial_used: a, b' / 'active_member: a' — the text stored in last_error.
export function reasonsText(reasons, prefix = 'trial_used') {
  return `${prefix}: ${(reasons || []).join(', ')}`
}
