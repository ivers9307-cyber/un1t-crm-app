// sale-offers.js — domain logic for the weekend "lock in" sale (OFFERS.*).
//
// The catalogue lives in sale_offers (mig 503) and purchases in
// offer_purchases. Payments ride the shared UN1T Revolut merchant rail
// (src/lib/revolut.js); the webhook route calls markOfferPurchaseState and
// then, fire-and-forget, linkOrCreateContactForPurchase +
// notifyStaffOfPaidPurchase. Prices are only ever read from sale_offers —
// nothing in here accepts a client-supplied amount.

import { findOrCreateRaceContact } from './race-contact-linking'
import { writeContactTag } from './contact-tags'
import { sendOpsAlert } from './ops-alerts'
import { notifyNewSale, ringSaleAfterResponse } from './sale-alert'
import { escapeHtml } from './html-escape'
import { resolveZone, DEFAULT_TZ } from '@shared/zoned-time'

// The purchase tag is the buyer-suppression signal for the sale's emails.
// Per sale: 'offer-sale-aug-2026' was the August weekend sale;
// 'offer-sale-nov-2026' the Tuesday-midnight class-pack sale (OFFERS.8);
// Black Friday 2026 is 'offer-sale-bf-2026' (BLACKFRIDAY.2).
export const OFFER_SALE_TAG = 'offer-sale-bf-2026'

/** Active but not yet open: starts_at is still ahead (the Black Friday head start). */
export function offerIsUpcoming(offer, now = new Date()) {
  if (!offer?.active) return false
  return new Date(offer.starts_at).getTime() > now.getTime()
}

export function offerIsOpen(offer, now = new Date()) {
  if (!offer?.active) return false
  const t = now.getTime()
  if (t < new Date(offer.starts_at).getTime()) return false
  // GIFTCARD.1 — ends_at NULL means evergreen (a gift card has no deadline).
  // Guard explicitly: new Date(null) is the epoch, not "no end", so the old
  // unconditional comparison would have closed every gift card instantly.
  if (offer.ends_at == null) return true
  return t <= new Date(offer.ends_at).getTime()
}

/** True when this offer is a timed sale (drives countdown + deadline copy). */
export function offerHasDeadline(offer) {
  return Boolean(offer?.ends_at)
}

/**
 * STANDINGOFFER.1 — a standing offer: one read WITH its end date that has
 * none (a studio's everyday product page, as opposed to a dated sale). It is
 * not a sale, so its buyer gets no sale tag and staff have no bonus to add.
 * `=== null` on purpose: an offer object that never carried `ends_at` (the
 * Revolut path joins the offer without it) is unread, not "no end".
 */
export function isStandingOffer(offer) {
  return offer != null && offer.ends_at === null
}

export function formatEuro(cents) {
  return '€' + (cents / 100).toLocaleString('en-IE', { maximumFractionDigits: 0 })
}

// Human deadline for customer-facing copy, e.g. "MONDAY 10 AUGUST, 23:59".
// DERIVED from the offer's ends_at, never hard-coded — the sale window is
// operator-editable in SQL, and a hard-coded date silently disagrees with
// the live countdown the moment the window moves (it did: the footer read
// "MONDAY 11 AUGUST" while ends_at was a Tuesday). Formats an absolute
// instant into the offer's studio wall-clock via Intl (TZ.16: `zone`, the
// zone of sale_offers.location_id; DEFAULT_TZ when none is given), so no
// naive Date parsing. Customer copy: no zone abbreviation.
export function formatSaleDeadline(endsAt, { uppercase = true, zone = DEFAULT_TZ } = {}) {
  if (!endsAt) return ''
  const d = new Date(endsAt)
  if (Number.isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-IE', {
    timeZone: resolveZone(zone),
    weekday: 'long', day: 'numeric', month: 'long',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).reduce((acc, p) => { acc[p.type] = p.value; return acc }, {})
  const text = `${parts.weekday} ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute}`
  return uppercase ? text.toUpperCase() : text
}

