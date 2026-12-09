// MCPAGENT.3 — the sales brief's promo reason: who claimed a promo at this
// studio and has bought nothing since.
//
// Generic on purpose (Richard, 1 Dec 2026): it reads `corp_promo_claims` and
// `corp_promos` for whatever promos the studio has, any `promo_key`, any
// `kind`. No promo key, name or page is named in this file, so a promo made
// next month is picked up with no code change. A new claim surface that does
// NOT write `corp_promo_claims` is invisible here.
//
// "Bought" is a membership or a class pack, paid, after the claim was made,
// at ANY studio of the organisation. The offer board's own conversion rule
// (`convertedSince`, shared/pipelines/paid-trial.js) cannot answer this per
// studio: it reads `contacts.glofox_membership_status` and `pack_customer_at`,
// which are Glofox's (another studio's, for a person at both; HATCHPIPE.5).
// And `buyerIds` (src/lib/audience-fact-loaders.js) only takes a fixed window
// of days and reads every buyer of the organisation. So this file reads the
// same three purchase tables `buyerIds` reads, bounded to the claimers, and
// judges each row with the same rules:
//   Glofox      `classifyGlofoxInvoice` (a first subscription payment, or a
//               lone upfront payment naming a class pack). A PAID row existing
//               is all `glofox_invoices` is asked: never an amount owed.
//   un1t.online a `sub_initial`, or `isPaidPack` (a paid trial is judged by
//               the amount paid on a paid-trial product and is never a pack).
//   Offers page a paid `offer_purchases` row in category membership or class_pack.
// One difference from the audience filter, on the safe side: a pack of any
// size counts as bought here (the filter leaves out packs under five classes),
// so the brief never says "nothing bought" about someone who bought a pack.

import { classifyGlofoxInvoice } from '@/lib/audience-fact-loaders'
import { isPaidPack } from '@/lib/pack-purchase-rules'
import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'
import { selectAll, selectAllByKeys } from '@/lib/select-all'

/** A claim that gave the person something: granted, or handed to staff and handled. */
export const PROMO_CLAIM_STATUSES = Object.freeze(['granted', 'handled'])
const BOUGHT_OFFER_CATEGORIES = Object.freeze(['membership', 'class_pack'])
/** Contact ids per .in(), as the card signals chunk them. */
const KEY_CHUNK = 200
const NO_PRODUCTS = new Map()

const msOf = (v) => {
  if (v == null) return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? ms : null
}
const cleanIds = (ids) => [...new Set((ids || []).filter(Boolean))]

/**
 * These people's promo claims at the studio, oldest first.
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string }, contactIds: string[] }} args
 * @returns {Promise<Array<{ id: string, contact_id: string, promo_key: string, status: string, platform: string | null,
 *   credits: number | null, created_at: string, expires_at: string | null }>>}
 * @throws on a failed read
 */
export async function readPromoClaims(db, { studio, contactIds }) {
  if (!studio?.id) throw new TypeError('sales brief promos: a studio is required')
  return selectAllByKeys(cleanIds(contactIds), (keys, from, to) => db.from('corp_promo_claims')
    .select('id, contact_id, promo_key, status, platform, credits, created_at, expires_at')
    .eq('location_id', studio.id)
    .in('status', PROMO_CLAIM_STATUSES)
    .in('contact_id', keys)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, to), { chunkSize: KEY_CHUNK })
}

/** The studio and its organisation's other studios, as ids. */
async function organisationStudioIds(db, studio) {
  if (!studio.organization_id) return [studio.id]
  const rows = await selectAll((from, to) => db.from('locations')
    .select('id')
    .eq('organization_id', studio.organization_id)
    .order('id', { ascending: true })
    .range(from, to))
  return [...new Set([studio.id, ...rows.map((r) => r.id)])]
}

/**
 * When each of these people bought a membership or a class pack at any of the
 * studios, at or after `sinceIso`: Map<contactId, number[]> of instants (ms).
 */
