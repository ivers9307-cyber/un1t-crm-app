// AUDFACTS.1 — the pure rules that say whether a un1t.online transaction is a
// paid class pack or a trial, and which products are a studio's paid trial.
//
// Moved here, unchanged, from src/lib/membership/reads/un1t-online-shape.js
// and src/lib/paid-trial-products.js (both re-export them), so that
// src/lib/audience-fact-loaders.js can ask "did this person buy a class pack"
// without importing a un1t.online or Glofox module: the audience filter is on
// the import path of the refund card (tests/un1t-online-write-guard.test.js,
// UN1TWRITE.8), which may name neither. This file imports nothing.

const lower = (v) => String(v ?? '').trim().toLowerCase()
const productOf = (productsById, id) => productsById?.get?.(id) ?? null
const EMPTY_IDS = new Set()
const clean = (v) => (typeof v === 'string' ? v.trim() : '')

/**
 * A €0 one-time product is the free trial, never a class pack. An UNPRICED
 * product (price_cents null) is not €0: it is unknown, and never a trial.
 */
export const isTrialProduct = (p) => p?.type === 'one_time' && p.price_cents != null && Number(p.price_cents) === 0

// PAIDTRIALAMOUNT.1 — judged by what was PAID, never by the product's current
// price: un1t.online product 674d62bf was the free 3-credit trial until
// 24 Oct 2026 and was then repriced to €39 under the same id, so its 64 €0
// transactions are free trials sold under the old price (see trialsTaken), not
// €39 purchases. A null or zero amount is never a paid trial.
export const isPaidTrialTx = (t, paidTrialProductIds) => t?.product_id != null
  && paidTrialProductIds instanceof Set && paidTrialProductIds.has(t.product_id)
  && Number(t.amount_cents) > 0

/**
 * A paid class pack: product_type 'pack', amount_cents > 0, not refunded, and
 * not a trial product (a trial is never a pack customer, whatever it cost). A
 * product we cannot read (deleted upstream) is not a trial product.
 */
export function isPaidPack(t, productsById, paidTrialProductIds = EMPTY_IDS) {
  return lower(t?.product_type) === 'pack' && Number(t.amount_cents) > 0 && t.refunded !== true
    && !isTrialProduct(productOf(productsById, t.product_id))
    // HATCH39 — the €39 trial is sold as a `pack`; it is a trial, never a pack.
    && !isPaidTrialTx(t, paidTrialProductIds)
}

/**
 * PACKSIZE.1 — a class pack is this many classes or more (Richard, 30 Nov
 * 2026: "packs of 5 or more only"). A single class credit, or any pack smaller
 * than this, is a purchase ("bought anything") but not a class pack.
 */
export const MIN_PACK_CLASSES = 5

/**
 * A class pack BOUGHT on un1t.online: a paid pack (isPaidPack: never a free or
 * paid trial, never free credits, never refunded) of MIN_PACK_CLASSES classes
 * or more. The one definition, read by the audience filter
 * (audience-fact-loaders.js) and by the pipeline boards (PACKCONVERT.1).
 *
 * When the size cannot be read (the product was deleted upstream, or carries
 * no finite positive credits_per_period) the caller says which way the doubt
 * goes: `unknownSizeCounts` true (the default) for the audience filter, which
 * exists to keep a recent buyer OUT of a send; false for a board, which never
 * moves anyone on an unknown.
 */
export function isClassPackPurchase(t, productsById, paidTrialProductIds = EMPTY_IDS, { unknownSizeCounts = true } = {}) {
  if (!isPaidPack(t, productsById, paidTrialProductIds)) return false
  const size = Number(productOf(productsById, t.product_id)?.credits_per_period)
  if (!Number.isFinite(size) || size <= 0) return unknownSizeCounts === true
  return size >= MIN_PACK_CLASSES
}

/** The offers page's category for a class pack (sale_offers.category). */
export const OFFER_CLASS_PACK_CATEGORY = 'class_pack'

/** An offer_purchases row, read with its `sale_offers(category)`, that sold a class pack. */
export const isClassPackOffer = (row) => row?.sale_offers?.category === OFFER_CLASS_PACK_CATEGORY

/** The paid-trial product ids in a location's settings jsonb (strings, trimmed, non-empty). Pure. */
export function paidTrialIdsFromSettings(settings) {
  const list = settings?.pipelines?.paid_trial?.un1t_product_ids
  if (!Array.isArray(list)) return []
  return list.map(clean).filter(Boolean)
}

/** un1t.online subscription statuses that hold a membership ('active' or 'past_due'). */
export const UN1T_MEMBER_STATUSES = Object.freeze(['active', 'past_due'])
/** True for a subscription that holds a membership: status 'active' or 'past_due'. */
export const isActiveSub = (s) => UN1T_MEMBER_STATUSES.includes(s?.status)

/**
 * UN1TRADAR.1 — the class-pack holders, as a Set of un1t_user_ids: a client
 * with credit_balance > 0, not unlimited, holding no active subscription, whose
 * LATEST pack transaction was a paid pack (the product's price when we can read
 * it, else what they paid; a €0 pack is never one). shapeCounts and the radar's
 * active base both read this one rule, so they can never disagree.
 */
export function packHolderIds({ subs = [], clients = [], packTxs = [], products = [], paidTrialProductIds = EMPTY_IDS } = {}) {
  const activeUsers = new Set(subs.filter(isActiveSub).map((s) => s.un1t_user_id))

  const priceByProduct = new Map(products.map((p) => [p.un1t_id, p.price_cents]))
  const latestPack = new Map()
  for (const t of packTxs) {
    if (t.product_type !== 'pack' || t.un1t_user_id == null) continue
    // HATCH39 — a paid-trial purchase is not a pack: it never decides holding.
    if (isPaidTrialTx(t, paidTrialProductIds)) continue
    const prev = latestPack.get(t.un1t_user_id)
    if (!prev || String(t.remote_created_at ?? '') >= String(prev.remote_created_at ?? '')) {
      latestPack.set(t.un1t_user_id, t)
    }
  }
  // A product we can read decides; one we cannot (deleted upstream) falls back
  // to what the member actually paid.
  const paidPack = (t) => {
    const price = priceByProduct.has(t.product_id) ? priceByProduct.get(t.product_id) : t.amount_cents
    return Number(price) > 0
  }

  const holders = new Set()
  for (const c of clients) {
    if (!(Number(c.credit_balance) > 0) || c.credit_unlimited === true) continue
    if (activeUsers.has(c.un1t_user_id)) continue
    const t = latestPack.get(c.un1t_user_id)
    if (t && paidPack(t)) holders.add(c.un1t_user_id)
  }
  return holders
}
