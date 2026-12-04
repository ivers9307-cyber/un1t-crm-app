// @ts-check
// HIREFEE.1 — the staff side of the venue hire fee: who may act, the fee list
// on the host's settings screen, and the one-fee read the waive, retry and
// refund routes share. Every read is scoped to ONE host id, which the
// /api/hosts/[id]/hire-* routes take only after loadHostForOrg found that host
// in the caller's organisation. Named columns only.
//
// Not exposed: the Stripe customer id and the payment method ids (the host's
// and the one frozen on a row). `next_attempt_at` is shown only as
// `next_retry_at` on a retry_scheduled row: while a fee is `charging` it is
// the charge run's internal lease, not a retry time.

import { feeStateLabel, WAIVABLE, RETRYABLE } from '@/lib/host-hire-fee'
import { getLocationZones, DEFAULT_TZ } from '@/lib/location-time'
import { selectAll } from '@/lib/select-all'
import { uuidLike } from '@/lib/schemas'

/** Who may see a host's fees, set the fee, waive, retry and remove the card. */
export const HIRE_FEE_STAFF_ROLES = Object.freeze(['master', 'owner', 'manager'])
/** Who may refund one: owners and masters, as for an order. */
export const HIRE_FEE_REFUND_ROLES = Object.freeze(['master', 'owner'])

const STAFF_FEE_COLUMNS =
  'id, race_event_id, host_id, venue_location_id, amount_cents, currency, status, charge_due_at, attempts, ' +
  'next_attempt_at, charged_at, stripe_payment_intent_id, paid_via, failure_code, failure_message, ' +
  'waived_at, waive_reason, refunded_amount_cents, refunded_at, stripe_refund_id, refund_reason, ' +
  'race_events!race_event_id(name, race_date)'

/**
 * @param {string} what
 * @param {{ code?: string|null } | null} error
 */
const dbError = (what, error) =>
  Object.assign(new Error(`host hire fees (staff): ${what} failed (${error?.code ?? 'no code'})`), { code: error?.code ?? null })

/**
 * The caller's active organisation, or null.
 * @param {any} user
 * @returns {string|null}
 */
export function activeOrgId(user) {
  return user?.activeOrganization?.id || user?.activeLocation?.organization_id || null
}

/**
 * One fee as the staff screen shows it.
 * @param {any} f  a row read with STAFF_FEE_COLUMNS
 * @param {string|null} zone  the venue studio's zone; null when the fee has
 *   no studio (the label then reads the platform default, and the screen
 *   shows times in the browser's clock)
 */
export function staffFeeView(f, zone) {
  return {
    // HIREFEE.2 — the staff screen shows this fee's times in its venue
    // studio's clock (locations.timezone, read by getLocationZones).
    zone: zone ?? null,
    id: f.id,
    event_id: f.race_event_id,
    event_name: f.race_events?.name ?? null,
    race_date: f.race_events?.race_date ?? null,
    amount_cents: f.amount_cents,
    currency: f.currency,
    status: f.status,
    state_label: feeStateLabel(f, zone ?? DEFAULT_TZ),
    charge_due_at: f.charge_due_at,
    charged_at: f.charged_at ?? null,
    attempts: f.attempts ?? 0,
    next_retry_at: f.status === 'retry_scheduled' ? (f.next_attempt_at ?? null) : null,
    paid_via: f.paid_via ?? null,
    failure_code: f.failure_code ?? null,
    failure_message: f.failure_message ?? null,
    waived_at: f.waived_at ?? null,
    waive_reason: f.waive_reason ?? null,
    refunded_amount_cents: f.refunded_amount_cents ?? 0,
    refunded_at: f.refunded_at ?? null,
    // Why it was refunded (HIREFEE.2): the newest staff reason, or 'Refunded
    // in Stripe' for a refund made outside the CRM. Staff only; the host's
    // own billing view never reads this column.
    refund_reason: f.refund_reason ?? null,
    // Which staff actions apply now (the routes judge them again).
    can_waive: WAIVABLE.includes(f.status),
    can_retry: RETRYABLE.includes(f.status),
    refundable_cents: refundableCents(f),
  }
}

/**
 * What may still be refunded: a charged fee with its payment recorded, less
 * what has been refunded. 0 for anything else.
 * @param {any} f
 */
export function refundableCents(f) {
  if (f?.status !== 'charged' || !f.stripe_payment_intent_id) return 0
  return Math.max(0, (f.amount_cents ?? 0) - (f.refunded_amount_cents ?? 0))
}

/**
 * Every venue hire fee of one host, newest first (by due time).
 * @param {import('@/lib/supabase').Db} db
 * @param {string} hostId
 * @param {{ nowMs?: number }} [opts]
 */
export async function listStaffHireFees(db, hostId, { nowMs = Date.now() } = {}) {
  /** @type {any[]} */
  const fees = await selectAll((from, to) => db
    .from('host_hire_fees')
    .select(STAFF_FEE_COLUMNS)
    .eq('host_id', hostId)
    .order('charge_due_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to))
  const zones = await getLocationZones(db, fees.map((f) => f.venue_location_id), { nowMs })
  return fees.map((f) => staffFeeView(f, zones.get(f.venue_location_id) ?? null))
}

/**
 * One fee of THIS host; null for a malformed or unknown id or another host's
 * fee (the routes answer 404 for all three).
 * @param {import('@/lib/supabase').Db} db
 * @param {string} hostId
 * @param {unknown} feeId  straight from the URL
 * @returns {Promise<any|null>}
 */
export async function readStaffHireFee(db, hostId, feeId) {
  const id = uuidLike.safeParse(feeId)
  if (!id.success) return null
  const { data, error } = await db
    .from('host_hire_fees')
    .select(STAFF_FEE_COLUMNS)
    .eq('id', id.data)
    .eq('host_id', hostId)
    .maybeSingle()
  if (error) throw dbError('fee read', error)
  return data
}