async function purchaseTimes(db, { studioIds, contactIds, sinceIso }) {
  const byKeys = (build) => selectAllByKeys(contactIds, build, { chunkSize: KEY_CHUNK })
  const [invoices, transactions, offers] = await Promise.all([
    byKeys((keys, from, to) => db.from('glofox_invoices')
      .select('id, contact_id, amount_cents, line_item_subtypes, invoice_date, raw_payload')
      .in('location_id', studioIds)
      .eq('status', 'PAID')
      .gte('invoice_date', sinceIso)
      .in('contact_id', keys)
      .order('id', { ascending: true })
      .range(from, to)),
    byKeys((keys, from, to) => db.from('un1t_transactions')
      .select('id, location_id, contact_id, product_id, product_type, type, amount_cents, refunded, remote_created_at')
      .in('location_id', studioIds)
      .gte('remote_created_at', sinceIso)
      .in('contact_id', keys)
      .order('id', { ascending: true })
      .range(from, to)),
    byKeys((keys, from, to) => db.from('offer_purchases')
      .select('id, contact_id, paid_at, sale_offers!inner(category)')
      .in('location_id', studioIds)
      .eq('state', 'paid')
      .gte('paid_at', sinceIso)
      .in('contact_id', keys)
      .order('id', { ascending: true })
      .range(from, to)),
  ])

  const times = new Map()
  const add = (contactId, at) => {
    const ms = msOf(at)
    if (!contactId || ms == null) return
    if (!times.has(contactId)) times.set(contactId, [])
    times.get(contactId).push(ms)
  }

  for (const row of invoices) {
    const what = classifyGlofoxInvoice(row)
    if (what.membership || what.classPack) add(row.contact_id, row.invoice_date)
  }

  // A paid trial is sold as a `pack` on un1t.online: the studio's paid-trial
  // products say which paid rows are a trial, never a pack. Read only for a
  // studio that has a paid pack-shaped row to judge; a failed read throws
  // ("could not read" must never become "no paid trials").
  const live = transactions.filter((t) => t.refunded !== true)
  const packShaped = live.filter((t) => isPaidPack(t, NO_PRODUCTS))
  const paidTrialIdsByStudio = new Map()
  for (const studioId of new Set(packShaped.map((t) => t.location_id))) {
    paidTrialIdsByStudio.set(studioId, await paidTrialProductIdsFor(db, studioId))
  }
  for (const t of live) {
    const bought = t.type === 'sub_initial'
      || isPaidPack(t, NO_PRODUCTS, paidTrialIdsByStudio.get(t.location_id) ?? new Set())
    if (bought) add(t.contact_id, t.remote_created_at)
  }

  for (const row of offers) {
    if (BOUGHT_OFFER_CATEGORIES.includes(row?.sale_offers?.category)) add(row.contact_id, row.paid_at)
  }
  return times
}

/**
 * Of these people, who claimed a promo at the studio and has bought no
 * membership and no class pack since the claim. One entry per promo a person
 * claimed (their latest claim of it), oldest claim first, with the promo's own
 * display name ('' when the promo row is gone: the label then reads "Promo").
 *
 * A purchase made BEFORE the claim does not count against it: an old pack
 * customer who claims a new promo and buys nothing after it is still a claimer.
 * (The classifier leaves them off the brief all the same while that pack has
 * credits to spare: SALESBRIEF.5.)
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string, organization_id?: string | null }, contactIds: string[], claims?: object[] }} args
 *   `claims` are readPromoClaims() rows the caller already holds; omitted, they are read here.
 * @returns {Promise<Map<string, Array<{ name: string, claimed_at: string }>>>}
 * @throws on any failed read: the caller then knows nothing about anyone's promos
 */
export async function promoClaimersWithoutPurchase(db, { studio, contactIds, claims }) {
  if (!studio?.id) throw new TypeError('sales brief promos: a studio is required')
  const wanted = new Set(cleanIds(contactIds))
  const rows = (claims ?? await readPromoClaims(db, { studio, contactIds }))
    .filter((c) => c?.contact_id && wanted.has(c.contact_id) && PROMO_CLAIM_STATUSES.includes(c.status) && msOf(c.created_at) != null)
  const out = new Map()
  if (rows.length === 0) return out

  // One claim per person and promo: the latest.
  const latest = new Map()
  for (const claim of rows) {
    const key = `${claim.contact_id}\u0000${claim.promo_key}`
    const prev = latest.get(key)
    if (!prev || msOf(claim.created_at) >= msOf(prev.created_at)) latest.set(key, claim)
  }
  const kept = [...latest.values()]
  const claimers = cleanIds(kept.map((c) => c.contact_id))
  const sinceIso = new Date(Math.min(...kept.map((c) => msOf(c.created_at)))).toISOString()

  const [promos, studioIds] = await Promise.all([
    selectAll((from, to) => db.from('corp_promos')
      .select('id, key, name')
      .eq('location_id', studio.id)
      .order('id', { ascending: true })
      .range(from, to)),
    organisationStudioIds(db, studio),
  ])
  const nameByKey = new Map(promos.map((p) => [p.key, typeof p.name === 'string' ? p.name : '']))
  const bought = await purchaseTimes(db, { studioIds, contactIds: claimers, sinceIso })

  kept.sort((a, b) => msOf(a.created_at) - msOf(b.created_at) || String(a.id).localeCompare(String(b.id)))
  for (const claim of kept) {
    const claimedMs = msOf(claim.created_at)
    if ((bought.get(claim.contact_id) || []).some((ms) => ms > claimedMs)) continue
    if (!out.has(claim.contact_id)) out.set(claim.contact_id, [])
    out.get(claim.contact_id).push({ name: nameByKey.get(claim.promo_key) ?? '', claimed_at: claim.created_at })
  }
  return out
}
