// AUDFACTS.1 — the facts an audience filter can ask about a person that are
// not columns on the audience view: is a current member (here or at any
// studio), bought a membership / class pack / anything recently, attended a
// class between two dates, was sent a campaign or a WhatsApp broadcast.
//
// Each loader answers one question with the contact ids it is true for.
// audience-filter.js turns those into one id predicate (resolveVirtualIdSets),
// exactly as it does for tags and events.
//
// WHY THIS FILE EXISTS. On 30 Nov 2026 none of these questions could be asked
// in the builder, so the lists were built by hand in SQL: 30 of the last 34
// WhatsApp broadcasts and 15 of the last 49 campaigns carried a pasted id list,
// and the Black Friday email reached 3 people who had bought in the last three
// weeks. One definition of each fact, here, replaces a query per send.
//
// THE DEFINITIONS (change them here and in docs/rules/conventions.md):
//   current member   Glofox studio: a `time` membership whose status is
//                    member / credit_member, in ANY state (paused and locked
//                    members are still members). un1t.online studio:
//                    contact_studios.membership_status = 'active'. A class
//                    pack, a trial and ClassPass are NOT a membership.
//   pack holder      holds unused class credits from a PAID class pack and no
//                    membership (PACKHOLD.1). Glofox studio: status member /
//                    credit_member, not a `time` membership, and a credit
//                    balance over zero (contacts.trial_credits_remaining,
//                    which despite its name is the balance of every active
//                    credit pack, written by the Glofox sync). un1t.online
//                    studio: the existing packHolderIds rule (a credit balance
//                    whose latest pack was a paid one; a trial is never a
//                    pack), minus current members. An unreadable balance is
//                    "not a holder", so the filter can miss a holder whose
//                    credits were never read, never invent one.
//                    Glofox studio, when the caller asks for it (PACKHOLD.2,
//                    `offerPagePacks`: every audience does): also a person
//                    who PAID for a class pack on the offers page at that
//                    studio, holds a credit balance over zero, and whom Glofox
//                    calls anything short of a member. The pack is added to
//                    their plan by hand and Glofox can go on calling them
//                    `trial`. The purchase is not dated against the trial, so
//                    a buyer who has used the pack up still counts while any
//                    other credits (a trial's, a promo's) sit on the balance.
//   bought           a PAID purchase, never a renewal:
//     membership     Glofox: an invoice with a SUBSCRIPTION_PAYMENT line (the
//                    first payment of a subscription). un1t.online: a
//                    `sub_initial` transaction. Offers page: category
//                    `membership`.
//     class pack     FIVE CLASSES OR MORE (MIN_PACK_CLASSES): a single class
//                    credit is a purchase but not a pack. When the size cannot
//                    be read it counts as a pack: the filter exists to keep a
//                    recent buyer OUT of a send, so the doubt goes that way.
//                    Glofox: a lone UPFRONT_PAYMENT over €0 whose receipt line
//                    names a class pack (GLOFOX_PACK_NAME), unless its amount
//                    is the price of a pack under five classes in the studio's
//                    Glofox catalogue (and of no larger one). un1t.online: the
//                    existing isPaidPack rule (a €0 or paid trial is never a
//                    pack; the paid-trial products come from the studio
//                    setting pipelines.paid_trial.un1t_product_ids, so a paid
//                    trial sold ONLY through a /trial page block must be added
//                    to that setting or it reads as a pack here). Offers page:
//                    category `class_pack`.
//     anything       any of the above, plus every other paid one-off (a paid
//                    trial, a drop-in class, a gift card). Renewals, fees
//                    (CUSTOM_CHARGE) and wallet top-ups are not purchases.
//   Purchases are read across EVERY studio of the organisation: a person who
//   bought at Hatch Street is a recent buyer on Stillorgan's list too.
//
// IMPORTS STAY PURE, AND NAME NO PROVIDER MODULE. AudienceBuilder (a client
// component) imports audience-filter.js for its field list, and the audience
// filter is on the import path of the un1t.online refund card, which may reach
// no Glofox or un1t.online module (tests/un1t-online-write-guard.test.js,
// UN1TWRITE.8). So the provider rules this file needs are the pure ones in
// pack-purchase-rules.js, and the studio's clock is imported on demand.
// pipeline-pack-purchases.js is one of the pure ones: it reads the CRM's own
// offer_purchases table and imports the log, the pager and the pack rules.
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { loadPackPurchasesForLocation } from '@/lib/pipeline-pack-purchases'
import {
  isClassPackPurchase, isClassPackOffer, paidTrialIdsFromSettings, packHolderIds,
  MIN_PACK_CLASSES, OFFER_CLASS_PACK_CATEGORY,
} from '@/lib/pack-purchase-rules'

