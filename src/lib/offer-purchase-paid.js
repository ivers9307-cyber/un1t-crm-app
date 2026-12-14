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
//
// IPLOG.1 — the buyer's address goes on their contact's IP log. A buyer on this
// rail has no contact until they have paid, and the Purchase step removes the
// address from the row, so it is read first (heldAddress) and recorded once the
// contact is linked. Neither step throws: the log never costs a buyer anything.
import { linkOrCreateContactForPurchase, notifyStaffOfPaidPurchase } from './sale-offers'
import { sendOfferPurchaseEmail } from './offer-purchase-emails'
import { sendOfferPurchaseConversion } from './offer-purchase-conversion'
import { OFFER_CLASS_PACK_CATEGORY } from './pack-purchase-rules'
import { placeContactNow } from './pipeline-place-now'
import { heldClientData } from './trial-purchase-conversion'
import { recordContactIp } from './contact-ip-log'
import { logWarn } from './log'

export async function runOfferPaidSideEffects(db, purchase) {
  // IPLOG.1 — before the Purchase step below takes the address off the row.
  const held = await heldAddress(db, purchase.id)
  // OFFERTRACK.1 — the Meta Purchase, once, here at the paid transition. Never throws.
  await sendOfferPurchaseConversion(db, purchase.id)
  const { contactId } = await linkOrCreateContactForPurchase(db, purchase)
  await recordBuyerAddress(db, purchase, contactId, held)
  await notifyStaffOfPaidPurchase(db, purchase, purchase.offer || {})
  await sendOfferPurchaseEmail(db, {
    purchase: { ...purchase, contact_id: purchase.contact_id || contactId || null },
    offer: purchase.offer || {},
    kind: 'paid',
  })
  await placePackBuyerNow(db, purchase, contactId)
}

// IPLOG.1 — the address the buyer's row still holds, or null. Never throws: a
// row that cannot be read records nothing and the sale carries on.
async function heldAddress(db, purchaseId) {
  try {
    const { data, error } = await db.from('offer_purchases').select('attribution').eq('id', purchaseId).maybeSingle()
    if (error) {
      logWarn('offer-purchase-paid', 'buyer address unread; nothing goes on the IP log', { purchaseId, code: error.code ?? null })
      return null
    }
    return heldClientData(data?.attribution)
  } catch (e) {
    logWarn('offer-purchase-paid', 'buyer address unread; nothing goes on the IP log', { purchaseId, errName: e?.name ?? null })
    return null
  }
}

// IPLOG.1 — one row on the buyer's IP log, tied to this purchase. Never throws.
async function recordBuyerAddress(db, purchase, linkedContactId, held) {
  const contactId = linkedContactId || purchase?.contact_id || null
  if (!held || !contactId) return
  try {
    await recordContactIp(db, { contactId, locationId: purchase.location_id, action: 'purchase', detail: purchase.offer?.name, sourceType: 'offer_purchase', sourceId: purchase.id, ...held })
  } catch (e) {
    logWarn('offer-purchase-paid', 'buyer address not recorded', { purchaseId: purchase.id, errName: e?.name ?? null })
  }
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
