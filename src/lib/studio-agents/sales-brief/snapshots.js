// MCPAGENT.3 — the sales brief's snapshots: for each person booked in today,
// what THIS studio's platform says about them, normalised to one shape (the
// Snapshot in the piece 3 plan) that the pure classifier (./classify.js) reads.
//
// PER-STUDIO TRUTH. The studio's platform is its `locations.membership_source`
// (readMembershipSource, the same read the pipeline boards make): never a
// studio name or id. The two platforms are read by two separate functions and
// the un1t.online one never selects a `contacts.glofox_*` column,
// `trial_credits_remaining` or `recent_bookings`: for a person at both studios
// those are the Glofox studio's (HATCHPIPE.5).
//
// THREE PLATFORMS, NOT TWO. A studio is on Glofox, on un1t.online, or on
// neither (`none`, or a source this file does not know). The last has no
// brief: loadSnapshots throws NoMembershipPlatformError rather than judge its
// people from the `contacts.glofox_*` columns, which are another studio's.
//
// UNKNOWN IS NEVER NONE. Three reads are the floor and throw: the platform, the
// current members (nobody can be safely flagged when a member cannot be told
// from a visitor: the members here, the members of every studio of the
// organisation, and at a un1t.online studio the paused subscriptions) and the
// contact rows. Every other read is wrapped: when it
// fails its name goes in `unknownReads` and the facts it would have supplied
// are null for everyone (or, where the shape has no null, the value that gives
// no reason: `trial: null`, `promos: []`, `is_pack_holder: false`). The
// classifier only ever turns an exact value into a reason, so a failed read
// can remove a reason (named) and can never invent one.
//
// REUSE. Each fact comes from the reader the rest of the CRM already uses:
//   members            currentMemberIds (audience-fact-loaders.js), 'here' and
//                      'anywhere'; a paused un1t.online subscription by
//                      isMemberSub, on the rows the latest pull saw (freshCutoff)
//   attended anywhere  class_bookings with `attended` true, the audience
//                      filter's own test (attendedBetweenIds)
//   pack holders       classPackHolderIds (same file)
//   class packs bought on the offers page (SALESBRIEF.6, a Glofox studio only)
//                      loadPackPurchasesForLocation (pipeline-pack-purchases.js),
//                      the pipeline boards' own reader: the one dated record of
//                      a pack such a studio has
//   trial window, classes attended
//                      loadGlofoxCardSignals / loadUn1tCardSignals
//                      (pipeline-card-signals.js; the Glofox one with its
//                      paid-trial window on, which is paidTrialClaim)
//   un1t.online credits
//                      splitUn1tCredits, and aggregatorOf for a booking
//                      (membership/reads/un1t-online-shape.js)
//   promo claimers     ./promo-claims.js
//
// WHAT A TRIAL IS (TRIALPRODUCTS.3). Nothing here names a trial. For each
// person the first of these that applies is the trial they are on:
//   1. a live purchase of a product on the studio's Trial products list
//      (locations.settings.trial_products, loadTrialProducts): at a Glofox
//      studio a row of glofox_plan_purchases, at a un1t.online studio a
//      transaction. The trial carries the product's own name;
//   2. a paid trial sold through a trial landing page (the card signals'
//      paid-trial window), named by the purchase's own product name;
//   3. the platform's own free trial (a zero-price one-time un1t.online
//      product, or the Glofox trial status while current).
// A person on a listed trial is NOT a member and NOT a pack holder for the
// brief while the trial is live, whatever the platform calls the product (a
// listed plan can be a time-based membership or a credit pack): the one place
// the membership exclusion is overridden, marked `trial_overrode_member`. A
// membership at a sister studio still excludes them.
//
// The un1t.online credit split needs the person's own mirror rows, and the one
// reader that assembles them (pipelineInputs, membership/reads/un1t-online.js)
// reads the whole studio, every table. So `readUn1tCredits` below reads the
// same columns for the booked people only, and hands them to the same shapers.

import { logWarn } from '@/lib/log'
import { addDaysISO, dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { currentMemberIds, classPackHolderIds, GLOFOX_MEMBER_STATUSES } from '@/lib/audience-fact-loaders'
import { loadGlofoxCardSignals, loadUn1tCardSignals } from '@/lib/pipeline-card-signals'
import { readMembershipSource, UN1T_MEMBERSHIP_SOURCES } from '@/lib/pipeline-offer-claims'
import { splitUn1tCredits, aggregatorOf, isMemberSub } from '@/lib/membership/reads/un1t-online-shape'
import { isPaidTrialTx, isPaidPack } from '@/lib/pack-purchase-rules'
import { loadPackPurchasesForLocation, withPackPurchases } from '@/lib/pipeline-pack-purchases'
import { loadTrialProducts, glofoxPlanDays } from '@/lib/trial-products'
import { cleanPlanCode } from '@/lib/trial-products-shape'
import { readPlanPurchases } from '@/lib/glofox-plan-purchases'
import { stripPlanPrefix } from '@/lib/glofox-catalog'
import { paidTrialClaim } from '../../../../shared/pipelines/paid-trial.js'
import { packsBoughtMs } from '../../../../shared/pipelines/pack-purchases.js'
import { freshCutoff } from '@/lib/un1t-online-freshness'
import { listLedgerTrials } from '@/lib/membership/reads/un1t-online'
import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'
import { UN1T_EVENT_PREFIX } from '@/lib/manual-timetable'
import { FREE_TRIAL_RECENT_DAYS, PAID_TRIAL_LEFTOVER_DAYS, LISTED_TRIAL_UNKNOWN_END_DAYS } from './constants.js'
import { readLaterBookings } from './roster.js'
import { readPromoClaims, promoClaimersWithoutPurchase } from './promo-claims.js'

const SCOPE = 'sales-brief'
// Contact ids per .in(): the card signals' own chunk (SIGNAL_CONTACT_CHUNK), so a
// usual day's roster is one request a table.
const KEY_CHUNK = 200
/** A newest-first read per person is cut here: the brief wants one row each. */
const TIMELINE_CAP = 5000

// A Glofox person Glofox itself says took a free trial. The status is
// LIFETIME: a person who trialled a year ago still holds it, so it is a trial
// they are on today only when something else says it is current
// (glofoxFreeTrialNow). `no_sale_trial` is left out on purpose: Glofox's "No
// Sale (Trial)" is a trial that FINISHED without a sale (glofox-sync.js), so
// calling that person "on a free trial" would be a wrong statement, not an
// unknown one.
const GLOFOX_FREE_TRIAL_STATUSES = Object.freeze(['trial'])
// Either of these says a trial was taken at some point.
const GLOFOX_TRIALLED_STATUSES = Object.freeze(['trial', 'no_sale_trial'])
const DAY_MS = 24 * 3600 * 1000
const GLOFOX_AGGREGATOR_STATUS = 'classpass_payg'
const GLOFOX_LAPSED_STATUS = 'ex_member'
// Glofox plan types that are credits, not a membership (packHoldersAtStudio).
const GLOFOX_CREDIT_TYPES = Object.freeze(['num_classes', 'payg'])
// un1t.online's own spelling of a paused subscription. isMemberSub reads the
// pause from `paused_at`; a row that says so only in its status is a member too.
const UN1T_PAUSED_SUB_STATUS = 'paused'
// un1t.online transaction types: a renewal is not a purchase, and both of
// these (or a `subscription` product type) are a recurring membership.
const UN1T_RENEWAL_TX_TYPE = 'sub_renewal'
const UN1T_RECURRING_TX_TYPES = Object.freeze(['sub_initial', 'sub_renewal'])
const UN1T_SUBSCRIPTION_PRODUCT_TYPE = 'subscription'
// The one Glofox source; the un1t.online ones are UN1T_MEMBERSHIP_SOURCES.
const GLOFOX_MEMBERSHIP_SOURCE = 'glofox'

/** The studio has no membership platform connected (or one this file does not know): it has no sales brief. */
export class NoMembershipPlatformError extends Error {
  constructor(source) {
    super('sales brief: the studio has no membership platform connected')
    this.name = 'NoMembershipPlatformError'
    this.source = source ?? null
  }
}

// Read names, exactly as `unknown_reads` reports them.
export const READS = Object.freeze({
  PACK_HOLDERS: 'class_pack_holders',
  LATER_BOOKINGS: 'later_bookings',
  PROMO_CLAIMS: 'promo_claims',
  PROMO_PURCHASES: 'promo_purchases',
  BOARD: 'pipeline_board',
  LAST_NOTE: 'last_note',
  GLOFOX_SIGNALS: 'glofox_card_signals',
  GLOFOX_CANCELS: 'membership_transitions',
  GLOFOX_TRIAL_CLAIMS: 'glofox_trial_claims',
  UN1T_SIGNALS: 'un1t_card_signals',
  UN1T_CREDITS: 'un1t_credits',
  UN1T_MEMBERSHIP: 'studio_membership',
  ATTENDED_ANYWHERE: 'attended_anywhere',
  // SALESBRIEF.2 — the reads behind "Chase today" and the last brief's outcomes (./targets.js).
  RECENT_BOOKINGS: 'recent_bookings',
  RECENT_TRIAL_PURCHASES: 'recent_trial_purchases',
  PREVIOUS_ATTENDANCE: 'previous_attendance',
  // TRIALPRODUCTS.3 — the studio's Trial products list, the purchases of the
  // listed products on each platform, and the landing-page trials' names.
  TRIAL_PRODUCTS: 'trial_products',
  GLOFOX_PLAN_PURCHASES: 'glofox_plan_purchases',
  UN1T_LISTED_PURCHASES: 'un1t_listed_purchases',
  TRIAL_NAMES: 'trial_names',
  // SALESBRIEF.6 — the class packs bought on the offers page, at a Glofox studio.
  PACK_PURCHASES: 'class_pack_purchases',
})

const msOf = (v) => {
  if (v == null) return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? ms : null
}
/** The newest `remote_created_at` among un1t.online transactions, in ms; null for none. */
const newestMs = (transactions) => transactions.reduce((best, t) => {
  const ms = msOf(t?.remote_created_at)
  return ms != null && (best == null || ms > best) ? ms : best
}, null)
const maxMs = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b))
const numberOrNull = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null)
const textOrNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const lower = (v) => String(v ?? '').trim().toLowerCase()
/** An instant as the studio's local date, or null. */
const dayOf = (ms, zone) => (ms == null ? null : dayStrIn(new Date(ms), zone))
const groupBy = (rows, keyOf) => {
  const out = new Map()
  for (const row of rows || []) {
    const key = keyOf(row)
    if (key == null) continue
    if (!out.has(key)) out.set(key, [])
    out.get(key).push(row)
  }
  return out
}
const byContactIds = (ids, build, opts = {}) => selectAllByKeys(ids, build, { chunkSize: KEY_CHUNK, ...opts })

