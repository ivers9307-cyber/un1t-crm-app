// @ts-check
// HIREFEE.1 — the host's Billing page reads: what the host is charged per
// event, the card on file (display fields only), the consent date, and their
// venue hire fees. Every read here is scoped to ONE host id, which the
// /api/host/billing routes take from the signed-in host session
// (withHostAuth), never from the request. Named columns only.
//
// Not exposed: next_attempt_at (while a fee is `charging` it is the charge
// run's internal lease, not a retry time), the payment method id, the Stripe
// customer id, failure text and the consent's user id.

import { feeStateLabel, HIRE_CONSENT_VERSION } from '@/lib/host-hire-fee'
import { getLocationZones, DEFAULT_TZ } from '@/lib/location-time'
import { selectAll } from '@/lib/select-all'

const HOST_BILLING_COLUMNS =
  'id, venue_hire_fee_cents, hire_payment_method_id, hire_card_brand, hire_card_last4, hire_card_exp_month, hire_card_exp_year, hire_consent_at'
const FEE_LIST_COLUMNS =
  'id, race_event_id, venue_location_id, amount_cents, currency, status, charge_due_at, charged_at, race_events!race_event_id(name, race_date)'
/**
 * What the Stripe calls (customer, setup, pay) need of the host. The saved
 * card's id and the consent date decide whether Pay now may use the saved
 * card (HIREFEE.2); they never leave the server.
 */
const HOST_STRIPE_COLUMNS = 'id, name, email, stripe_customer_id, hire_payment_method_id, hire_consent_at'
/** One fee for the pay routes, with its event for the receipt. */
const HOST_FEE_COLUMNS =
  'id, race_event_id, host_id, venue_location_id, amount_cents, currency, status, attempts, charged_at, stripe_payment_intent_id, paid_via, race_events!race_event_id(id, name, race_date)'

/**
 * HIREFEE.2 — how long after a Pay now fee was charged a confirm that did not
 * itself settle it may still keep the paid card on file (a second tap, or the
 * run settling it first). A replay any later never puts an old card back.
 */
export const PAY_NOW_CARD_SAVE_WINDOW_MS = 15 * 60 * 1000

/** The currency a host's fee is quoted in when they have no fee rows yet (the column default). */
const DEFAULT_CURRENCY = 'EUR'

/**
 * @param {string} what
 * @param {{ code?: string|null } | null} error
 */
const dbError = (what, error) =>
  Object.assign(new Error(`host billing: ${what} failed (${error?.code ?? 'no code'})`), { code: error?.code ?? null })

/**
 * The Billing page for one host, or null when the host row is gone.
 * Fees newest first (by due time).
 * @param {import('@/lib/supabase').Db} db
 * @param {string} hostId
 * @param {{ nowMs?: number }} [opts]
 */
export async function loadHostBilling(db, hostId, { nowMs = Date.now() } = {}) {
  const { data: host, error } = await db.from('event_hosts').select(HOST_BILLING_COLUMNS).eq('id', hostId).maybeSingle()
  if (error) throw dbError('host read', error)
  if (!host) return null

  /** @type {any[]} */
  const fees = await selectAll((from, to) => db
    .from('host_hire_fees')
    .select(FEE_LIST_COLUMNS)
    .eq('host_id', hostId)
    .order('charge_due_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to))
  const zones = await getLocationZones(db, fees.map((f) => f.venue_location_id), { nowMs })

  const hasCard = !!(host.hire_payment_method_id && host.hire_card_last4)
  return {
    fee_cents: host.venue_hire_fee_cents ?? 0,
    currency: fees[0]?.currency ?? DEFAULT_CURRENCY,
    card: hasCard
      ? { brand: host.hire_card_brand, last4: host.hire_card_last4, exp_month: host.hire_card_exp_month, exp_year: host.hire_card_exp_year }
      : null,
    consent_at: host.hire_consent_at ?? null,
    fees: fees.map((f) => ({
      id: f.id,
      event_id: f.race_event_id,
      event_name: f.race_events?.name ?? null,
      race_date: f.race_events?.race_date ?? null,
      amount_cents: f.amount_cents,
      status: f.status,
      charge_due_at: f.charge_due_at,
      charged_at: f.charged_at,
      state_label: feeStateLabel(f, zones.get(f.venue_location_id) ?? DEFAULT_TZ),
    })),
  }
}

/**
 * The host's own row as the Stripe calls need it, or null.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} hostId
 */
export async function readHostStripeRow(db, hostId) {
  const { data, error } = await db.from('event_hosts').select(HOST_STRIPE_COLUMNS).eq('id', hostId).maybeSingle()
  if (error) throw dbError('host read', error)
  return data
}

/**
 * One fee of THIS host, with its event; null for an unknown id or another
 * host's fee (the routes answer 404 for both).
 * @param {import('@/lib/supabase').Db} db
 * @param {string} hostId
 * @param {string} feeId
 * @returns {Promise<any|null>}
 */
export async function readHostFee(db, hostId, feeId) {
  const { data, error } = await db
    .from('host_hire_fees')
    .select(HOST_FEE_COLUMNS)
    .eq('id', feeId)
    .eq('host_id', hostId)
    .maybeSingle()
  if (error) throw dbError('fee read', error)
  return data
}

/**
 * Make a card the host's card on file, with a fresh standing consent (now,
 * HIRE_CONSENT_VERSION, the signed-in host user). The one write of a saved
 * card: the card route (a SetupIntent) and Pay now's confirm (a payment that
 * asked to keep its card, HIREFEE.2) both use it. A new card always takes a
 * new consent. Throws on a failed write; null when the host row is gone.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} hostId
 * @param {{ paymentMethodId: string, brand: string, last4: string, expMonth: number, expYear: number }} card
 * @param {string} consentBy the signed-in host user's auth id
 * @param {{ nowMs?: number }} [opts]
 * @returns {Promise<{ consentAt: string } | null>}
 */
export async function writeHostCard(db, hostId, card, consentBy, { nowMs = Date.now() } = {}) {
  const consentAt = new Date(nowMs).toISOString()
  const { data, error } = await db
    .from('event_hosts')
    .update({
      hire_payment_method_id: card.paymentMethodId,
      hire_card_brand: card.brand,
      hire_card_last4: card.last4,
      hire_card_exp_month: card.expMonth,
      hire_card_exp_year: card.expYear,
      hire_consent_at: consentAt,
      hire_consent_version: HIRE_CONSENT_VERSION,
      hire_consent_by: consentBy,
    })
    .eq('id', hostId)
    .select('id')
  if (error) throw dbError('card save', error)
  return data?.length ? { consentAt } : null
}