/** The windows the bought-within filters accept, in days. */
export const PURCHASE_DAYS = Object.freeze(['7', '14', '21', '30', '60', '90'])
/** What a bought-within filter can ask about. */
export const PURCHASE_KINDS = Object.freeze(['membership', 'class_pack', 'anything'])
/** `current_member` values: this studio, or any studio of the organisation. */
export const MEMBER_SCOPES = Object.freeze(['here', 'anywhere'])
// PACKSIZE.1 — a class pack is MIN_PACK_CLASSES classes or more. The number
// and the un1t.online rule live in pack-purchase-rules.js (PACKCONVERT.1: the
// pipeline boards read the same definition); re-exported for its importers.
export { MIN_PACK_CLASSES }
/** The longest attended-between range, in days. */
export const ATTENDED_MAX_DAYS = 366

// campaign_recipients.status values that mean the email left for the person.
// 'bounced' and 'cancelled' never reached them; 'complained' did.
export const EMAIL_SENT_STATUSES = Object.freeze(['sent', 'delivered', 'opened', 'clicked', 'complained'])
// whatsapp_broadcast_recipients.status values that mean the message was sent.
export const WHATSAPP_SENT_STATUSES = Object.freeze(['sent', 'delivered', 'read'])

// A Glofox receipt line that names a class pack: "Class Packs", "BLACK FRIDAY
// CLASS PACKS", "The 20 Class Pack", "20 Class Credits", "5 Class Bundle". The
// invoice carries the membership's NAME and no id, so the name is the only
// signal; "Free Class Trial" and "1) The UN1T 14 Day Reset" do not match.
export const GLOFOX_PACK_NAME = /class\s*(pack|credit|bundle)/i

// The Glofox statuses that are a membership. The twin of MEMBER_STATUSES in
// src/lib/person-accounts.js (not imported: that module reaches Glofox code);
// audience-filter-facts.test.js pins the two together.
export const GLOFOX_MEMBER_STATUSES = Object.freeze(['member', 'credit_member'])
const EMPTY_SET = new Set()
const uniq = (rows, key = 'contact_id') => [...new Set((rows || []).map((r) => r?.[key]).filter(Boolean))]
const subtypesOf = (row) => String(row?.line_item_subtypes || '').toUpperCase().split(',').map((s) => s.trim()).filter(Boolean)

/** 'YYYY-MM-DD..YYYY-MM-DD' → { from, to }, or null when it is not two real dates in order. Pure. */
export function parseDateRange(value) {
  const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(String(value ?? '').trim())
  if (!m) return null
  const [, from, to] = m
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null
  // Date.parse rolls 2026-02-31 into March: a real date reads back unchanged.
  if (new Date(a).toISOString().slice(0, 10) !== from || new Date(b).toISOString().slice(0, 10) !== to) return null
  if ((b - a) / 86_400_000 + 1 > ATTENDED_MAX_DAYS) return null
  return { from, to }
}

