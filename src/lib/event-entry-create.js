// W19b — the entry and its payment, created in one place for its two doors:
//
//   POST /api/public/events/[slug]/register   a customer books on the event page
//   POST /api/events/[id]/walk-up             a manager adds a walk-up at the door
//                                             (src/lib/walk-up-entry.js)
//
// It is the tail of the public register route, moved here unchanged: the
// roster rows, the promo code's use, the registration row, the payment
// (createRacePayment: the rail, the booking fee, the order and its events) and
// the roll-back when the payment cannot start. Because both doors run this,
// an entry a manager adds at the door is priced, fee'd and settled exactly as
// one booked online, and everything after payment (the ticket email, the sale
// alert, host earnings, a refund from Orders) needs no special case.
//
// What stays with each caller: who may ask, the booking window, the
// members-only gate, capacity, the team row, the price and the promo
// judgement. The caller hands in the answers; nothing here decides them.
//
// A refusal is `{ ok: false, reason, status, body }`. `body` is the public
// route's own answer, word for word (it returns it as is); a caller that must
// not show database or provider text words its own from `reason`.

import { claimPromoRedemption, releasePromoRedemption } from '@/lib/promo-codes'
import { createRacePayment } from '@/lib/race-payments'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { findOrCreateRaceContact } from '@/lib/race-contact-linking'
import { checkedWrite } from '@/lib/checked-write'
import { logWarn } from '@/lib/log'

const refuse = (reason, status, body) => ({ ok: false, reason, status, body: { success: false, ...body } })

/**
 * @param {object} db  service-role client
 * @param {{
 *   race: object,                 the event row the caller priced on
 *   waveId: string|null,
 *   teamId: string,
 *   captain: { contactId: string|null, name: string, email: string, phone?: string|null },
 *   validatedRoster: Array<{ name: string, email: string|null, is_member?: boolean, status: string, member_contact_id?: string|null }>,
 *   answers: { entry: object|null, people: Array<object|null> },
 *   pricing: object,              priceEntryRoster's (with a promo already taken off total_cents)
 *   tier?: { id: string }|null,
 *   promo?: object|null,          the judged promo code row, or null
 *   promoDiscountCents?: number,
 *   contactLocationId: string,
 *   contactInsertFields?: object,
 *   registrationFields?: () => Promise<object>|object,   extra columns for the registration, read just before its insert
 *   discardTeam?: (() => Promise<void>)|null,            run when the entry is not kept (a solo's own team row)
 *   paymentMetadata?: object|null,                       stored on a PAID entry's payment row
 * }} args
 * @returns {Promise<
 *   | { ok: true, registration: { id: string, registered_at: string, wave_id: string|null, contact_id: string|null },
 *       paymentResult: { payment: object, checkout: object }, initialStatus: 'pending_payment'|'confirmed' }
 *   | { ok: false, reason: 'roster'|'promo_unavailable'|'promo_invalid'|'duplicate'|'registration'|'payment_init', status: number, body: object }
 * >}
 */
