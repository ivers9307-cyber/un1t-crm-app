// Side effects of an offer purchase that THIS caller just marked paid
// (REVPAY.3). One copy for the three paths that can settle a purchase: the
// signed webhook (/api/webhooks/revolut/offer-payments), the public status
// route's rate-capped recheck (/api/public/offer-purchases/[id]) and the
// reconcile cron (/api/cron/revolut-reconcile). Call it only when
// markOfferPurchaseState returned `{ changed: true, state: 'paid' }`.
//
// The Meta Purchase (OFFERTRACK.1), the contact link/tag, the staff ops alert, then the buyer receipt. The receipt
// deliberately says "within 24 hours", NOT "it's ready": fulfilment is a
// manual Glofox step that has not happened yet. Throws on a failure so each
// caller logs it under its own module; none of them may fail its response.
//
// PACKCONVERT.1 — last, a class pack moves the buyer's pipeline card to
// Converted now (placePackBuyerNow below). It runs after the receipt and never
// throws: the board must never cost a buyer their receipt.
import { linkOrCreateContactForPurchase, notifyStaffOfPaidPurchase } from './sale-offers'
import { sendOfferPurchaseEmail } from './offer-purchase-emails'
import { sendOfferPurchaseConversion } from './offer-purchase-conversion'
import { OFFER_CLASS_PACK_CATEGORY } from './pack-purchase-rules'
import { placeContactNow } from './pipeline-place-now'
import { logWarn } from './log'

export async function runOfferPaidSideEffects(db, purchase) {
  // OFFERTRACK.1 — the Meta Purchase, once, here at the paid transition. Never throws.
  await sendOfferPurchaseConversion(db, purchase.id)
  const { contactId } = await linkOrCreateContactForPurchase(db, purchase)
  await notifyStaffOfPaidPurchase(db, purchase, purchase.offer || {})
  await sendOfferPurchaseEmail(db, {
    purchase: { ...purchase, contact_id: purchase.contact_id || contactId || null },
    offer: purchase.offer || {},
    kind: 'paid',
  })
  await placePackBuyerNow(db, purchase, contactId)
}

// PACKCONVERT.1 (Richard, 9 Dec 2026) — someone who buys a class pack moves to
// Converted, as someone who buys a membership does. The purchase row is paid
// and linked to its contact by now, so the placement reads it like any other
// (pipeline-pack-purchases.js) and the card moves at the moment of purchase
// instead of at tonight's run. The Converted stage's follow-up starts from
// this move, as it does when the Glofox sync moves a new member
// (`moveFollowUps`). Only a class pack: a membership bought here moves when
// Glofox says the person is a member. A studio whose boards read un1t.online
// is left to its own pass (ensureDealForContact answers `leave`).
//
// Never throws. A card that could not be placed is logged, with ids only, and
// tonight's run places it.
async function placePackBuyerNow(db, purchase, contactId) {
  if (!contactId || !purchase?.location_id) return
  if (purchase?.offer?.category !== OFFER_CLASS_PACK_CATEGORY) return
  const ids = { purchaseId: purchase.id, locationId: purchase.location_id, contactId }
  try {
    const placed = await placeContactNow(db, { locationId: purchase.location_id, contactId, moveFollowUps: true })
    if (!placed?.ok) {
      logWarn('offer-purchase-paid', 'pack buyer not placed; the nightly run will place them', { ...ids, reason: placed?.reason ?? null })
    } else if (placed.deal?.action === 'error') {
      logWarn('offer-purchase-paid', 'pack buyer not placed; the nightly run will place them', { ...ids, reason: 'placement_error' })
    }
  } catch (e) {
    logWarn('offer-purchase-paid', 'pack buyer placement threw; the nightly run will place them', { ...ids, errName: e?.name ?? null })
  }
}