/**
 * What a paid Glofox invoice is, for the bought-within filters. Pure.
 * @param {{ amount_cents?: number, line_item_subtypes?: string, raw_payload?: object }} row
 * @param {{ smallPackAmounts?: Set<number> }} [opts]  smallGlofoxPackAmounts(catalogue)
 * @returns {{ membership: boolean, classPack: boolean, anything: boolean }}
 */
export function classifyGlofoxInvoice(row, { smallPackAmounts = EMPTY_SET } = {}) {
  const subtypes = subtypesOf(row)
  const membership = subtypes.includes('SUBSCRIPTION_PAYMENT')
  const renewal = subtypes.includes('SUBSCRIPTION_RENEWAL')
  const paid = Number(row?.amount_cents) > 0
  const lines = row?.raw_payload?.Payload?.line_items
  const names = Array.isArray(lines) ? lines.map((l) => String(l?.name ?? '')) : []
  const loneUpfront = subtypes.length > 0 && subtypes.every((s) => s === 'UPFRONT_PAYMENT')
  // PACKSIZE.1 — an amount that is exactly the price of an under-five pack
  // (and of no five-or-more pack) is a small pack: a purchase, not a class pack.
  const classPack = loneUpfront && paid && names.some((n) => GLOFOX_PACK_NAME.test(n))
    && !smallPackAmounts.has(Number(row?.amount_cents))
  // A purchase the person chose to make: not a renewal, a fee or a top-up.
  const chosen = subtypes.some((s) => s === 'UPFRONT_PAYMENT' || s === 'SUBSCRIPTION_PAYMENT' || s === 'BOOK_CLASS')
  return { membership, classPack, anything: membership || (paid && chosen && !renewal) }
}

/**
 * PACKSIZE.1 — the amounts (cents) that buy a class pack of fewer than
 * MIN_PACK_CLASSES classes in a studio's Glofox catalogue, minus any amount
 * that also buys a pack of that size or more. Pure. A plan's size is the sum
 * of its credits' num_sessions; a plan with no readable size is ignored.
 * @param {Array<{ plans?: Array<{ type?: string, price?: number, credits?: Array<{ num_sessions?: number }> }> }>} catalogue  glofox_memberships rows
 */
export function smallGlofoxPackAmounts(catalogue) {
  const small = new Set()
  const big = new Set()
  for (const membership of catalogue || []) {
    for (const plan of Array.isArray(membership?.plans) ? membership.plans : []) {
      if (String(plan?.type ?? '').toLowerCase() !== 'num_classes') continue
      const cents = Math.round(Number(plan?.price) * 100)
      const size = (Array.isArray(plan?.credits) ? plan.credits : []).reduce((n, c) => n + (Number(c?.num_sessions) || 0), 0)
      if (!Number.isFinite(cents) || cents <= 0 || size <= 0) continue
      ;(size < MIN_PACK_CLASSES ? small : big).add(cents)
    }
  }
  for (const cents of big) small.delete(cents)
  return small
}

/** The studio and every other studio of its organisation, with each one's membership provider. */
async function studiosOfOrganisation(db, locationId) {
  const { data: home, error } = await db.from('locations').select('id, organization_id, membership_source').eq('id', locationId).maybeSingle()
  if (error) throw new Error(`studio read failed: ${error.message}`)
  if (!home) throw new Error('studio not found')
  if (!home.organization_id) return [home]
  const { data, error: orgErr } = await db.from('locations').select('id, organization_id, membership_source').eq('organization_id', home.organization_id).order('id', { ascending: true })
  if (orgErr) throw new Error(`organisation studios read failed: ${orgErr.message}`)
  return data?.length ? data : [home]
}