export async function createEntryWithPayment(db, {
  race, waveId, teamId, captain, validatedRoster, answers, pricing,
  tier = null, promo = null, promoDiscountCents = 0,
  contactLocationId, contactInsertFields = {},
  registrationFields = null, discardTeam = null, paymentMetadata = null,
}) {
  const discard = async () => { if (discardTeam) await discardTeam() }

  // Refresh team_members for THIS registration's roster, stamping
  // member-validation results AND contact_id linkage (mig 086).
  // Every member with an email gets a find-or-create contact lookup
  // — not just the captain — so race results show up on every
  // competitor's profile. Verified UN1T members already have
  // member_contact_id set; we still call findOrCreateRaceContact
  // because the contact_id column on team_members is the canonical
  // "who is this person" pointer.
  // CHECKEDWRITE.1 — a roster that did not save stops here, before the
  // registration and before any payment, so the person can simply try again.
  const rosterFailed = async () => {
    await discard() // FINDTEAM.9
    return refuse('roster', 500, { error: 'Could not save your team. Please try again.' })
  }
  const rosterCleared = await checkedWrite('race-register', () => db.from('team_members').delete().eq('team_id', teamId),
    { message: 'roster not cleared', meta: { race_id: race.id, team_id: teamId } })
  if (!rosterCleared.ok) return rosterFailed()
  const memberRows = []
  for (let idx = 0; idx < validatedRoster.length; idx++) {
    const m = validatedRoster[idx]
    let contactId = idx === 0 ? captain.contactId : null
    if (!contactId && m.email) {
      contactId = await findOrCreateRaceContact({
        db,
        locationId: contactLocationId,
        email: m.email,
        name: m.name,
        insertFields: contactInsertFields,
      })
    }
    memberRows.push({
      team_id: teamId,
      contact_id: contactId,
      name: m.name,
      email: m.email,
      role: idx === 0 ? 'captain' : 'member',
      is_member: !!m.is_member,
      member_validation_status: m.status,
      member_contact_id: m.member_contact_id || null,
      member_validated_at: m.status === 'verified' ? new Date().toISOString() : null,
      // QUESTIONS.1 — this person's answers (null when none asked or given).
      answers: answers.people[idx] ?? null,
    })
  }
  const rosterSaved = await checkedWrite('race-register', () => db.from('team_members').insert(memberRows),
    { message: 'roster not saved', meta: { race_id: race.id, team_id: teamId, members: memberRows.length } })
  if (!rosterSaved.ok) return rosterFailed()

  // EVENTS-PROMO.1 — take the code's use before the entry that carries the
  // discount exists. One conditional update per use, so a capped code is never
  // honoured past its limit by registrations that arrive together; the use is
  // given back if the entry is then not kept.
  let promoClaimed = false
  if (promo) {
    const claim = await claimPromoRedemption(db, promo, { eventId: race.id, isMemberOrder: (pricing.member_count || 0) > 0 })
    if (!claim.ok) {
      await discard() // FINDTEAM.9
      if (claim.unavailable) {
        return refuse('promo_unavailable', 503, { error: 'That code could not be applied right now. Please try again in a moment.', code: 'promo_unavailable' })
      }
      return refuse('promo_invalid', 400, { error: claim.error, code: 'invalid_promo_code' })
    }
    promoClaimed = claim.counted
  }
  const releasePromoClaim = async () => {
    if (!promoClaimed) return
    const released = await releasePromoRedemption(db, promo.id)
    if (!released.ok) logWarn('race-register', 'promo use not given back after a registration that was not kept', { promo_code_id: promo.id, err: released.error })
  }

  // Create the race_registration. Paid races start as pending_payment;
  // free races (total_cents=0) jump straight to confirmed via the
  // payment helper below.
  const initialStatus = pricing.total_cents > 0 ? 'pending_payment' : 'confirmed'
  const { data: registration, error: regErr } = await db
    .from('race_registrations')
    .insert({
      race_event_id: race.id,
      team_id: teamId,
      contact_id: captain.contactId,
      status: initialStatus,
      wave_id: waveId,
      team_composition: pricing.team_composition,
      promo_code_id: promo?.id || null,
      promo_discount_cents: promo ? promoDiscountCents : null,
      // TIERS.1 — the tier bought; only such entries consume tier seats.
      pricing_tier_id: tier?.id ?? null,
      // QUESTIONS.1 — the entry-level answers.
      answers: answers.entry,
      // The caller's own columns (the public form: attribution, the marketing
      // tick, a solo's looking_for_team), read here, where the route read them.
      ...(registrationFields ? await registrationFields() : {}),
    })
    .select('id, registered_at, wave_id, contact_id')
    .single()

  if (regErr) {
    await releasePromoClaim()
    // FINDTEAM.9 — the solo's fresh team row (and its member row, by cascade)
    // has nothing to belong to now.
    await discard()
    if (regErr.code === '23505' || /duplicate key|unique/i.test(regErr.message || '')) {
      return refuse('duplicate', 409, {
        error: `A registration already exists for this event. If this is you, check your email for the confirmation/payment link.`,
        code: 'already_registered',
      })
    }
    return refuse('registration', 500, { error: regErr.message })
  }

  // ─── kick off the payment (or mark paid for free entry) ──────────
  let paymentResult
  try {
    // W1.L3b — the checkout returns to the EVENT LOCATION's tenant host
    // (resolveCustomerBaseUrl floors to the CRM host, never throws past it).
    const baseUrl = await resolveCustomerBaseUrl(db, race.location_id)
    const returnUrl = `${baseUrl}/event/${race.slug}/confirmed?registration=${registration.id}`
    // Stripe-hosted checkout needs a cancel target (buyer backs out); Revolut
    // ignores it. Send them back to the event page.
    const cancelUrl = `${baseUrl}/event/${race.slug}`
    paymentResult = await createRacePayment({
      db,
      race,
      registration,
      captain: {
        name: captain.name,
        email: captain.email,
        phone: captain.phone,
      },
      pricing,
      returnUrl,
      cancelUrl,
      ...(paymentMetadata ? { paymentMetadata } : {}),
    })
  } catch (e) {
    // Roll back the registration so the team can retry — leaving a
    // pending_payment row with no payment is operator confusion. A solo's
    // team row goes with it (FINDTEAM.9), once the registration is gone.
    const { error: rollbackErr } = await db.from('race_registrations').delete().eq('id', registration.id)
    if (rollbackErr) {
      logWarn('race-register', 'registration rollback failed after payment init error', { registrationId: registration.id, err: rollbackErr.message })
    } else {
      // The entry is gone, so its use of the code is too.
      await releasePromoClaim()
      await discard()
    }
    return refuse('payment_init', 502, {
      error: `Could not start payment: ${e.message || 'unknown error'}`,
      code: 'payment_init_failed',
    })
  }

  return { ok: true, registration, paymentResult, initialStatus }
}