/**
 * Run one optional read. A throw names the read in `unknown` and answers
 * `{ ok: false }`; the caller leaves that read's facts unknown for everyone.
 */
async function attempt(name, unknown, studioId, read) {
  try {
    return { ok: true, value: await read() }
  } catch (err) {
    unknown.add(name)
    logWarn(SCOPE, 'a snapshot read failed; its facts are unknown on this brief', {
      read: name, locationId: studioId, err: String(err?.message || err).slice(0, 200),
    })
    return { ok: false, value: null }
  }
}

/** The card-signal loaders answer `{ error }`: here that is a throw, like every other read. */
async function signalsOrThrow(promise) {
  const res = await promise
  if (res?.error || !(res?.signals instanceof Map)) throw new Error(String(res?.error?.message || res?.error || 'no signals'))
  return res.signals
}

/**
 * The studio's platform, by its membership source: 'glofox' or 'un1t_online'.
 * Throws when it cannot be read, and NoMembershipPlatformError for a studio
 * on neither (`none`, no value, or a source not known here): the Glofox
 * columns on a contact are never this studio's unless its source says Glofox.
 */
async function platformOf(db, studioId) {
  const res = await readMembershipSource(db, studioId)
  if (!res.ok) throw new Error("sales brief: the studio's membership source could not be read")
  if (UN1T_MEMBERSHIP_SOURCES.includes(res.source)) return 'un1t_online'
  if (res.source === GLOFOX_MEMBERSHIP_SOURCE) return 'glofox'
  throw new NoMembershipPlatformError(res.source)
}

/** This studio and every other studio of its organisation (this one alone when it has none). */
async function studioIdsOfOrganisation(db, studioId) {
  const { data: home, error } = await db.from('locations').select('id, organization_id').eq('id', studioId).maybeSingle()
  if (error) throw new Error(`studio read failed: ${error.message}`)
  if (!home) throw new Error('studio not found')
  if (!home.organization_id) return [studioId]
  const studios = await selectAll((from, to) => db.from('locations')
    .select('id')
    .eq('organization_id', home.organization_id)
    .order('id', { ascending: true })
    .range(from, to))
  return [...new Set([studioId, ...studios.map((s) => s.id)])]
}

/**
 * The current members of the OTHER studios of the organisation, by the one
 * member definition (currentMemberIds, a studio at a time). Asked only for a
 * person whose membership at this studio is a listed trial: `anywhere` holds
 * them through this studio, so it cannot say whether a sister studio does too.
 * Part of the membership floor: a failed read throws.
 *
 * @returns {Promise<Set<string>>} contact ids
 */
async function readSisterMembers(db, studioId) {
  const out = new Set()
  for (const other of await studioIdsOfOrganisation(db, studioId)) {
    if (other === studioId) continue
    for (const contactId of await currentMemberIds(db, other, 'here')) out.add(contactId)
  }
  return out
}

/**
 * Among `ids` (the people this studio's own rule says have never attended
 * here), who has an attended class at this studio and who at another studio
 * of the same organisation. `attended` true is the audience filter's test
 * (attendedBetweenIds). The read is cut at TIMELINE_CAP rows a chunk; reaching
 * it throws, because a cut list could call a returning person a first-timer.
 *
 * @returns {Promise<{ here: Set<string>, elsewhere: Set<string> }>}
 */
async function readAttendedAnywhere(db, studioId, ids) {
  const locationIds = await studioIdsOfOrganisation(db, studioId)
  const here = new Set()
  const elsewhere = new Set()
  for (let i = 0; i < ids.length; i += KEY_CHUNK) {
    const keys = ids.slice(i, i + KEY_CHUNK)
    const rows = await selectAll((from, to) => db.from('class_bookings')
      .select('id, contact_id, location_id')
      .in('location_id', locationIds)
      .eq('attended', true)
      .in('contact_id', keys)
      .order('id', { ascending: true })
      .range(from, to), { hardCap: TIMELINE_CAP })
    if (rows.length >= TIMELINE_CAP) throw new Error('attended classes: more rows than the read allows')
    for (const row of rows) (row.location_id === studioId ? here : elsewhere).add(row.contact_id)
  }
  return { here, elsewhere }
}