async function membersAtStudio(db, studio) {
  // un1t.online (and any provider that writes it): the membership fact on the
  // person's row AT this studio.
  const active = await selectAll((from, to) => db
    .from('contact_studios')
    .select('contact_id')
    .eq('location_id', studio.id)
    .eq('membership_status', 'active')
    .order('contact_id', { ascending: true })
    .range(from, to))
  if (studio.membership_source !== 'glofox') return uniq(active)
  // Glofox: the membership lives on the contact. Only people with a row at
  // THIS studio count: a Stillorgan member who is also on Hatch Street's list
  // is not a Hatch Street member.
  const glofox = await selectAll((from, to) => db
    .from('contact_studios')
    .select('contact_id, contacts!inner(glofox_membership_type, glofox_membership_status)')
    .eq('location_id', studio.id)
    .eq('contacts.glofox_membership_type', 'time')
    .in('contacts.glofox_membership_status', GLOFOX_MEMBER_STATUSES)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return [...new Set([...uniq(active), ...uniq(glofox)])]
}

/**
 * Contact ids holding a current membership. `scope` 'here' = at this studio;
 * 'anywhere' = at any studio of its organisation.
 */
export async function currentMemberIds(db, locationId, scope) {
  if (!locationId) throw new Error('a member filter needs a studio')
  if (!MEMBER_SCOPES.includes(scope)) throw new Error('a member filter needs "here" or "anywhere"')
  const studios = await studiosOfOrganisation(db, locationId)
  const wanted = scope === 'here' ? studios.filter((s) => s.id === locationId) : studios
  const ids = new Set()
  for (const studio of wanted) for (const id of await membersAtStudio(db, studio)) ids.add(id)
  return [...ids]
}

// PACKHOLD.2 — at a Glofox studio, the people who paid for a class pack on the
// offers page, hold credits, and whom Glofox calls anything short of a member.
// The status rule in packHoldersAtStudio cannot see them: the pack is added to
// the buyer's plan in Glofox by hand, and Glofox can go on calling them a
// trialist. The purchases come only through the pipeline boards' reader, so
// the boards and the audiences hold one definition of "bought a class pack".
// A person Glofox calls a member is left to the plan rule; a status that was
// never read is no evidence either way, so it adds nobody. A purchases read
// that fails throws, as every other read in this file does: an audience that
// asked for both rules is never built on one of them.
async function offerPagePackHolders(db, studio) {
  const res = await loadPackPurchasesForLocation(db, { locationId: studio.id })
  if (!res.ok) throw new Error(`class pack purchases read failed: ${res.err || res.reason}`)
  // Nobody bought a pack: selectAllByKeys sends no read for an empty list.
  const buyers = [...res.boughtAtByContact.keys()]
  const rows = await selectAllByKeys(buyers, (keys, from, to) => db
    .from('contact_studios')
    .select('contact_id, contacts!inner(glofox_membership_status, trial_credits_remaining)')
    .eq('location_id', studio.id)
    .in('contact_id', keys)
    .gt('contacts.trial_credits_remaining', 0)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return uniq(rows.filter((r) => {
    const status = r?.contacts?.glofox_membership_status
    return Boolean(status) && !GLOFOX_MEMBER_STATUSES.includes(status)
  }))
}

async function packHoldersAtStudio(db, studio, { offerPagePacks = false } = {}) {
  const ids = new Set()
  if (studio.membership_source === 'glofox') {
    const rows = await selectAll((from, to) => db
      .from('contact_studios')
      .select('contact_id, contacts!inner(glofox_membership_type, glofox_membership_status, trial_credits_remaining)')
      .eq('location_id', studio.id)
      .in('contacts.glofox_membership_status', GLOFOX_MEMBER_STATUSES)
      .in('contacts.glofox_membership_type', ['num_classes', 'payg'])
      .gt('contacts.trial_credits_remaining', 0)
      .order('contact_id', { ascending: true })
      .range(from, to))
    for (const id of uniq(rows)) ids.add(id)
    if (offerPagePacks) for (const id of await offerPagePackHolders(db, studio)) ids.add(id)
  }
  // un1t.online: the one existing rule, packHolderIds. Subscriptions are not
  // passed in: current members are removed below with the member definition.
  const clients = await selectAll((from, to) => db
    .from('un1t_clients')
    .select('id, un1t_user_id, contact_id, credit_balance, credit_unlimited')
    .eq('location_id', studio.id)
    .gt('credit_balance', 0)
    .not('contact_id', 'is', null)
    .order('id', { ascending: true })
    .range(from, to))
  if (clients.length) {
    const [packTxs, products, { data: loc, error: locErr }] = await Promise.all([
      selectAll((from, to) => db
        .from('un1t_transactions')
        .select('id, un1t_user_id, product_id, product_type, amount_cents, remote_created_at')
        .eq('location_id', studio.id)
        .eq('product_type', 'pack')
        .order('id', { ascending: true })
        .range(from, to)),
      selectAll((from, to) => db
        .from('un1t_products')
        .select('un1t_id, type, price_cents')
        .eq('location_id', studio.id)
        .order('un1t_id', { ascending: true })
        .range(from, to)),
      db.from('locations').select('id, settings').eq('id', studio.id).maybeSingle(),
    ])
    if (locErr) throw new Error(`paid-trial setting read failed: ${locErr.message}`)
    const paidTrialProductIds = new Set(paidTrialIdsFromSettings(loc?.settings))
    const holders = packHolderIds({ subs: [], clients, packTxs, products, paidTrialProductIds })
    for (const c of clients) if (holders.has(c.un1t_user_id)) ids.add(c.contact_id)
  }
  if (ids.size === 0) return []
  // A current member is never a pack holder, whatever credits they carry.
  for (const id of await membersAtStudio(db, studio)) ids.delete(id)
  return [...ids]
}

/**
 * PACKHOLD.1 — contact ids holding unused class credits from a paid class
 * pack, and no membership. `scope` 'here' = at this studio; 'anywhere' = at
 * any studio of its organisation.
 *
 * PACKHOLD.2 — `offerPagePacks: true` also counts, at a Glofox studio, a
 * person who paid for a class pack on the offers page and still holds credits
 * while Glofox calls them a trialist or a lead. EVERY AUDIENCE PASSES IT (the
 * filter and the audience check), and so does a new caller that builds or
 * counts an audience. It is off by default for the one caller that is not an
 * audience, the morning sales brief (sales-brief/snapshots.js), which reads
 * the status rule here: what a pack bought on the offers page does to a
 * trialist's place on the brief is decided in the brief's own rules, and
 * turning this on there would change who the brief lists.
 *
 * @param {object} db
 * @param {string} locationId
 * @param {'here'|'anywhere'} scope
 * @param {{ offerPagePacks?: boolean }} [opts]
 */
export async function classPackHolderIds(db, locationId, scope, { offerPagePacks = false } = {}) {
  if (!locationId) throw new Error('a class-pack filter needs a studio')
  if (!MEMBER_SCOPES.includes(scope)) throw new Error('a class-pack filter needs "here" or "anywhere"')
  const studios = await studiosOfOrganisation(db, locationId)
  const wanted = scope === 'here' ? studios.filter((s) => s.id === locationId) : studios
  const found = await Promise.all(wanted.map((studio) => packHoldersAtStudio(db, studio, { offerPagePacks })))
  return [...new Set(found.flat())]
}

async function glofoxBuyers(db, studioId, kind, since) {
  const rows = await selectAll((from, to) => {
    let q = db.from('glofox_invoices')
      .select('id, contact_id, amount_cents, line_item_subtypes, raw_payload')
      .eq('location_id', studioId)
      .eq('status', 'PAID')
      .gte('invoice_date', since)
      .not('contact_id', 'is', null)
    // A class pack is always a lone upfront payment over €0: narrow in SQL so
    // the receipt bodies of every renewal are never fetched.
    if (kind === 'class_pack') q = q.eq('line_item_subtypes', 'UPFRONT_PAYMENT').gt('amount_cents', 0)
    return q.order('id', { ascending: true }).range(from, to)
  })
  if (kind !== 'class_pack') return uniq(rows.filter((r) => classifyGlofoxInvoice(r)[kind]))
  if (!rows.length) return []
  // PACKSIZE.1 — the studio's Glofox catalogue says which amounts are a pack
  // under five classes. A failed read throws (selectAll): a pack's size is
  // never guessed from a catalogue that could not be read.
  const catalogue = await selectAll((from, to) => db
    .from('glofox_memberships')
    .select('glofox_membership_id, plans')
    .eq('location_id', studioId)
    .order('glofox_membership_id', { ascending: true })
    .range(from, to))
  const smallPackAmounts = smallGlofoxPackAmounts(catalogue)
  return uniq(rows.filter((r) => classifyGlofoxInvoice(r, { smallPackAmounts }).classPack))
}

async function un1tBuyers(db, studioId, kind, since) {
  const txs = await selectAll((from, to) => db
    .from('un1t_transactions')
    .select('id, contact_id, product_id, product_type, type, amount_cents, refunded')
    .eq('location_id', studioId)
    .gte('remote_created_at', since)
    .not('contact_id', 'is', null)
    .order('id', { ascending: true })
    .range(from, to))
  if (!txs.length) return []
  const live = txs.filter((t) => t.refunded !== true)
  const isMembership = (t) => t.type === 'sub_initial'
  if (kind === 'membership') return uniq(live.filter(isMembership))
  if (kind === 'anything') return uniq(live.filter((t) => isMembership(t) || (t.type === 'one_time' && Number(t.amount_cents) > 0)))
  // class_pack: the one existing rule, isPaidPack (a free or paid trial is
  // never a pack). The studio's paid-trial products come from its setting
  // (pipelines.paid_trial.un1t_product_ids, mig 803). A failed read throws:
  // "could not read" must never become "no paid trials".
  const { data: loc, error: locErr } = await db.from('locations').select('id, settings').eq('id', studioId).maybeSingle()
  if (locErr) throw new Error(`paid-trial setting read failed: ${locErr.message}`)
  const paidTrialProductIds = new Set(paidTrialIdsFromSettings(loc?.settings))
  const products = await selectAll((from, to) => db
    .from('un1t_products')
    .select('un1t_id, type, price_cents, credits_per_period')
    .eq('location_id', studioId)
    .order('un1t_id', { ascending: true })
    .range(from, to))
  const productsById = new Map(products.map((p) => [p.un1t_id, p]))
  // PACKSIZE.1 — five classes or more. A product that cannot be read (deleted
  // upstream) or carries no finite size still counts as a pack here.
  return uniq(live.filter((t) => isClassPackPurchase(t, productsById, paidTrialProductIds)))
}

async function offerBuyers(db, studioId, kind, since) {
  const rows = await selectAll((from, to) => db
    .from('offer_purchases')
    .select('id, contact_id, sale_offers!inner(category)')
    .eq('location_id', studioId)
    .eq('state', 'paid')
    .gte('paid_at', since)
    .not('contact_id', 'is', null)
    .order('id', { ascending: true })
    .range(from, to))
  if (kind === 'anything') return uniq(rows)
  if (kind === OFFER_CLASS_PACK_CATEGORY) return uniq(rows.filter(isClassPackOffer))
  return uniq(rows.filter((r) => r?.sale_offers?.category === kind))
}

/**
 * Contact ids who bought `kind` in the last `days` days at ANY studio of the
 * audience studio's organisation, from Glofox, un1t.online and the offers page.
 */
export async function buyerIds(db, locationId, kind, days, { nowMs = Date.now() } = {}) {
  if (!locationId) throw new Error('a purchase filter needs a studio')
  if (!PURCHASE_KINDS.includes(kind)) throw new Error('unknown purchase kind')
  if (!PURCHASE_DAYS.includes(String(days))) throw new Error('a purchase filter needs one of 7, 14, 21, 30, 60 or 90 days')
  const since = new Date(nowMs - Number(days) * 86_400_000).toISOString()
  // Every source at every studio, whatever its provider today: a studio that
  // has no rows in a source costs one empty read, and none is ever skipped.
  const studios = await studiosOfOrganisation(db, locationId)
  const found = await Promise.all(studios.flatMap((studio) => [
    glofoxBuyers(db, studio.id, kind, since),
    un1tBuyers(db, studio.id, kind, since),
    offerBuyers(db, studio.id, kind, since),
  ]))
  return [...new Set(found.flat())]
}

/**
 * Contact ids marked attended at a class at THIS studio between two studio
 * dates, both included. `range` is 'YYYY-MM-DD..YYYY-MM-DD'.
 */
export async function attendedBetweenIds(db, locationId, range) {
  if (!locationId) throw new Error('an attendance filter needs a studio')
  const parsed = parseDateRange(range)
  if (!parsed) throw new Error('an attendance filter needs two dates, first to last')
  const { getLocationZone, dayRangeMsIn } = await import('@/lib/location-time')
  const zone = await getLocationZone(db, locationId)
  const { startMs, endMs } = dayRangeMsIn(parsed.from, parsed.to, zone)
  const rows = await selectAll((from, to) => db
    .from('class_bookings')
    .select('id, contact_id')
    .eq('location_id', locationId)
    .eq('attended', true)
    .gte('starts_at', new Date(startMs).toISOString())
    .lt('starts_at', new Date(endMs).toISOString())
    .not('contact_id', 'is', null)
    .order('id', { ascending: true })
    .range(from, to))
  return uniq(rows)
}

/**
 * AUDREFUSE.1 — the filter asked for something the person can fix: a list,
 * campaign or broadcast that does not exist at this studio. Distinct from a
 * plain Error, which is a read that failed: the audience filter passes this
 * sentence on to the person and hides the other.
 */
export class AudienceFactRefusal extends Error {
  constructor(message) {
    super(message)
    this.name = 'AudienceFactRefusal'
  }
}

// A campaign or broadcast must belong to the audience's own studio: another
// studio's id is an error, never a silent read of its recipients.
async function assertAtStudio(db, table, id, locationId, what) {
  if (!locationId) throw new Error(`${what} filter needs a studio`)
  const { data, error } = await db.from(table).select('id, location_id').eq('id', id).maybeSingle()
  if (error) throw new Error(`${what} lookup failed: ${error.message}`)
  if (!data || data.location_id !== locationId) throw new AudienceFactRefusal(`that ${what} is not at this studio`)
}

/**
 * AUDLISTS.1 — contact ids on one of this studio's saved lists (mig 882).
 * Read here, not through src/lib/contact-lists.js: that module builds
 * audiences, so importing it from the audience filter would be a cycle.
 */
export async function contactListIds(db, listId, locationId) {
  await assertAtStudio(db, 'contact_lists', listId, locationId, 'list')
  const rows = await selectAll((from, to) => db
    .from('contact_list_members')
    .select('contact_id')
    .eq('list_id', listId)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return uniq(rows)
}

/** Contact ids one of this studio's email campaigns was sent to. */
export async function campaignSentIds(db, campaignId, locationId) {
  await assertAtStudio(db, 'campaigns', campaignId, locationId, 'campaign')
  const rows = await selectAll((from, to) => db
    .from('campaign_recipients')
    .select('contact_id')
    .eq('campaign_id', campaignId)
    .in('status', EMAIL_SENT_STATUSES)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return uniq(rows)
}

/** Contact ids one of this studio's WhatsApp broadcasts was sent to. */
export async function broadcastSentIds(db, broadcastId, locationId) {
  await assertAtStudio(db, 'whatsapp_broadcasts', broadcastId, locationId, 'broadcast')
  const rows = await selectAll((from, to) => db
    .from('whatsapp_broadcast_recipients')
    .select('contact_id')
    .eq('broadcast_id', broadcastId)
    .in('status', WHATSAPP_SENT_STATUSES)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return uniq(rows)
}
