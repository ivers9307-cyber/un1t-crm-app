// PACKCONVERT.1 — the class packs a studio's own record says a person BOUGHT,
// for the pipeline boards of a studio whose boards read contacts (Stillorgan).
//
// Richard, 9 Dec 2026: someone who buys a class pack moves to Converted, as
// someone who buys a membership does. The boards could only see a pack as a
// credit balance (contacts.trial_credits_remaining, pack_customer_at), and a
// €39 trial's own credits fill the same balance, so a trialist who bought a
// pack on the offers page stayed in Trial Done: Glofox goes on calling them
// `trial`. What the boards needed is a PURCHASE, with a date.
//
// Where a purchase can be told at a contacts-input studio: the offers page,
// and only there. offer_purchases is the CRM's own dated record of what was
// paid for, and `category = class_pack` is the one definition the audience
// filter already uses (pack-purchase-rules.js, isClassPackOffer). A paid trial
// is a trial_purchases row and free promo credits are a corp_promo_claims row:
// neither is ever in this table, so neither can move anyone. A pack sold inside
// Glofox itself leaves no dated purchase the CRM can trust (glofox_invoices is
// stale; the credit balance cannot tell a bought pack from a free one), so it
// goes on moving by Glofox's own status, as before.
//
// The times are attached to the classifier input as `packs_bought_at`
// (shared/pipelines/pack-purchases.js): never a contacts column, so nothing
// has to keep a stamp in step with the purchase.
//
// Every read answers { ok: false, reason } on a failure, and a caller that
// places people places NOBODY then: "could not read" must never become "bought
// nothing", which would drag a pack buyer back to Trial Done and start the
// trial-done offer at them. A hosted un1t.online studio does not use this
// file: its boards read the purchases off the un1t.online snapshot
// (membership/reads/un1t-online-shape.js). Logs carry ids only.
//
// Known limit: a pack refunded in Revolut still reads `paid` here (the offers
// page records no refund), as it does for the audience filter.
//
// SALESBRIEF.6 — the morning sales brief reads the same list at a Glofox studio
// (studio-agents/sales-brief/snapshots.js, loadPackPurchasesForLocation): a
// pack bought since the trial began takes the buyer off the brief. A change to
// what counts as bought here changes the boards and the brief together.

import { logWarn } from './log.js'
import { selectAll } from './select-all.js'
import { isClassPackOffer } from './pack-purchase-rules.js'

export const PACK_PURCHASES_UNREADABLE = 'pack_purchases_unreadable'

const COLS = 'id, contact_id, paid_at, sale_offers!inner(category)'
const PAGE = 1000
const ERR_MAX = 200
const bounded = (e) => String(e?.message || e || '').slice(0, ERR_MAX)

const readable = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v))
const oldestFirst = (times) => times.sort((a, b) => Date.parse(a) - Date.parse(b))

// A paid class pack with a time it was paid. A row with no readable paid_at
// cannot date a conversion, so it is left out rather than guessed.
const isDatedPack = (row) => isClassPackOffer(row) && readable(row?.paid_at)

/**
 * One person's class pack purchases at a studio, as the times they were paid,
 * oldest first. One indexed read.
 *
 * @returns {Promise<{ ok: true, boughtAt: string[] } | { ok: false, reason: 'pack_purchases_unreadable', err: string }>}
 */
export async function loadPackPurchasesForContact(db, { locationId, contactId } = {}) {
  if (!locationId || !contactId) return { ok: true, boughtAt: [] }
  let data
  let error
  try {
    ({ data, error } = await db
      .from('offer_purchases')
      .select(COLS)
      .eq('location_id', locationId)
      .eq('contact_id', contactId)
      .eq('state', 'paid')
      .order('id', { ascending: true }))
  } catch (e) {
    error = e
  }
  if (error) {
    logWarn('pipeline-pack-purchases', 'offer_purchases read failed', { locationId, contactId, err: bounded(error) })
    return { ok: false, reason: PACK_PURCHASES_UNREADABLE, err: bounded(error) }
  }
  const rows = Array.isArray(data) ? data : []
  return { ok: true, boughtAt: oldestFirst(rows.filter(isDatedPack).map((r) => r.paid_at)) }
}

/**
 * Every buyer's class pack purchases at a studio, keyed by contact id, each
 * list oldest first. One paged read for a whole placement run.
 *
 * @returns {Promise<{ ok: true, boughtAtByContact: Map<string, string[]> }
 *   | { ok: false, reason: 'pack_purchases_unreadable', err: string }>}
 */
export async function loadPackPurchasesForLocation(db, { locationId } = {}) {
  const boughtAtByContact = new Map()
  if (!locationId) return { ok: true, boughtAtByContact }
  let rows
  try {
    rows = await selectAll((from, to) => db
      .from('offer_purchases')
      .select(COLS)
      .eq('location_id', locationId)
      .eq('state', 'paid')
      .order('id', { ascending: true })
      .range(from, to), { pageSize: PAGE })
  } catch (e) {
    logWarn('pipeline-pack-purchases', 'offer_purchases read failed', { locationId, err: bounded(e) })
    return { ok: false, reason: PACK_PURCHASES_UNREADABLE, err: bounded(e) }
  }
  for (const r of rows) {
    if (!r?.contact_id || !isDatedPack(r)) continue
    if (!boughtAtByContact.has(r.contact_id)) boughtAtByContact.set(r.contact_id, [])
    boughtAtByContact.get(r.contact_id).push(r.paid_at)
  }
  for (const times of boughtAtByContact.values()) oldestFirst(times)
  return { ok: true, boughtAtByContact }
}

/**
 * A classifier input with the person's class pack purchases attached. Never
 * mutates the row it is given.
 *
 * @param {object|null} contact
 * @param {string[]} [boughtAt]  from one of the loaders above
 */
export const withPackPurchases = (contact, boughtAt) => ({
  ...(contact || {}),
  packs_bought_at: Array.isArray(boughtAt) ? boughtAt : [],
})