// REVPAY.1 — `throwOnError`: a failed read throws instead of reading as "no
// row", so the Revolut webhook can defer rather than drop the payment.
export async function resolveOfferPurchaseByOrderId(db, orderId, { throwOnError = false } = {}) {
  const { data, error } = await db
    .from('offer_purchases')
    .select('*, offer:offer_id ( id, slug, name, bonus_headline, price_cents, category )')
    .eq('revolut_order_id', orderId)
    .eq('payment_provider', 'revolut') // BLACKFRIDAY.4: never a un1t.online row
    .maybeSingle()
  if (error && throwOnError) throw error
  return data || null
}

// Revolut order states → our purchase states. 'authorised'/'processing' are
// transitional — we only act on terminal states and let the webhook retry
// or the next event settle it.
const STATE_MAP = { completed: 'paid', failed: 'failed', cancelled: 'cancelled' }

// `casOnState` (REVPAY.3) makes the write a compare-and-set on the state the
// caller read: zero rows means another path settled it first, so this caller
// reports no change and runs no paid side effects. All three Revolut paths
// pass it (the webhook, the public status poll, the reconcile cron), which
// closes the race where two of them both saw 'created' and both sent the
// receipt and the staff alert.
export async function markOfferPurchaseState({ db, purchase, providerState, casOnState = false }) {
  const next = STATE_MAP[providerState]
  if (!next || purchase.state === next) return { changed: false, state: purchase.state }
  if (purchase.state === 'paid') return { changed: false, state: 'paid' } // never downgrade a paid row
  const patch = { state: next, updated_at: new Date().toISOString() }
  if (next === 'paid' && !purchase.paid_at) patch.paid_at = new Date().toISOString()
  if (casOnState) {
    const { data, error } = await db.from('offer_purchases').update(patch)
      .eq('id', purchase.id).eq('state', purchase.state).select('id')
    if (error) throw new Error(`offer_purchases update: ${error.message}`)
    if (!Array.isArray(data) || data.length === 0) return { changed: false, state: purchase.state }
    return { changed: true, state: next }
  }
  const { error } = await db.from('offer_purchases').update(patch).eq('id', purchase.id)
  if (error) throw new Error(`offer_purchases update: ${error.message}`)
  return { changed: true, state: next }
}

// Resolve the buyer to a CRM contact (org-scoped — the public-form rule from
// LEADCAP.1, and the helper's default since W0.6: contacts_email_org_unique
// (mig 712) is per organisation, so restrictToOrg keeps a known email from
// resolving a stranger's row in another tenant) and tag them in BOTH tag
// systems (contacts.tags text[] + contact_tags rows).
// STANDINGOFFER.1 — `tag: null` links the buyer and writes no tag: a standing
// offer's buyer is not a sale buyer, and the sale tag suppresses sale emails.
export async function linkOrCreateContactForPurchase(db, purchase, { tag = OFFER_SALE_TAG } = {}) {
  const contactId = await findOrCreateRaceContact({
    db,
    locationId: purchase.location_id,
    email: purchase.buyer_email,
    name: purchase.buyer_name,
    phone: purchase.buyer_phone,
    restrictToOrg: true,
    insertFields: { lead_source: 'offer_sale' },
  })
  if (!contactId) return { contactId: null }

  await db.from('offer_purchases')
    .update({ contact_id: contactId, updated_at: new Date().toISOString() })
    .eq('id', purchase.id)

  if (!tag) return { contactId }

  await writeContactTag(db, { contactId, locationId: purchase.location_id, tag })

  const { data: contact } = await db.from('contacts').select('tags').eq('id', contactId).maybeSingle()
  const tags = Array.isArray(contact?.tags) ? contact.tags : []
  if (!tags.includes(tag)) {
    await db.from('contacts').update({ tags: [...tags, tag] }).eq('id', contactId)
  }
  return { contactId }
}

