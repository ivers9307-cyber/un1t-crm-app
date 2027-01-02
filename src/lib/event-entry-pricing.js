// EVENTFORM.1 — how an event entry is priced and how a promo code is judged
// against it, in one place for its two callers:
//
//   POST /api/public/events/[slug]/register     prices the entry it creates
//   POST /api/public/events/[slug]/promo-check  shows that price before submit
//
// The register route is the judge: it prices again on submit, and it alone
// takes a code's use (claimPromoRedemption). Nothing here writes anything, so
// the preview can never count or claim a use.

import { validateTeamRoster, computeTeamPricing } from './member-validation'
import { applyTierPricing } from './pricing-tiers'
import { priceRaceAtChosenAmount } from './charity-entry-amount'
import { normalizeCode, computeDiscountCents, promoCodeError } from './promo-codes'

/** The promo_codes columns a judgement (and the claim that follows it) reads. */
export const PROMO_JUDGE_COLUMNS = 'id, event_id, discount_type, discount_value, max_redemptions, redeemed_count, member_only, expires_at, active'

// The promo preview's one answer for a code that does not apply, whatever the
// reason (unknown, switched off, expired, used up, another event's,
// members-only), and its budget: ten checks per studio per client address per
// 15 minutes. Both are what keep the preview from being a way to find codes.
export const PROMO_CHECK_REFUSAL = "This code can't be used for this booking"
export const PROMO_CHECK_LIMIT = Object.freeze({ max: 10, windowMs: 15 * 60_000 })

/**
 * The roster with each person's member status. Emails are checked against the
 * studio's members only when the answer changes something: member pricing is
 * on (and no chosen amount replaces it, CHARITYENTRY.1) or the event is
 * members-only. Otherwise everyone is a non-member and no contact is read.
 * @param {object} db
 * @param {{ race: object, roster: Array<{name?: string, email: string|null}>, chosenEntryCents?: number|null }} args
 */
export async function validateEntryRoster(db, { race, roster, chosenEntryCents = null }) {
  if ((race.member_pricing_enabled && chosenEntryCents == null) || race.members_only) {
    // PACKPRICE.1 — a training class-pack customer gets the member price, not a members-only place.
    return validateTeamRoster({ db, members: roster, locationId: race.location_id, trainingPacks: !race.members_only })
  }
  return roster.map((m) => ({
    name: m.name,
    email: m.email,
    is_member: false,
    member_contact_id: null,
    status: 'not_applicable',
  }))
}

/**
 * The price of a validated roster: the tier this headcount gets (TIERS.1)
 * replaces the non-member fee, then the per-head breakdown; a chosen entry
 * amount replaces the tier and member price outright. A failed tier read never
 * prices blind.
 * @returns {Promise<{ ok: true, pricing: object, tier: object|null } | { ok: false }>}
 */
export async function priceEntryRoster(db, { race, validatedRoster, chosenEntryCents = null }) {
  const priced = await applyTierPricing(db, { race, headcount: validatedRoster.length })
  if (!priced.ok) return { ok: false }
  const pricing = computeTeamPricing({
    validatedRoster,
    race: chosenEntryCents != null ? priceRaceAtChosenAmount(priced.race, chosenEntryCents) : priced.race,
  })
  return { ok: true, pricing, tier: chosenEntryCents != null ? null : priced.tier }
}

/**
 * Judge a typed promo code against a priced entry. Reads the code (exact match
 * on the normalised code at the event's studio: never a pattern match on
 * customer input) and applies promoCodeError; writes nothing.
 *
 * `error` is the specific customer-facing reason. The register route answers
 * with it; the promo-check route does not (it answers one generic sentence for
 * every refusal, so the preview says no more about a code than "no").
 *
 * @param {object} db
 * @param {{ race: {id: string, location_id: string}, promoCode: unknown, pricing: {total_cents: number, member_count?: number} }} args
 * @returns {Promise<
 *   { ok: true, code: null, discountCents: 0, totalCents: number } |
 *   { ok: true, code: object, discountCents: number, totalCents: number } |
 *   { ok: false, error: string }>}
 */
export async function judgeEntryPromo(db, { race, promoCode, pricing }) {
  const orderCents = Math.max(0, Number(pricing?.total_cents) || 0)
  const rawPromo = normalizeCode(promoCode)
  if (!rawPromo) return { ok: true, code: null, discountCents: 0, totalCents: orderCents }
  const { data: code } = await db
    .from('promo_codes')
    .select(PROMO_JUDGE_COLUMNS)
    .eq('location_id', race.location_id)
    .eq('code', rawPromo)
    .maybeSingle()
  const error = code
    ? promoCodeError(code, { eventId: race.id, isMemberOrder: (pricing?.member_count || 0) > 0 })
    : 'That code isn’t valid.'
  if (error) return { ok: false, error }
  const discountCents = computeDiscountCents(code, orderCents)
  return { ok: true, code, discountCents, totalCents: Math.max(0, orderCents - discountCents) }
}