/** The open deal's board and column per person: the one whose column was entered most recently. */
async function readBoards(db, studioId, ids) {
  const rows = await byContactIds(ids, (keys, from, to) => db.from('deals')
    .select('id, contact_id, stage_entered_at, pipelines(name), pipeline_stages(name)')
    .eq('location_id', studioId)
    .eq('status', 'open')
    .in('contact_id', keys)
    .order('stage_entered_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, to))
  const out = new Map()
  for (const d of rows) {
    const pipeline = d.pipelines?.name
    const stage = d.pipeline_stages?.name
    if (!d.contact_id || out.has(d.contact_id) || !pipeline || !stage) continue
    out.set(d.contact_id, { pipeline, stage })
  }
  return out
}

/**
 * The newest thing a person wrote on each contact's timeline at this studio:
 * a note, or a task made in the CRM (`kind` 'task', `source` 'crm'). The
 * automatic timeline rows (`kind` 'event') and the Glofox interaction imports
 * (`source` 'glofox') are not notes.
 */
async function readLastNotes(db, studioId, ids) {
  const newestFirst = (q, from, to) => q
    .order('created_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, to)
  const [notes, tasks] = await Promise.all([
    byContactIds(ids, (keys, from, to) => newestFirst(db.from('notes')
      .select('id, contact_id, content, created_at')
      .eq('location_id', studioId)
      .in('contact_id', keys), from, to), { hardCap: TIMELINE_CAP }),
    byContactIds(ids, (keys, from, to) => newestFirst(db.from('activities')
      .select('id, contact_id, subject, created_at')
      .eq('location_id', studioId)
      .eq('kind', 'task')
      .eq('source', 'crm')
      .in('contact_id', keys), from, to), { hardCap: TIMELINE_CAP }),
  ])
  const out = new Map()
  const offer = (contactId, at, text) => {
    const body = typeof text === 'string' ? text.trim() : ''
    if (!contactId || !body || msOf(at) == null) return
    const prev = out.get(contactId)
    if (!prev || msOf(at) > msOf(prev.at)) out.set(contactId, { at, text: body })
  }
  for (const n of notes) offer(n.contact_id, n.created_at, n.content)
  for (const t of tasks) offer(t.contact_id, t.created_at, t.subject)
  return out
}

/** A note's instant as the studio's local date, so the brief prints the day staff wrote it. */
const localNote = (note, zone) => (note ? { at: dayStrIn(new Date(msOf(note.at)), zone), text: note.text } : null)

// ── the Trial products list ─────────────────────────────────────────────────

/**
 * Where a purchase of a listed product stands today. `endMs` null is an end
 * that cannot be read: the purchase is then a trial the person is on only
 * while its start is within LISTED_TRIAL_UNKNOWN_END_DAYS days.
 *
 *   live    the last day is today or later (or unknown, and it started lately)
 *   ended   the last day passed within PAID_TRIAL_LEFTOVER_DAYS days
 *   none    it says nothing today
 *
 * @returns {{ state: 'live' | 'ended' | 'none', startedOn: string | null, endsOn: string | null }}
 */
function listedWindow({ startMs, endMs }, today, zone) {
  const startedOn = dayOf(startMs, zone)
  const endsOn = dayOf(endMs, zone)
  if (endsOn != null) {
    if (endsOn >= today) return { state: 'live', startedOn, endsOn }
    return { state: endsOn >= addDaysISO(today, -PAID_TRIAL_LEFTOVER_DAYS) ? 'ended' : 'none', startedOn, endsOn }
  }
  const lately = startedOn != null && startedOn >= addDaysISO(today, -LISTED_TRIAL_UNKNOWN_END_DAYS)
  return { state: lately ? 'live' : 'none', startedOn, endsOn: null }
}

/** A catalogue membership's plans, one per plan code (the Trial products card's own reading). */
function plansOfMembership(membership) {
  const out = []
  const seen = new Set()
  for (const plan of Array.isArray(membership?.plans) ? membership.plans : []) {
    const code = cleanPlanCode(plan?.code)
    if (!code || seen.has(code)) continue
    seen.add(code)
    out.push({ code, name: textOrNull(plan.name), plan })
  }
  return out
}

/**
 * The catalogue plan a purchase row is of, only where that is certain: by the
 * row's plan code; else by its plan name when exactly one plan of the
 * membership carries it; else, for a row with neither, the membership's only
 * plan. Null otherwise: a plan is never guessed.
 */
function planOfPurchase(row, membership) {
  const plans = plansOfMembership(membership)
  const code = cleanPlanCode(row.plan_code)
  if (code) return plans.find((p) => p.code === code) ?? null
  const name = lower(row.plan_name)
  if (name) {
    const named = plans.filter((p) => lower(p.name) === name)
    return named.length === 1 ? named[0] : null
  }
  return plans.length === 1 ? plans[0] : null
}

/**
 * The list entry a Glofox purchase row falls under, or null. The row's
 * membership must be the entry's; an entry that names a plan takes only a row
 * of that plan (planOfPurchase), and wins over the membership's "every plan"
 * entry.
 */
function listedEntryFor(row, listed) {
  const membership = listed.memberships.get(row.glofox_membership_id)
  if (!membership) return null
  const candidates = listed.entries.filter((e) => e.product_id === row.glofox_membership_id)
  if (candidates.length === 0) return null
  const plan = planOfPurchase(row, membership)
  const code = cleanPlanCode(row.plan_code) ?? plan?.code ?? null
  const entry = (code != null ? candidates.find((e) => e.plan_code === code) : null)
    ?? candidates.find((e) => e.plan_code == null) ?? null
  return entry ? { entry, membership, plan } : null
}

/** `<membership>: <plan>` when the plan is known and the membership has several; else the membership's clean name. */
function glofoxListedName(membership, plan) {
  const clean = textOrNull(membership.name_clean) ?? stripPlanPrefix(membership.name) ?? textOrNull(membership.name)
  const planName = plan?.name ?? null
  if (planName && plansOfMembership(membership).length > 1) return clean ? `${clean}: ${planName}` : planName
  return clean ?? null
}

/**
 * The studio's Glofox list entries with their catalogue rows, and the booked
 * people's purchase rows (every membership: a later purchase of something not
 * on the list ends the trial). An entry whose membership is no longer in the
 * catalogue is left out; with none left, no purchase is read.
 */
async function readGlofoxListed(db, studioId, ids, entries) {
  const membershipIds = [...new Set(entries.map((e) => e.product_id))]
  const catalogue = await selectAllByKeys(membershipIds, (keys, from, to) => db.from('glofox_memberships')
    .select('glofox_membership_id, name, name_clean, plans')
    .eq('location_id', studioId)
    .in('glofox_membership_id', keys)
    .order('glofox_membership_id', { ascending: true })
    .range(from, to), { chunkSize: KEY_CHUNK })
  const memberships = new Map(catalogue.map((m) => [m.glofox_membership_id, m]))
  const known = entries.filter((e) => memberships.has(e.product_id))
  if (known.length === 0) return { entries: [], memberships, purchasesBy: new Map() }
  const rows = await readPlanPurchases(db, { locationId: studioId, contactIds: ids })
  return { entries: known, memberships, purchasesBy: groupBy(rows, (r) => r.contact_id) }
}

/**
 * One person's listed trial at a Glofox studio, from their purchase rows, or
 * null. The NEWEST purchase that was not cancelled decides: when it is not of
 * a listed product, whatever they bought since is what they hold now, and no
 * listed trial is said of them.
 *
 * Start: the instance's creation (`started_at`, the webhook's), else the day
 * the CRM first saw it (`first_seen_at`: a floor, the purchase is at least
 * that old). End, the first that can be read:
 *   - the entry's `days` after a known `started_at`;
 *   - the row's `expires_at` (the end the purchase had when it was FIRST
 *     seen: the writer never takes a renewed one);
 *   - the catalogue plan's own length after a known `started_at`;
 *   - unknown. An end is never computed from the floor.
 *
 * A listed plan is never a trial for ever. Its length is the entry's `days`,
 * else the catalogue plan's, else LISTED_TRIAL_UNKNOWN_END_DAYS, and two rules
 * hold whatever `expires_at` says:
 *   - Past start-or-first-seen + that length it is not live. So a plan with
 *     no known length stops being a trial after 60 days even when its expiry
 *     lies later (a time plan that renews), and a known length bounds a start
 *     that is only a floor.
 *   - A row with no `started_at` (seen only by a sync) is a trial only when
 *     it has an `expires_at` and the time from `first_seen_at` to it is no
 *     longer than that length. A purchase first seen with more time left than
 *     a whole trial is not a trial in progress: at rollout it is a
 *     long-standing holder of a plan that renews, and it says nothing (not
 *     live, and no ended fact later). One with no `expires_at` is not known
 *     to be a trial in progress either.
 *
 * @returns {null | { state: 'live' | 'ended' | 'none', name: string | null, startedOn: string | null, endsOn: string | null }}
 */
function glofoxListedTrial(rows, listed, today, zone) {
  let newest = null
  for (const row of rows || []) {
    if (!row || row.cancelled_at != null) continue
    const startMs = msOf(row.started_at) ?? msOf(row.first_seen_at)
    if (startMs == null) continue
    // Rows arrive oldest first seen first: on a tie the later one is the newer.
    if (!newest || startMs >= newest.startMs) newest = { row, startMs }
  }
  if (!newest) return null
  const match = listedEntryFor(newest.row, listed)
  if (!match) return null

  const startedMs = msOf(newest.row.started_at)
  const expiresMs = msOf(newest.row.expires_at)
  const planDays = glofoxPlanDays(match.plan?.plan)
  let endMs = null
  if (match.entry.days != null && startedMs != null) endMs = startedMs + match.entry.days * DAY_MS
  else if (expiresMs != null) endMs = expiresMs
  else if (planDays != null && startedMs != null) endMs = startedMs + planDays * DAY_MS

  const window = listedWindow({ startMs: newest.startMs, endMs }, today, zone)
  const name = glofoxListedName(match.membership, match.plan)
  // The longest this purchase can be a trial for, from its start or its floor.
  const length = match.entry.days ?? planDays ?? LISTED_TRIAL_UNKNOWN_END_DAYS
  const overBy = dayOf(newest.startMs + length * DAY_MS, zone)

  if (startedMs == null) {
    // Seen only by a sync: a trial only inside one trial length of its first sighting.
    const withinOneTrial = expiresMs != null && dayOf(expiresMs, zone) <= overBy
    if (!withinOneTrial) return { ...window, state: 'none', name }
  }
  const state = window.state === 'live' && overBy < today ? 'none' : window.state
  return { ...window, state, name }
}

/**
 * The studio's un1t.online list entries with their products, and the booked
 * people's transactions at the studio. An entry whose product is no longer in
 * the catalogue is left out; with none left, no transaction is read.
 */
async function readUn1tListed(db, studioId, ids, entries) {
  const productIds = [...new Set(entries.map((e) => e.product_id))]
  const products = await selectAllByKeys(productIds, (keys, from, to) => db.from('un1t_products')
    .select('un1t_id, title, expire_credits_in_days:raw->>expire_credits_in_days')
    .eq('location_id', studioId)
    .in('un1t_id', keys)
    .order('un1t_id', { ascending: true })
    .range(from, to), { chunkSize: KEY_CHUNK })
  const productsById = new Map(products.map((p) => [p.un1t_id, p]))
  const entriesById = new Map(entries.filter((e) => productsById.has(e.product_id)).map((e) => [e.product_id, e]))
  if (entriesById.size === 0) return { entriesById, productsById, transactionsBy: new Map() }
  const transactions = await byContactIds(ids, (keys, from, to) => db.from('un1t_transactions')
    .select('id, contact_id, product_id, product_type, type, amount_cents, refunded, remote_created_at')
    .eq('location_id', studioId)
    .in('contact_id', keys)
    .order('id', { ascending: true })
    .range(from, to))
  return { entriesById, productsById, transactionsBy: groupBy(transactions, (t) => t.contact_id) }
}

const isRecurringUn1tTx = (t) => UN1T_RECURRING_TX_TYPES.includes(lower(t?.type))
  || lower(t?.product_type) === UN1T_SUBSCRIPTION_PRODUCT_TYPE

/**
 * One person's listed trial at a un1t.online studio, or null: their newest
 * purchase of a listed product that was not refunded (a renewal is not a
 * purchase). Paid by the amount paid, as everywhere else. It starts at the
 * transaction and ends the entry's `days` later, else the product's own
 * `expire_credits_in_days` later, else on a day nobody can read.
 *
 * A NEWER PURCHASE ENDS IT, as at a Glofox studio: any later paid purchase,
 * not refunded, of a product that is NOT on the list (a class pack or a
 * membership; a `sub_renewal` is no purchase) is what the person holds now.
 * The answer is then null: no live trial from the list and no ended fact, so
 * the pack, the membership and the lapse are left as the platform readers
 * say (a pack bought after the trial is a pack, with its low-credits reason).
 *
 * `isTheMembership`: the purchase is itself a recurring one, and no membership
 * of a product NOT on the list was bought after it. Only then can a membership
 * the studio shows be this trial; any other membership is a real one.
 */
function un1tListedTrial(transactions, listed, today, zone) {
  const sales = (transactions || []).filter((t) => t && t.refunded !== true
    && lower(t.type) !== UN1T_RENEWAL_TX_TYPE && msOf(t.remote_created_at) != null)
  let newest = null
  for (const t of sales) {
    if (!listed.entriesById.has(t.product_id)) continue
    if (!newest || msOf(t.remote_created_at) > msOf(newest.remote_created_at)) newest = t
  }
  if (!newest) return null
  const startMs = msOf(newest.remote_created_at)
  const isUnlistedSince = (t) => t.product_id != null && !listed.entriesById.has(t.product_id)
    && msOf(t.remote_created_at) > startMs
  if (sales.some((t) => isUnlistedSince(t) && Number(t.amount_cents) > 0)) return null

  const entry = listed.entriesById.get(newest.product_id)
  const product = listed.productsById.get(newest.product_id)
  const own = product?.expire_credits_in_days == null || product.expire_credits_in_days === '' ? NaN : Number(product.expire_credits_in_days)
  const days = entry.days ?? (Number.isFinite(own) && own > 0 ? own : null)
  const window = listedWindow({ startMs, endMs: days != null ? startMs + days * DAY_MS : null }, today, zone)
  // A recurring product taken since at no charge is still a membership of its own.
  const boughtSince = sales.some((t) => isRecurringUn1tTx(t) && isUnlistedSince(t))
  return {
    ...window,
    kind: Number(newest.amount_cents) > 0 ? 'paid' : 'free',
    name: textOrNull(product?.title),
    productId: newest.product_id,
    isTheMembership: isRecurringUn1tTx(newest) && !boughtSince,
  }
}

/**
 * The name a trial landing page sold each person's paid trial under, and the
 * day it started: `trial_purchases.product_name` of the purchase behind the
 * paid-trial window. The window is paidTrialClaim's (the newest claim by its
 * start), so the purchase is found by asking the same rule about each row.
 * At a un1t.online studio the window comes from the person's transactions, not
 * from these rows, so there the name is the newest counting purchase's: the
 * same sale in the usual case, never checked row against row.
 *
 * @returns {Promise<Map<string, { name: string | null, startMs: number }>>}
 */
async function readTrialPurchaseNames(db, studioId, ids) {
  const rows = await byContactIds(ids, (keys, from, to) => db.from('trial_purchases')
    .select('id, contact_id, status, payment_status, paid_at, granted_at, duration_days, product_name')
    .eq('location_id', studioId)
    .in('contact_id', keys)
    .order('id', { ascending: true })
    .range(from, to))
  const out = new Map()
  for (const [contactId, purchases] of groupBy(rows, (r) => r.contact_id)) {
    const claim = paidTrialClaim(purchases)
    if (!claim) continue
    const behind = purchases.find((p) => paidTrialClaim([p])?.start === claim.start)
    out.set(contactId, { name: textOrNull(behind?.product_name), startMs: claim.start })
  }
  return out
}

/**
 * SALESBRIEF.2 — who paid for a trial on a trial landing page at this studio
 * since `sinceMs` (paidTrialClaim's own rule says which rows count). For
 * "Chase today": a buyer who has not booked a class is in no roster.
 *
 * @returns {Promise<string[]>} contact ids
 */
export async function readRecentTrialBuyerIds(db, studioId, sinceMs) {
  const rows = await selectAll((from, to) => db.from('trial_purchases')
    .select('id, contact_id, status, payment_status, paid_at, granted_at, duration_days, product_name')
    .eq('location_id', studioId)
    .gte('paid_at', new Date(sinceMs).toISOString())
    .not('contact_id', 'is', null)
    .order('id', { ascending: true })
    .range(from, to))
  const out = []
  for (const [contactId, purchases] of groupBy(rows, (r) => r.contact_id)) {
    if (paidTrialClaim(purchases)) out.push(contactId)
  }
  return out
}

// ── Glofox ──────────────────────────────────────────────────────────────────

/** The booked people's contact rows at a Glofox studio: the Glofox columns are this studio's own. */
const readGlofoxContacts = (db, ids) => byContactIds(ids, (keys, from, to) => db.from('contacts')
  .select('id, name, created_at, glofox_member_id, glofox_membership_status, glofox_membership_type, trial_credits_remaining, gympass_member_id, last_attended_at, glofox_history_synced_at')
  .in('id', keys)
  .order('id', { ascending: true })
  .range(from, to))

async function readGlofoxCancels(db, studioId, ids) {
  const rows = await byContactIds(ids, (keys, from, to) => db.from('membership_transitions')
    .select('id, contact_id')
    .eq('location_id', studioId)
    .eq('kind', 'recurring_cancel')
    .in('contact_id', keys)
    .order('id', { ascending: true })
    .range(from, to))
  return new Set(rows.map((r) => r.contact_id))
}

/**
 * The Glofox member ids, among `memberIds`, with a trial claim at this studio
 * since `sinceMs` (glofox_trial_claims, mig 697: one row per studio and Glofox
 * member, no contact id), each with when it was claimed (SALESBRIEF.6: in ms,
 * the newest; null when that cannot be read). A released claim is one where
 * nothing was bought, so it says nothing about a trial.
 *
 * @returns {Promise<Map<string, number | null>>}
 */
async function readRecentTrialClaims(db, studioId, memberIds, sinceMs) {
  const rows = await selectAllByKeys(memberIds, (keys, from, to) => db.from('glofox_trial_claims')
    .select('id, glofox_member_id, claimed_at')
    .eq('location_id', studioId)
    .is('released_at', null)
    .gte('claimed_at', new Date(sinceMs).toISOString())
    .in('glofox_member_id', keys)
    .order('id', { ascending: true })
    .range(from, to), { chunkSize: KEY_CHUNK })
  const out = new Map()
  for (const row of rows) out.set(row.glofox_member_id, maxMs(out.get(row.glofox_member_id) ?? null, msOf(row.claimed_at)))
  return out
}

/**
 * SALESBRIEF.6 — the class packs bought on the offers page at this studio, by
 * contact: the times they were paid for, oldest first. The pipeline boards'
 * own reader (PACKCONVERT.1), so a board and the brief hold one definition of
 * "bought a class pack". It answers `{ ok: false }` on a failed read: here
 * that is a throw, like every other read.
 *
 * @returns {Promise<Map<string, string[]>>}
 */
async function readPackPurchases(db, studioId) {
  const res = await loadPackPurchasesForLocation(db, { locationId: studioId })
  if (!res.ok) throw new Error(`class pack purchases: ${res.err || res.reason}`)
  return res.boughtAtByContact
}

/** The Glofox member id on a contact row, or null. */
const glofoxMemberIdOf = (contact) => String(contact?.glofox_member_id ?? '').trim() || null

/**
 * Whether a person holding Glofox's lifetime `trial` status is on that free
 * trial NOW. Any one of four things says so: trial credits still held, a
 * granted promo claim that has not expired (`claimEndsOn`), a trial claim at
 * this studio in the last FREE_TRIAL_RECENT_DAYS days, or a contact row made
 * in that time. True, false, or null when none says so and a read that could
 * have (the promo claims, the trial claims) failed.
 */
function glofoxFreeTrialNow({ contact, credits, claimEndsOn, claimsOk, trialClaims, nowMs }) {
  const sinceMs = nowMs - FREE_TRIAL_RECENT_DAYS * DAY_MS
  if (credits != null && credits > 0) return true
  if (claimEndsOn != null) return true
  const memberId = glofoxMemberIdOf(contact)
  if (trialClaims.ok && memberId != null && trialClaims.value.has(memberId)) return true
  const createdMs = msOf(contact.created_at)
  if (createdMs != null && createdMs >= sinceMs) return true
  // A person with no Glofox member id has no claim to find: that read is not missed.
  return claimsOk && (trialClaims.ok || memberId == null) ? false : null
}

/**
 * The granted promo claims whose own expiry has not passed, each with that
 * last day and (SALESBRIEF.6) when it was claimed. Glofox stores no end date
 * for a free trial; an expired claim says nothing about a trial the person is
 * on now, so it is not one of these.
 *
 * @returns {Array<{ endsOn: string, claimedMs: number | null }>}
 */
function liveClaimsOf(claims, today, zone) {
  const out = []
  for (const claim of claims || []) {
    if (claim.status !== 'granted') continue
    const ms = msOf(claim.expires_at)
    if (ms == null) continue
    const day = dayStrIn(new Date(ms), zone)
    if (day >= today) out.push({ endsOn: day, claimedMs: msOf(claim.created_at) })
  }
  return out
}

/** The latest of those last days, as the free trial's own; null when no claim is live. */
const liveClaimEndsOn = (live) => live.reduce((best, claim) => (best == null || claim.endsOn > best ? claim.endsOn : best), null)

/**
 * SALESBRIEF.6 — when the free trial glofoxFreeTrialNow calls current began,
 * as far as anything dates it: the newest of the dated signs that function
 * accepts (a granted promo claim still running, a trial claim in the window,
 * a contact row made in it).
 *
 * A sign dates the trial only while it is what makes the trial current. A
 * promo's credits end with the promo, so a balance that outlives every such
 * sign is not that claim's: dating by any claim on file would put a pack
 * holder who later took a free promo back on the brief for good.
 *
 * -Infinity when the credit balance is the only sign: Glofox dates no free
 * trial, so nothing says it began after any purchase. Null (unknown) when a
 * read that could have dated it failed, or a sign that is there has no date.
 */
function glofoxFreeTrialBeganMs({ contact, live, claimsOk, trialClaims, nowMs }) {
  const memberId = glofoxMemberIdOf(contact)
  // A person with no Glofox member id has no claim to find: that read is not missed.
  if (!claimsOk || (!trialClaims.ok && memberId != null)) return null
  const dated = live.map((claim) => claim.claimedMs)
  if (memberId != null && trialClaims.value.has(memberId)) dated.push(trialClaims.value.get(memberId))
  const createdMs = msOf(contact.created_at)
  if (createdMs != null && createdMs >= nowMs - FREE_TRIAL_RECENT_DAYS * DAY_MS) dated.push(createdMs)
  return dated.some((ms) => ms == null) ? null : Math.max(-Infinity, ...dated)
}

/**
 * SALESBRIEF.6 — the day of the newest class pack bought at or after a trial's
 * start, or null. `boughtAt` is the person's purchase times as the boards read
 * them (packsBoughtMs). `since` is the start: an instant (`ms`; -Infinity for
 * a trial nothing dates) or, where it is known only to the day (a listed
 * purchase's can be a floor), the studio's local `day`. No trial spoken of, or
 * a start nobody could read, answers null: unknown is never "bought since".
 */
function packBoughtSince(boughtAt, since, zone) {
  const times = packsBoughtMs(withPackPurchases(null, boughtAt))
  if (times.length === 0 || since == null) return null
  const newest = times[times.length - 1]
  const day = dayOf(newest, zone)
  if (since.ms != null) return newest >= since.ms ? day : null
  return since.day != null && day >= since.day ? day : null
}

function glofoxSnapshot({ contact, common, signals, cancels, trialClaims, claims, claimsOk, listed, names, packs, today, zone, nowMs }) {
  const status = contact.glofox_membership_status ?? null
  const type = contact.glofox_membership_type ?? null
  const credits = numberOrNull(contact.trial_credits_remaining)

  // currentMemberIds is the definition (a `time` membership, any state, with a
  // row at this studio). Two more cases are kept OFF the brief rather than
  // risk flagging a member: the same membership without a studio row, and a
  // `member` whose plan type was never read.
  const memberByRow = GLOFOX_MEMBER_STATUSES.includes(status) && type === 'time'
  const memberTypeUnread = status === 'member' && !GLOFOX_CREDIT_TYPES.includes(type)
  const platformMember = common.isMember || memberByRow || memberTypeUnread

  // Rule 1: a purchase of a product on the studio's Trial products list.
  const listedTrial = listed.known && listed.value
    ? glofoxListedTrial(listed.value.purchasesBy.get(contact.id), listed.value, today, zone) : null
  const onList = listedTrial?.state === 'live'
  // The one override: while the listed trial is live, the plan behind it is
  // not a membership, whatever Glofox calls it.
  const isMember = onList ? false : platformMember

  // The free trial: Glofox's status says one was taken, glofoxFreeTrialNow says
  // whether it is the one they are on today (true, false, or null for unknown).
  const live = liveClaimsOf(claims, today, zone)
  const claimEndsOn = liveClaimEndsOn(live)
  const freeNow = GLOFOX_FREE_TRIAL_STATUSES.includes(status)
    ? glofoxFreeTrialNow({ contact, credits, claimEndsOn, claimsOk, trialClaims, nowMs })
    : false

  // What the landing page called the paid trial; null when that was not read.
  const sold = names.ok ? names.value.get(contact.id) ?? null : null

  let trial = null
  // A trial taken before and over, and not a member now. Unknown is never a
  // reason: null when the trial may be current, or a read that could say they
  // are on a trial today (the paid-trial window, the listed purchases) failed.
  let pastTrialist = false
  // A paid or listed trial that ended within PAID_TRIAL_LEFTOVER_DAYS: its
  // name and last day. Glofox leaves the trial's unused credits on the
  // balance, under the same status and plan type a free trial or a class pack
  // would show. So for that window the credits are the trial's leftovers: no
  // trial of any kind, and no pack. classPackHolderIds cannot say when a pack
  // was bought, so a pack sold inside Glofox since a landing-page trial ended
  // is not seen either until the window passes: a paid trial is never a pack,
  // and a missed pack only leaves a reason off. A pack bought on the offers
  // page is dated, and ends this rule (`converted`, below). (A listed trial is
  // dropped as soon as a newer purchase is recorded: glofoxListedTrial.)
  let ended = listedTrial?.state === 'ended' ? { name: listedTrial.name, on: listedTrial.endsOn } : null
  // SALESBRIEF.6 — when the trial spoken of here, live or ended, began: an
  // instant (`ms`) where the CRM holds one, else the studio's local day
  // (`day`). Null while no trial is spoken of, or the landing-page window that
  // could name a newer one was not read. Read by packBoughtSince, below.
  let since = null
  if (onList) {
    trial = {
      kind: 'paid',
      name: listedTrial.name,
      ends_on: listedTrial.endsOn,
      // The balance is the trial's only on a credit plan: a time-based plan holds none to run out of.
      credits_left: GLOFOX_CREDIT_TYPES.includes(type) ? credits : null,
      started_on: listedTrial.startedOn,
      source: 'list',
    }
    since = { day: listedTrial.startedOn }
  } else if (signals.ok) {
    const s = signals.value.get(contact.id)
    const paidEndsOn = s?.trial_kind === 'paid' && msOf(s.trial_ends_at) != null
      ? dayStrIn(new Date(msOf(s.trial_ends_at)), zone) : null
    const paidEnded = paidEndsOn && paidEndsOn < today && paidEndsOn >= addDaysISO(today, -PAID_TRIAL_LEFTOVER_DAYS)
    if (paidEndsOn && paidEndsOn >= today) {
      trial = {
        kind: 'paid', name: sold?.name ?? null, ends_on: paidEndsOn, credits_left: credits,
        started_on: dayOf(sold?.startMs ?? null, zone), source: 'landing_page',
      }
      ended = null
      since = { ms: sold?.startMs ?? null }
    } else if (paidEnded || ended) {
      // Two ended trials: the one that ended last is the one to speak of.
      const paidLast = paidEnded && (!ended || paidEndsOn > ended.on)
      since = paidLast ? { ms: sold?.startMs ?? null } : { day: listedTrial.startedOn }
      if (paidLast) ended = { name: sold?.name ?? null, on: paidEndsOn }
      pastTrialist = !isMember
    } else if (freeNow === true) {
      trial = { kind: 'free', name: null, ends_on: claimEndsOn, credits_left: credits, started_on: null, source: 'platform' }
      since = { ms: glofoxFreeTrialBeganMs({ contact, live, claimsOk, trialClaims, nowMs }) }
    } else if (GLOFOX_TRIALLED_STATUSES.includes(status) && !isMember) {
      pastTrialist = freeNow === false ? true : null
    }
  } else if (ended) {
    // The landing-page window was not read: they may be on that trial today.
    pastTrialist = isMember ? false : null
  } else if (GLOFOX_TRIALLED_STATUSES.includes(status) && !isMember && freeNow !== true) {
    pastTrialist = null
  }
  // The list or its purchases unread: nobody can say they are not on a listed trial today.
  if (!listed.known && pastTrialist === true) pastTrialist = null

  // SALESBRIEF.6 — a class pack bought on the offers page since that trial
  // began: converted, as at a un1t.online studio. The offers page is the one
  // dated record of a pack a Glofox studio has (a pack sold inside Glofox
  // leaves a balance and nothing else), and Glofox can go on calling its buyer
  // `trial` for good, so without this the balance read as a free trial or as
  // a paid trial's leftovers. The purchases unread, or a start nobody could
  // read: nothing is said. A pack bought since an ENDED trial began ends the
  // leftover rule: the balance is no longer that trial's.
  const boughtOn = packs.ok ? packBoughtSince(packs.value.get(contact.id), since, zone) : null
  const converted = boughtOn != null ? { on: boughtOn } : null
  if (converted) ended = null
  // Bought since, with credits still on the balance: a pack holder, whatever
  // status Glofox leaves them on (classPackHolderIds is asked by its status
  // rule here, which needs a member status; the audiences' `offerPagePacks`,
  // PACKHOLD.2, is not passed: it does not date the pack against the trial).
  // A member is never one, as there.
  const holdsBoughtPack = converted != null && !isMember && credits != null && credits > 0

  // Glofox keeps no lifetime count. "Never attended" HERE is certain only once
  // the person's history was read and found empty; the count is a floor from
  // the attended bookings the CRM holds. The loader then asks the rest of the
  // organisation (settleFirstClass) before anyone is called a first-timer.
  const historyRead = contact.glofox_history_synced_at != null
  const neverAttended = contact.last_attended_at != null ? false : historyRead ? true : null
  const floor = signals.ok ? numberOrNull(signals.value.get(contact.id)?.classes_attended) : null

  // `ex_member` is a lapsed membership, and ALSO where an inactive ClassPass
  // pay-as-you-go account lands (glofox-sync.js), whose plan type is `payg`:
  // that one is not a lapsed member. Nothing here can say "never a member".
  const lapsedByStatus = status === GLOFOX_LAPSED_STATUS && type !== 'payg'
  const lapsedByLog = cancels.ok && cancels.value.has(contact.id)

  return {
    ...common,
    platform: 'glofox',
    is_member: isMember,
    is_aggregator: status === GLOFOX_AGGREGATOR_STATUS || Boolean(String(contact.gympass_member_id ?? '').trim()),
    trial,
    classes_attended: { count: floor, floor: true },
    never_attended: neverAttended,
    pack_credits: credits,
    is_pack_holder: converted ? common.is_pack_holder || holdsBoughtPack
      : onList || ended != null ? false : common.is_pack_holder,
    lapsed_member: onList || isMember ? false : (lapsedByStatus || lapsedByLog) ? true : null,
    past_trialist: pastTrialist,
    paid_trial_ended: ended,
    trial_overrode_member: onList && platformMember,
    // Only ever from a dated offers-page purchase (above): a pack sold inside
    // Glofox cannot be dated against a trial, and is never said here.
    converted,
  }
}

// ── un1t.online ─────────────────────────────────────────────────────────────

/**
 * The booked people's contact rows at a un1t.online studio: the name only.
 * No Glofox column is selected, so none can leak into this studio's brief.
 */
const readUn1tContacts = (db, ids) => byContactIds(ids, (keys, from, to) => db.from('contacts')
  .select('id, name')
  .in('id', keys)
  .order('id', { ascending: true })
  .range(from, to))

/**
 * The booked people's own un1t.online mirror rows at the studio, for the
 * credit split. Mirrors pipelineInputs (membership/reads/un1t-online.js): a
 * transaction or booking belongs to a person by their un1t user id.
 */
async function readUn1tCredits(db, studioId, ids) {
  const clients = await byContactIds(ids, (keys, from, to) => db.from('un1t_clients')
    .select('id, un1t_user_id, contact_id, credit_balance, credit_unlimited, last_attended_at')
    .eq('location_id', studioId)
    .in('contact_id', keys)
    .order('id', { ascending: true })
    .range(from, to))
  const contactOfUser = new Map(clients.filter((c) => c.un1t_user_id != null).map((c) => [c.un1t_user_id, c.contact_id]))
  const userIds = [...contactOfUser.keys()]

  const byUser = (table, cols) => selectAllByKeys(userIds, (keys, from, to) => db.from(table)
    .select(cols)
    .eq('location_id', studioId)
    .in('un1t_user_id', keys)
    .order('id', { ascending: true })
    .range(from, to), { chunkSize: KEY_CHUNK })

  const [transactions, bookings, products, paidTrialProductIds, ledger] = await Promise.all([
    byUser('un1t_transactions', 'id, un1t_user_id, product_id, product_type, type, amount_cents, refunded, remote_created_at'),
    byUser('un1t_bookings', 'id, un1t_user_id, event_id, status, source, credit_charged, external_member_ref, remote_created_at'),
    selectAll((from, to) => db.from('un1t_products')
      .select('un1t_id, title, type, price_cents, credits_per_period')
      .eq('location_id', studioId)
      .order('un1t_id', { ascending: true })
      .range(from, to)),
    paidTrialProductIdsFor(db, studioId),
    // The trials the CRM itself granted and the mirror has not caught up with.
    listLedgerTrials(db, studioId, { stages: ['done'], un1tUserIds: userIds, contactIds: ids }),
  ])
  if (!ledger.ok) throw new Error(`trial ledger: ${ledger.error}`)

  const owner = (row) => contactOfUser.get(row.un1t_user_id) ?? null
  return {
    clientsBy: groupBy(clients, (c) => c.contact_id),
    transactionsBy: groupBy(transactions, owner),
    bookingsBy: groupBy(bookings, owner),
    productsById: new Map(products.map((p) => [p.un1t_id, p])),
    paidTrialProductIds,
    ledger,
  }
}

/**
 * The booked people who hold a membership by a subscription the studio row
 * does not show: a PAUSED one. The sync writes `membership_status` 'active'
 * only for an active, trialing or past due subscription (un1t-online-map.js),
 * so a paused member reads 'ended' there, while the pipeline counts them a
 * member (isMemberSub, un1t-online-shape.js). Only the rows the latest pull
 * saw count, as everywhere else: a stale row keeps its last status for ever.
 * Part of the membership floor: a failed read throws.
 *
 * @returns {Promise<Set<string>>} contact ids
 */
async function readSubscriptionMembers(db, studioId, ids) {
  const cutoffIso = await freshCutoff(db, 'un1t_subscriptions', studioId)
  if (cutoffIso === null) return new Set()
  const rows = await byContactIds(ids, (keys, from, to) => db.from('un1t_subscriptions')
    .select('id, contact_id, status, paused_at')
    .eq('location_id', studioId)
    .gte('synced_at', cutoffIso)
    .in('contact_id', keys)
    .order('id', { ascending: true })
    .range(from, to))
  const holds = (s) => isMemberSub(s) || String(s.status ?? '').trim().toLowerCase() === UN1T_PAUSED_SUB_STATUS
  return new Set(rows.filter(holds).map((s) => s.contact_id))
}

async function readStudioMembership(db, studioId, ids) {
  const rows = await byContactIds(ids, (keys, from, to) => db.from('contact_studios')
    .select('contact_id, membership_status')
    .eq('location_id', studioId)
    .in('contact_id', keys)
    .order('contact_id', { ascending: true })
    .range(from, to))
  return new Map(rows.map((r) => [r.contact_id, r.membership_status ?? null]))
}

/** The title of the product behind the newest paid-trial purchase that was not refunded (paidTrialOf's choice), or null. */
function paidTrialTitleOf(transactions, bundle) {
  let newest = null
  for (const t of transactions) {
    if (!t || t.refunded === true || !isPaidTrialTx(t, bundle.paidTrialProductIds)) continue
    if (msOf(t.remote_created_at) == null) continue
    if (!newest || msOf(t.remote_created_at) > msOf(newest.remote_created_at)) newest = t
  }
  return newest ? textOrNull(bundle.productsById.get(newest.product_id)?.title) : null
}

/**
 * One person's credits at the studio, split the way the pipeline splits them.
 * `listedProductIds`: products on the studio's Trial products list, counted
 * as paid trials for this split (a listed trial is never a pack), for the
 * credits of a person who is on one.
 */
function un1tCreditsOf({ contactId, bundle, claims, claimsOk, nowMs, listedProductIds = null }) {
  const clients = bundle.clientsBy.get(contactId) || []
  // No account row: the balance was not read, so nothing about credits is known.
  if (clients.length === 0) return { known: false }
  const balances = clients.map((c) => c.credit_balance).filter((v) => v != null)
  const client = {
    credit_balance: balances.length ? balances.reduce((sum, v) => sum + Number(v), 0) : null,
    credit_unlimited: clients.some((c) => c.credit_unlimited === true),
  }
  const userIds = clients.map((c) => c.un1t_user_id).filter((v) => v != null)
  const ledgerTrials = [...new Set([
    ...userIds.flatMap((id) => bundle.ledger.byUser.get(id) ?? []),
    ...(bundle.ledger.byContact.get(contactId) ?? []),
  ])]
  const promoGrants = (claims || [])
    .filter((c) => c.status === 'granted' && c.platform === 'un1t_online')
    .map((c) => ({ at: c.created_at ?? null, credits: c.credits, expiresAt: c.expires_at ?? null }))
  const transactions = bundle.transactionsBy.get(contactId) || []
  const trialIds = listedProductIds
    ? new Set([...bundle.paidTrialProductIds, ...listedProductIds]) : bundle.paidTrialProductIds
  const split = splitUn1tCredits({
    client,
    transactions,
    productsById: bundle.productsById,
    bookings: bundle.bookingsBy.get(contactId) || [],
    ledgerTrials,
    promoGrants,
    paidTrialProductIds: trialIds,
    now: nowMs,
  })
  const balanceKnown = client.credit_balance != null && !client.credit_unlimited
  const balance = balanceKnown ? Math.max(0, Number(client.credit_balance)) : null
  return {
    known: true,
    attendedBefore: clients.some((c) => c.last_attended_at != null),
    freeTrialCredits: balanceKnown ? split.trialCreditsLeft : null,
    // A paid trial's credits are neither the free trial's nor a pack's: they are
    // what is left of the balance. With a paid pack on the same balance the two
    // cannot be told apart, and without the promo grants a promo credit would
    // be counted in: unknown either way.
    paidTrialCredits: balanceKnown && claimsOk && !split.hasPaidPack
      ? Math.max(0, balance - split.trialCreditsLeft - split.promoCreditsLeft) : null,
    // Paid pack credits need the promo grants too: a free promo credit is never paid.
    packCredits: balanceKnown && claimsOk ? split.paidCredits : null,
    // The products behind the trials, for their names.
    freeTrialProductId: split.newestTrialProductId,
    freeTrialTitle: textOrNull(bundle.productsById.get(split.newestTrialProductId)?.title),
    paidTrialTitle: paidTrialTitleOf(transactions, bundle),
    // SALESBRIEF.2 — when the newest paid class pack was bought and when the
    // newest trial (paid or free) began, to tell a trial from a trial since converted.
    newestPackMs: newestMs(transactions.filter((t) => isPaidPack(t, bundle.productsById, trialIds))),
    newestTrialMs: maxMs(
      newestMs(transactions.filter((t) => t && t.refunded !== true && isPaidTrialTx(t, trialIds))),
      msOf(split.newestTrialAt),
    ),
  }
}

function un1tSnapshot({ contact, common, signals, credits, membership, claims, claimsOk, listed, names, today, zone, nowMs }) {
  const s = signals.ok ? signals.value.get(contact.id) : null
  const creditsOf = (listedProductIds = null) => (credits.ok
    ? un1tCreditsOf({ contactId: contact.id, bundle: credits.value, claims, claimsOk, nowMs, listedProductIds })
    : { known: false })
  const own = creditsOf()

  const membershipStatus = membership.ok ? membership.value.get(contact.id) ?? null : null
  // `common.isMember` already holds the paused subscriptions (readSubscriptionMembers).
  const platformMember = common.isMember || membershipStatus === 'active'

  // Rule 1: a purchase of a product on the studio's Trial products list.
  const listedTrial = listed.known && listed.value
    ? un1tListedTrial(listed.value.transactionsBy.get(contact.id), listed.value, today, zone) : null
  const onList = listedTrial?.state === 'live'
  // The one override, and only where the membership can be the trial itself: a
  // listed product bought as a one-off is no membership, so a member who holds
  // one is a member; and a membership bought since is a real one.
  const overrode = onList && platformMember && listedTrial.isTheMembership
  const isMember = overrode ? false : platformMember

  // Rules 2 and 3. The trial window is the card's (shapeTrialWindow: paid by the amount paid,
  // a zero-price sale of the paid-trial product is the free trial). It is the
  // newest trial the person EVER took, so it is a trial they are on today only
  // while its end date has not passed (the classifier's rule) or, when
  // un1t.online gives the product no expiry, while it still holds credits.
  let trial = null
  // The same readers say whether that trial is OVER: no end date still ahead
  // and no trial credits held. Null when the trial window was not read, or
  // the credits that would settle it were not.
  let trialOver = signals.ok ? false : null
  if (s?.trial_kind === 'paid' || s?.trial_kind === 'free') {
    const paid = s.trial_kind === 'paid'
    const endMs = msOf(s.trial_ends_at)
    const endsOn = endMs == null ? null : dayStrIn(new Date(endMs), zone)
    const creditsLeft = !own.known ? null : paid ? own.paidTrialCredits : own.freeTrialCredits
    if (endsOn != null || (creditsLeft != null && creditsLeft > 0)) {
      // A paid trial is named by the landing page's own purchase when there is
      // one, else by the product; a free one by the product.
      const sold = paid && names.ok ? names.value.get(contact.id) ?? null : null
      const title = !own.known ? null : paid ? own.paidTrialTitle : own.freeTrialTitle
      trial = {
        kind: s.trial_kind, name: sold?.name ?? title, ends_on: endsOn, credits_left: creditsLeft,
        // SALESBRIEF.2 — with no landing-page purchase, the trial began the day
        // its own sale was made on un1t.online (the end date counts from it too).
        started_on: dayOf(sold?.startMs ?? (own.known ? own.newestTrialMs : null), zone), source: paid ? 'landing_page' : 'platform',
      }
    }
    if (endsOn != null && endsOn >= today) trialOver = false
    else trialOver = creditsLeft == null ? null : creditsLeft === 0
  }

  if (onList) {
    // Its credits: what is left of the balance once the listed product counts
    // as a trial and not a pack (paid), or the free trial's own when it is the
    // newest free trial taken. Anything else is unknown.
    const asTrial = creditsOf(listed.value.entriesById.keys())
    const creditsLeft = !asTrial.known ? null
      : listedTrial.kind === 'paid' ? asTrial.paidTrialCredits
        : asTrial.freeTrialProductId === listedTrial.productId ? asTrial.freeTrialCredits : null
    trial = {
      kind: listedTrial.kind, name: listedTrial.name, ends_on: listedTrial.endsOn, credits_left: creditsLeft,
      started_on: listedTrial.startedOn, source: 'list',
    }
  }
  const ended = listedTrial?.state === 'ended' ? { name: listedTrial.name, on: listedTrial.endsOn } : null

  // SALESBRIEF.2 — a paid class pack bought since the trial began: converted.
  // un1t.online dates both sales, so this is a fact; a Glofox studio dates a
  // pack only by the offers page's own purchase (glofoxSnapshot, SALESBRIEF.6).
  // Unknown credits: unknown.
  let converted = null
  if (trial) {
    const judged = onList ? creditsOf(listed.value.entriesById.keys()) : own
    const startMs = onList ? null : judged.known ? judged.newestTrialMs : null
    const packDay = judged.known ? dayOf(judged.newestPackMs, zone) : null
    const since = onList ? listedTrial.startedOn : dayOf(startMs, zone)
    if (packDay != null && since != null && packDay >= since
      && (onList || judged.newestPackMs >= startMs)) converted = { on: packDay }
  }

  // Classes at THIS studio: the attended un1t.online bookings the card counts.
  // un1t.online's own "last attended" on the account is the cross-check: a
  // count of zero beside it means the mirror is short, not a first class.
  const count = s ? numberOrNull(s.classes_attended) : null
  let neverAttended = null
  let attended = { count, floor: false }
  if (count != null && count > 0) neverAttended = false
  else if (count === 0 && own.known) {
    neverAttended = !own.attendedBefore
    if (own.attendedBefore) attended = { count: null, floor: false }
  }

  // A listed trial that ended lately is a trial taken before, whatever the
  // card's window says. The list or its purchases unread: nobody can say they
  // are not on a listed trial today, so "over" is unknown.
  let pastTrialist = isMember ? false : ended ? true : trialOver
  if (!listed.known && pastTrialist === true) pastTrialist = null

  return {
    ...common,
    platform: 'un1t_online',
    is_member: isMember,
    // Person-level here ("one of today's bookings came through an aggregator");
    // `aggregatorBookings` says which booking, and ./targets.js judges by that.
    is_aggregator: common.aggregatorToday,
    trial,
    classes_attended: attended,
    never_attended: neverAttended,
    pack_credits: own.known ? own.packCredits : null,
    // A listed trial is never a pack: not while it runs, nor its leftovers after.
    is_pack_holder: onList || ended != null ? false : common.is_pack_holder,
    lapsed_member: onList || isMember ? false : membership.ok ? membershipStatus === 'ended' : null,
    past_trialist: pastTrialist,
    // un1t.online tells a landing-page trial's credits from a pack's (un1tCreditsOf): only a listed trial has an ended line here.
    paid_trial_ended: ended,
    trial_overrode_member: overrode,
    converted,
  }
}

/**
 * "First ever class" means ever, at any studio of the organisation. Each
 * snapshot arrives with `never_attended` by this studio's own rule; for the
 * people it calls first-timers, `attendance` says who has an attended class
 * at this studio after all, and who at a sister studio. Mutates the snapshots.
 *
 *   attended elsewhere only   not a first ever class; `first_class_here` true
 *   attended here             not a first class of any kind
 *   the read failed           unknown (null): never "first ever" on a guess
 *
 * `classes_attended` stays this studio's own figure; a Glofox studio's floor
 * becomes an exact zero only for a person who has attended nowhere.
 */
function settleFirstClass(byContact, attendance) {
  for (const snapshot of byContact.values()) {
    snapshot.first_class_here = false
    if (snapshot.never_attended !== true) continue
    if (!attendance.ok) snapshot.never_attended = null
    else if (attendance.value.here.has(snapshot.contact_id)) snapshot.never_attended = false
    else if (attendance.value.elsewhere.has(snapshot.contact_id)) {
      snapshot.never_attended = false
      snapshot.first_class_here = true
    } else if (snapshot.platform === 'glofox') snapshot.classes_attended = { count: 0, floor: false }
  }
}

/**
 * Today's bookings that came through an aggregator (ClassPass, Wellhub /
 * Gympass, any source that is not the studio's own), as `${class.id}:${contact_id}`.
 * The booking's source is on the roster; its member reference, when the
 * credits read worked, is on the person's un1t.online booking of that class.
 */
function un1tAggregatorBookings(roster, credits) {
  const refs = new Map()
  if (credits.ok) {
    for (const [contactId, rows] of credits.value.bookingsBy) {
      for (const b of rows) {
        if (b.event_id == null || String(b.status ?? '').trim().toLowerCase() === 'cancelled') continue
        if (b.external_member_ref == null || String(b.external_member_ref).trim() === '') continue
        refs.set(`${UN1T_EVENT_PREFIX}${b.event_id}:${contactId}`, b.external_member_ref)
      }
    }
  }
  const out = new Set()
  for (const cls of roster || []) {
    for (const b of cls.bookings || []) {
      const found = aggregatorOf([{ source: b.raw_source, external_member_ref: refs.get(`${cls.event_id}:${b.contact_id}`) ?? null }])
      if (found.classpass || found.gympassMemberId != null) out.add(`${cls.id}:${b.contact_id}`)
    }
  }
  return out
}

// ── the loader ──────────────────────────────────────────────────────────────

/**
 * One snapshot per booked person at this studio.
 *
 * @param {object} db a service-role client
 * @param {{ studio: { id: string, organization_id?: string | null }, contactIds: string[], optionalIds?: string[], today: string,
 *   roster: Array<{ id: string, event_id: string | null, bookings: Array<{ contact_id: string, raw_source: string | null }> }>,
 *   zone?: string, nowMs?: number }} args
 *   `today` is the studio's local date, 'YYYY-MM-DD'; `zone` defaults to the studio's own.
 *   `optionalIds` (SALESBRIEF.2): people a snapshot is wanted for only if they could be listed. With no
 *   product on the studio's Trial products list, a current member of any studio of the organisation among
 *   them gets no snapshot and costs no per-person read.
 * @returns {Promise<{ byContact: Map<string, object>, unknownReads: string[], aggregatorBookings: Set<string>, platform: 'glofox' | 'un1t_online' }>}
 *   `platform` is the studio's own, from its membership source (SALESBRIEF.4: ./highlights.js asks it).
 *   `aggregatorBookings` holds `${class.id}:${contact_id}` for each of today's bookings that came through an
 *   aggregator at a un1t.online studio (empty at a Glofox studio, where it is a fact about the person).
 *   A booked contact whose row is gone has no snapshot.
 * @throws when the platform, the current members (here, across the organisation, and at a un1t.online
 *   studio the paused subscriptions) or the contact rows cannot be read; and, when somebody's membership here
 *   is a listed trial, when the sister studios' members cannot be read (readSisterMembers)
 * @throws {NoMembershipPlatformError} when the studio is on neither Glofox nor un1t.online
 */
export async function loadSnapshots(db, { studio, contactIds, optionalIds = [], today, roster = [], zone, nowMs = Date.now() }) {
  if (!studio?.id) throw new TypeError('sales brief snapshots: a studio is required')
  const required = [...new Set((contactIds || []).filter(Boolean))]
  const asked = new Set(required)
  const optional = [...new Set((optionalIds || []).filter(Boolean))].filter((contactId) => !asked.has(contactId))
  const byContact = new Map()
  // First, and on an empty day too: a studio with no platform has no brief.
  const platform = await platformOf(db, studio.id)
  if (required.length === 0 && optional.length === 0) return { byContact, unknownReads: [], aggregatorBookings: new Set(), platform }
  const tz = zone || zoneOfLocation(studio)
  const unknown = new Set()
  const run = (name, read) => attempt(name, unknown, studio.id, read)

  // The floor. Any of these failing fails the call: never flag a current member.
  const glofox = platform === 'glofox'
  const [memberIds, anywhereIds, list] = await Promise.all([
    currentMemberIds(db, studio.id, 'here'),
    // Every studio of the organisation: a member of a sister studio is not a lead here.
    currentMemberIds(db, studio.id, 'anywhere'),
    // Not the floor: without the list the other two kinds of trial are still read.
    run(READS.TRIAL_PRODUCTS, async () => (await loadTrialProducts(db, studio.id)).filter((e) => e.platform === platform)),
  ])
  const membersHere = new Set(memberIds)
  const membersAnywhere = new Set(anywhereIds)
  // An empty list costs that one settings read and nothing else.
  const listedEntries = list.ok ? list.value : []

  // SALESBRIEF.2 — the optional people (the candidates for "Chase today") are
  // mostly members, who are never listed: they are dropped before any
  // per-person read. Only while no product is on the Trial products list: a
  // listed trial can BE the membership (the one override), so with a list, or
  // a list that could not be read, a member may still be on a trial.
  const prune = list.ok && listedEntries.length === 0
  const ids = [...required, ...(prune ? optional.filter((contactId) => !membersHere.has(contactId) && !membersAnywhere.has(contactId)) : optional)]
  if (ids.length === 0) return { byContact, unknownReads: [...unknown].sort(), aggregatorBookings: new Set(), platform }

  const [subscriptionMembers, contacts] = await Promise.all([
    glofox ? new Set() : readSubscriptionMembers(db, studio.id, ids),
    glofox ? readGlofoxContacts(db, ids) : readUn1tContacts(db, ids),
  ])
  const members = new Set([...memberIds, ...subscriptionMembers])

  const [packHolders, later, claims, boards, notes, listedRead, platformReads] = await Promise.all([
    run(READS.PACK_HOLDERS, async () => new Set(await classPackHolderIds(db, studio.id, 'here'))),
    run(READS.LATER_BOOKINGS, () => readLaterBookings(db, { studio, contactIds: ids, today, zone: tz })),
    run(READS.PROMO_CLAIMS, async () => groupBy(await readPromoClaims(db, { studio, contactIds: ids }), (c) => c.contact_id)),
    run(READS.BOARD, () => readBoards(db, studio.id, ids)),
    run(READS.LAST_NOTE, () => readLastNotes(db, studio.id, ids)),
    listedEntries.length === 0 ? { ok: true, value: null }
      : glofox
        ? run(READS.GLOFOX_PLAN_PURCHASES, () => readGlofoxListed(db, studio.id, ids, listedEntries))
        : run(READS.UN1T_LISTED_PURCHASES, () => readUn1tListed(db, studio.id, ids, listedEntries)),
    glofox
      ? Promise.all([
        run(READS.GLOFOX_SIGNALS, () => signalsOrThrow(loadGlofoxCardSignals(db, {
          locationId: studio.id,
          contacts: contacts.map((c) => ({ id: c.id, trial_credits_remaining: c.trial_credits_remaining })),
          paidTrial: true, nowMs, zone: tz,
        }))),
        run(READS.GLOFOX_CANCELS, () => readGlofoxCancels(db, studio.id, ids)),
        // Only the people whose lifetime `trial` status needs something to say it is current.
        run(READS.GLOFOX_TRIAL_CLAIMS, () => readRecentTrialClaims(
          db, studio.id,
          [...new Set(contacts.filter((c) => GLOFOX_FREE_TRIAL_STATUSES.includes(c.glofox_membership_status)).map(glofoxMemberIdOf).filter(Boolean))],
          nowMs - FREE_TRIAL_RECENT_DAYS * DAY_MS,
        )),
        // SALESBRIEF.6 — the class packs bought on the offers page: one read for the studio.
        run(READS.PACK_PURCHASES, () => readPackPurchases(db, studio.id)),
      ])
      : Promise.all([
        run(READS.UN1T_SIGNALS, () => signalsOrThrow(loadUn1tCardSignals(db, { locationId: studio.id, contactIds: ids, nowMs, zone: tz }))),
        run(READS.UN1T_CREDITS, () => readUn1tCredits(db, studio.id, ids)),
        run(READS.UN1T_MEMBERSHIP, () => readStudioMembership(db, studio.id, ids)),
      ]),
  ])

  // Needs the claims; a claimer's purchases are their own read and their own name.
  const promos = claims.ok
    ? await run(READS.PROMO_PURCHASES, () => promoClaimersWithoutPurchase(db, {
      studio, contactIds: ids, claims: [...claims.value.values()].flat(),
    }))
    : { ok: false, value: null }

  // `known` false: the list or its purchases could not be read, so nobody's listed trial is known.
  const listed = { known: list.ok && listedRead.ok, value: listedRead.ok ? listedRead.value : null }

  // The landing-page trials' names, for the people the card signals put in a paid-trial window.
  const paidWindowIds = platformReads[0].ok
    ? ids.filter((contactId) => platformReads[0].value.get(contactId)?.trial_kind === 'paid') : []
  const names = paidWindowIds.length > 0
    ? await run(READS.TRIAL_NAMES, () => readTrialPurchaseNames(db, studio.id, paidWindowIds))
    : { ok: true, value: new Map() }

  const aggregatorBookings = glofox ? new Set() : un1tAggregatorBookings(roster, platformReads[1])
  const aggregatorPeople = new Set([...aggregatorBookings].map((key) => key.slice(key.indexOf(':') + 1)))

  for (const contact of contacts) {
    const theirClaims = claims.ok ? claims.value.get(contact.id) || [] : []
    const common = {
      contact_id: contact.id,
      name: contact.name ?? null,
      isMember: members.has(contact.id),
      aggregatorToday: aggregatorPeople.has(contact.id),
      has_later_booking: later.ok ? later.value.has(contact.id) : null,
      // SALESBRIEF.2 — how many classes after today; null when the read failed.
      later_bookings: later.ok ? later.value.get(contact.id) ?? 0 : null,
      is_pack_holder: packHolders.ok ? packHolders.value.has(contact.id) : false,
      promos: promos.ok ? promos.value.get(contact.id) || [] : [],
      board: boards.ok ? boards.value.get(contact.id) ?? null : null,
      last_note: notes.ok ? localNote(notes.value.get(contact.id), tz) : null,
    }
    const built = glofox
      ? glofoxSnapshot({
        contact, common, signals: platformReads[0], cancels: platformReads[1], trialClaims: platformReads[2],
        packs: platformReads[3], claims: theirClaims, claimsOk: claims.ok, listed, names, today, zone: tz, nowMs,
      })
      : un1tSnapshot({
        contact, common, signals: platformReads[0], credits: platformReads[1], membership: platformReads[2],
        claims: theirClaims, claimsOk: claims.ok, listed, names, today, zone: tz, nowMs,
      })
    // The two working fields are the loader's own; the snapshot is the plan's shape.
    const { isMember: _isMember, aggregatorToday: _aggregatorToday, ...snapshot } = built
    // A member here is described by this studio; only a non-member can be "a member elsewhere".
    snapshot.is_member_elsewhere = snapshot.is_member === false && membersAnywhere.has(contact.id)
    byContact.set(contact.id, snapshot)
  }

  // A person whose membership HERE is a listed trial is in `anywhere` through
  // this studio, which says nothing of a sister studio: ask the sister studios
  // themselves. A real membership there still keeps them off the brief.
  const viaThisStudio = [...byContact.values()].filter((sn) => sn.trial_overrode_member && membersHere.has(sn.contact_id))
  if (viaThisStudio.length > 0) {
    const sisterMembers = await readSisterMembers(db, studio.id)
    for (const sn of viaThisStudio) sn.is_member_elsewhere = sisterMembers.has(sn.contact_id)
  }

  // Only for the people this studio's rule calls first-timers: usually a handful, often nobody.
  const firstTimers = [...byContact.values()].filter((s) => s.never_attended === true).map((s) => s.contact_id)
  const attendance = firstTimers.length > 0
    ? await run(READS.ATTENDED_ANYWHERE, () => readAttendedAnywhere(db, studio.id, firstTimers))
    : { ok: true, value: { here: new Set(), elsewhere: new Set() } }
  settleFirstClass(byContact, attendance)

  return { byContact, unknownReads: [...unknown].sort(), aggregatorBookings, platform }
}