// Staff notice on a paid purchase — the ops email to org-configured recipients
// (sendOpsAlert never throws) plus the owners-and-managers "new sale" push
// (SALEALERT.1), which replaces the old uncategorised master-push fallback.
// Staff-facing copy.
/** Any whitespace run (newlines included) to one space, trimmed; '' for non-strings. */
export function oneLine(v) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
}

/**
 * The staff alert's closing instruction (BLACKFRIDAY.9). Only a Glofox
 * studio's membership or pack says "Set them up in Glofox": a Hatch gift card
 * rides Revolut too, and Hatch has no Glofox. A standing un1t.online offer
 * (STANDINGOFFER.1) has no bonus: un1t.online has already put it on the account.
 */
export function staffClosingLine(purchase, offer, loc) {
  if (purchase?.payment_provider === 'un1t_online') {
    if (isStandingOffer(offer)) {
      return 'Already paid in un1t.online and on their account: nothing to add. Mark the sale fulfilled in Approvals.'
    }
    return `Already paid in un1t.online. Add the bonus (${offer?.bonus_headline}) there, then mark the sale fulfilled in Approvals.`
  }
  if (offer?.category === 'gift_card') return 'Issue the gift card, then mark the sale fulfilled in Approvals.'
  if (loc?.membership_source === 'glofox') return 'Set them up in Glofox, then mark the sale fulfilled in Approvals.'
  return 'Set them up, then mark the sale fulfilled in Approvals.'
}

export async function notifyStaffOfPaidPurchase(db, purchase, offer) {
  const { data: loc } = await db
    .from('locations')
    .select('organization_id, name, membership_source')
    .eq('id', purchase.location_id)
    .maybeSingle()
  if (!loc?.organization_id) return { sent: false }

  const amount = formatEuro(purchase.amount_cents)
  // BLACKFRIDAY.9 — names come from the buyer's form or (off-page) a contact
  // row: collapse whitespace so a newline can't break the subject or push.
  const buyerName = oneLine(purchase.buyer_name)
  const offerName = oneLine(offer.name)
  const subject = `NEW SALE: ${offerName} (${amount}) - ${buyerName}`
  const closing = staffClosingLine(purchase, offer, loc)
  const htmlBody = `
    <p><strong>${escapeHtml(buyerName)}</strong> just bought <strong>${escapeHtml(offerName)}</strong>${offer.bonus_headline ? ` (${escapeHtml(offer.bonus_headline)})` : ''} for <strong>${escapeHtml(amount)}</strong>.</p>
    <ul>
      <li>Email: ${escapeHtml(purchase.buyer_email || 'not given')}</li>
      <li>Phone: ${escapeHtml(purchase.buyer_phone || 'not given')}</li>
      <li>Studio: ${escapeHtml(loc.name || purchase.location_id)}</li>
    </ul>
    <p>${escapeHtml(closing)}</p>`
  // SALEALERT.1 — the sale push, fire-and-forget so it never delays the email.
  // A sale paid on un1t.online is keyed on its transaction id whichever path
  // sees it; without one there is no safe key, so it does not ring.
  const onUn1t = purchase.payment_provider === 'un1t_online'
  const saleId = onUn1t ? purchase.un1t_transaction_id : purchase.id
  if (saleId) {
    ringSaleAfterResponse(() => notifyNewSale(db, {
      source: onUn1t ? 'un1t' : 'offer',
      saleId: String(saleId),
      locationId: purchase.location_id,
      itemName: offerName,
      amountCents: purchase.amount_cents,
      buyerFirstName: buyerName.split(' ')[0],
      locationName: loc.name,
      contactId: purchase.contact_id,
    }))
  }

  await sendOpsAlert({
    organizationId: loc.organization_id,
    locationId: purchase.location_id,
    subject,
    htmlBody,
    pushBody: `${buyerName} bought ${offerName} (${amount})`,
    pushFallback: false,
  }, { db })
  return { sent: true }
}
