// UN1TREAD.2 — the un1t.online adapter for the membership read seam.
//
// Every read returns EXACTLY what the Glofox function it mirrors returns, so
// MembershipPanel, StudioScorecard, the briefing and the phone's
// BusinessDashboard render unchanged:
//
//   membershipCounts  ← computeMembershipCounts   bare object; THROWS on error
//   membershipFlows   ← fetchMembershipFlows      bare object; THROWS on error
//   mrr               ← fetchMrr                  { success, data } | { success:false, error }
//   growth            ← fetchGrowth               { success, data } | { success:false, error }
//   engagement        ← fetchEngagement           { success, data } | { success:false, error }
//   revenueMtd        ← fetchRevenueMTD           { success, data } | { success:false, error }
//
//   pastDue           { success, data: PastDueRow[] } | { success:false, error }
//   paymentsFor       { success, data: { subscriptions, transactions, invoices, pastDues } } | { success:false, error }
//   pipelineInputs    { success, data: { contacts, snapshots, evidence, unlinked } } | { success:false, error }
//   trialEligibility  { success, data: { eligible, reasons, regrant } } | { success:false, error }
//
//   radarMembers / winbackContacts / radarPastDue (UN1TRADAR.1-2,
//   ./un1t-online-radar.js): the churn / lead radar rows in the scorer's shape;
//   each THROWS on a failed read.
//   arrears           ← fetchArrearsSummary       { success, data: { totalCents, memberCount, estimated } } | { success:false, error }
//
// `arrears` (UN1TRADAR.2) is NOT the Glofox arrears summary re-derived: it
// is the sum of spec A's per-subscription `pastDue` rows (surviving open
// invoices, netted, plus flagged subscriptions), folded by radarPastDue, the
// same figure the radar's Overdue tab shows. A row whose amount un1t.online
// does not report counts at its subscription's price and is labelled an
// estimate (`data.estimated`). `pastDue` / `paymentsFor` / `pipelineInputs` /
// `trialEligibility` are un1t-only reads (HATCHPIPE.2): the Glofox adapter
// lacks them. `pinArrears: true` is a flag, not a read.
//
// SCOPE. Every query filters `<table>.location_id = locationId`, the studio the
// MEMBERSHIP is held at. Nothing here reads `contacts`, so a contact who lives
// at Stillorgan with an active Hatch subscription counts at Hatch (and still
// counts at Stillorgan if they are a Glofox member there). The one exception is
// `pipelineInputs`, which reads `contacts` BY ID (never by location) for exactly
// the people this studio's clients link to, and only six named columns
// (OPENCARD.1: and for the holders of open cards the board pass names, where
// they are filed at another studio; it never reads `deals` itself). The
// radar reads (./un1t-online-radar.js) also read `contacts` by id (name).
// `pipelineInputs` and `trialEligibility` also read the CRM's own write ledger,
// `un1t_write_events` (op 'trial' rows, via listLedgerTrials; `trialEligibility`
// also its 'trial_regrant' rows), still filtered by location_id and, in
// `trialEligibility`, narrowed by the person's user ids and contact ids;
// `trialEligibility` additionally reads `un1t_clients` to find the person's
// accounts and their mirrored credits. Service-role client;
// reads only, no writes. Every list read is range()+order() paginated.
import { MEMBERSHIP_FACT_READ_COLS, membershipRowsFromStudioRows } from '../membership-facts.js'
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { logWarn } from '@/lib/log'
import { dayStrIn, dateKeyIn, monthStartMsIn, dayRangeMsIn, DEFAULT_TZ } from '@/lib/location-time'
import { monthKeys } from '@/lib/membership-flows'
import { windowBounds, windowDelta, computeEngagement, WINDOW_DAYS } from '@shared/studio-kpi-math'
import {
  shapeCounts, shapeMrr, shapeFlows, shapeRevenue,
  firstSales, engagementRows, cancelsComparable, MEMBER_STATUSES, isActiveRecurring,
  shapePastDue, normaliseUn1tInvoiceStatus, glofoxInterval,
  shapePipelineSnapshot, shapePipelineDateEvidence, shapeTrialEligibility, shapeTrialRegrant, shapeFormOnlySnapshot,
} from './un1t-online-shape'
import { radarMembers, winbackContacts, radarPastDue, arrears } from './un1t-online-radar'
import { un1tOnlineMemberDayRows } from './un1t-online-member-days'
import { freshCutoff } from '@/lib/un1t-online-freshness'
// HATCH39 — the studio's paid-trial products (settings ∪ the /trial page), the one source.
import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'

const PAGE = 1000

// ---------------------------------------------------------------------------
// Paginated list readers. All throw on a failed page (selectAll); the
// fetch-style reads catch that and return { success:false, error }.
// ---------------------------------------------------------------------------
// STALE-ACTIVE GUARD. The sync (every 15 min) stamps each subscription it
// pulled with the run time, and a subscription the API stopped returning is
// never touched again, so its status stays 'active' for ever. Only rows the
// latest pull saw are counted: see freshCutoff (../../un1t-online-freshness.js,
// shared with the class lists since UN1TBOOK.19; re-exported here).
export { freshCutoff }

// The statuses that hold a membership: see MEMBER_STATUSES in un1t-online-shape.js
// (the sync's MEMBERSHIP_ACTIVE_STATUSES minus 'trialing').
const listActiveSubs = async (db, loc) => {
  const cutoffIso = await freshCutoff(db, 'un1t_subscriptions', loc)
  if (cutoffIso === null) return [] // no subscription rows at all
  return selectAll((from, to) => db
    .from('un1t_subscriptions')
    .select('un1t_user_id, status, price_cents, billing_interval, billing_interval_count, paused_at, past_due_at')
    .eq('location_id', loc)
    .in('status', MEMBER_STATUSES)
    .gte('synced_at', cutoffIso)
    .order('id', { ascending: true })
    .range(from, to), { pageSize: PAGE })
}

const listPackClients = (db, loc) => selectAll((from, to) => db
  .from('un1t_clients')
  .select('un1t_user_id, credit_balance, credit_unlimited')
  .eq('location_id', loc)
  .gt('credit_balance', 0)
  .order('id', { ascending: true })
  .range(from, to), { pageSize: PAGE })

const listPackTransactions = (db, loc) => selectAll((from, to) => db
  .from('un1t_transactions')
  .select('un1t_user_id, product_id, product_type, amount_cents, remote_created_at')
  .eq('location_id', loc)
  .eq('product_type', 'pack')
  .order('id', { ascending: true })
  .range(from, to), { pageSize: PAGE })

const listProducts = (db, loc) => selectAll((from, to) => db
  .from('un1t_products')
  .select('un1t_id, type, price_cents')
  .eq('location_id', loc)
  .order('id', { ascending: true })
  .range(from, to), { pageSize: PAGE })

// The full sub_initial history (not just a window), so "a member's FIRST sale"
// sees an earlier purchase outside the window.
const listSubInitialTransactions = (db, loc) => selectAll((from, to) => db
  .from('un1t_transactions')
  .select('un1t_id, un1t_user_id, type, remote_created_at')
  .eq('location_id', loc)
  .eq('type', 'sub_initial')
  .order('id', { ascending: true })
  .range(from, to), { pageSize: PAGE })

// ORGCONTACTS.7 (mig 770): the membership facts live on the relationship row;
// an ended membership at this studio is a contact_studios row with
// membership_status = 'ended' (the columns carry only what the un1t sync wrote).
const listEndedMemberships = async (db, loc) => membershipRowsFromStudioRows(await selectAll((from, to) => db
  .from('contact_studios')
  .select(MEMBERSHIP_FACT_READ_COLS)
  .eq('location_id', loc)
  .eq('membership_status', 'ended')
  .order('contact_id', { ascending: true })
  .range(from, to), { pageSize: PAGE }))

const listClientsAttendance = (db, loc) => selectAll((from, to) => db
  .from('un1t_clients')
  .select('un1t_user_id, bookings_30d_attended')
  .eq('location_id', loc)
  .order('id', { ascending: true })
  .range(from, to), { pageSize: PAGE })

const listTransactionAmounts = (db, loc, fromIso, toIso) => selectAll((from, to) => {
  let q = db
    .from('un1t_transactions')
    .select('amount_cents, refunded')
    .eq('location_id', loc)
    .gte('remote_created_at', fromIso)
  if (toIso) q = q.lt('remote_created_at', toIso)
  return q.order('id', { ascending: true }).range(from, to)
}, { pageSize: PAGE })

const errMessage = (e) => (e && e.message) || String(e)

// ---------------------------------------------------------------------------
// HATCHPIPE.2 — past due and per-contact payments. Subscriptions and invoices
// are read FRESH (see freshCutoff): a row the API stopped returning keeps its
// last status for ever, and a stale 'open' invoice is a debt that was settled
// (or never was) upstream. Freshness is judged against the STUDIO's newest
// pull, never the contact's, so a contactIds filter cannot make a row look new.
// ---------------------------------------------------------------------------
const SUB_COLS = 'un1t_id, un1t_user_id, contact_id, product_title, status, price_cents, currency, billing_interval, billing_interval_count, current_period_end, cancel_at_period_end, paused_until, past_due_at'
const INVOICE_COLS = 'un1t_id, un1t_user_id, contact_id, subscription_id, status, amount_cents, currency, remote_created_at'
const TX_COLS = 'remote_created_at, product_title, type, amount_cents, currency, refunded'
const KEY_CHUNK = 300
const DEFAULT_PAYMENTS_LIMIT = 25
const MAX_PAYMENTS_LIMIT = 1000

/** Fresh rows of one sync-stamped table at a studio; `contactIds` (array) narrows to those contacts. */
export async function listFresh(db, loc, table, cols, contactIds) {
  const cutoffIso = await freshCutoff(db, table, loc)
  if (cutoffIso === null) return []
  const page = (q, from, to) => q
    .eq('location_id', loc)
    .gte('synced_at', cutoffIso)
    .order('id', { ascending: true })
    .range(from, to)
  if (!contactIds) {
    return selectAll((from, to) => page(db.from(table).select(cols), from, to), { pageSize: PAGE })
  }
  return selectAllByKeys(
    contactIds,
    (keys, from, to) => page(db.from(table).select(cols).in('contact_id', keys), from, to),
    { chunkSize: KEY_CHUNK, pageSize: PAGE },
  )
}

const cleanIds = (ids) => [...new Set(ids.filter((id) => id != null && id !== ''))]

// Each distinct unknown spelling logs once per call, so a studio full of one
// odd status is one line, not one per invoice.
function warnUnknownStatuses(locationId, invoices) {
  const seen = new Set()
  for (const i of invoices) {
    if (seen.has(i.status) || normaliseUn1tInvoiceStatus(i.status) !== 'unknown') continue
    seen.add(i.status)
    logWarn('un1t-billing', 'unknown invoice status', { locationId, status: i.status })
  }
}

export async function loadBilling(db, locationId, contactIds) {
  const [subs, invoices] = await Promise.all([
    listFresh(db, locationId, 'un1t_subscriptions', SUB_COLS, contactIds),
    listFresh(db, locationId, 'un1t_invoices', INVOICE_COLS, contactIds),
  ])
  warnUnknownStatuses(locationId, invoices)
  return { subs, invoices, pastDue: shapePastDue({ subs, invoices }) }
}

const newestFirst = (a, b) => {
  const am = Date.parse(a)
  const bm = Date.parse(b)
  return (Number.isFinite(bm) ? bm : -Infinity) - (Number.isFinite(am) ? am : -Infinity)
}

// ---------------------------------------------------------------------------
// The reads
// ---------------------------------------------------------------------------

/** ← computeMembershipCounts(db, locationId). Throws on a failed read. */
async function membershipCounts(db, locationId) {
  const [subs, clients, packTxs, products, paidTrialProductIds] = await Promise.all([
    listActiveSubs(db, locationId),
    listPackClients(db, locationId),
    listPackTransactions(db, locationId),
    listProducts(db, locationId),
    // HATCH39 — a €39 trial is never a pack holder.
    paidTrialProductIdsFor(db, locationId),
  ])
  return shapeCounts({ subs, clients, packTxs, products, paidTrialProductIds })
}

/** ← fetchMrr(db, locationId). */
async function mrr(db, locationId) {
  if (!locationId) return { success: false, error: 'No location' }
  try {
    return { success: true, data: shapeMrr(await listActiveSubs(db, locationId)) }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/** ← fetchMembershipFlows(db, locationId, months, nowMs, { zone }). Throws on a failed read. */
async function membershipFlows(db, locationId, months = 12, nowMs = Date.now(), { zone = DEFAULT_TZ } = {}) {
  const keys = monthKeys(months, dayStrIn(nowMs, zone))
  const [saleTxs, endedRows] = await Promise.all([
    listSubInitialTransactions(db, locationId),
    listEndedMemberships(db, locationId),
  ])
  return shapeFlows({ saleTxs, endedRows, keys, zone })
}

/** ← fetchGrowth(db, locationId, now): the same two 28-day windows. */
async function growth(db, locationId, now = new Date()) {
  if (!locationId) return { success: false, error: 'No location' }
  const { startIso, prevStartIso } = windowBounds(now)
  const startMs = Date.parse(startIso)
  const prevStartMs = Date.parse(prevStartIso)
  const endMs = now.getTime()

  const countEnded = (fromIso, toIso) => {
    let q = db
      .from('contact_studios')
      .select('contact_id', { count: 'exact', head: true })
      .eq('location_id', locationId)
      .eq('membership_status', 'ended')
      .gte('membership_ended_at', fromIso)
    if (toIso) q = q.lt('membership_ended_at', toIso)
    return q
  }

  try {
    const [saleTxs, cancels, prevCancels] = await Promise.all([
      listSubInitialTransactions(db, locationId),
      countEnded(startIso),
      countEnded(prevStartIso, startIso),
    ])
    const err = cancels.error || prevCancels.error
    if (err) return { success: false, error: err.message }

    let starts = 0
    let prevStarts = 0
    for (const t of firstSales(saleTxs)) {
      const at = Date.parse(t.remote_created_at)
      if (at >= startMs && at <= endMs) starts += 1
      else if (at >= prevStartMs && at < startMs) prevStarts += 1
    }
    const recurringCancels = cancels.count || 0
    const net = starts - recurringCancels
    const prevNet = prevStarts - (prevCancels.count || 0)
    return {
      success: true,
      data: {
        windowDays: WINDOW_DAYS,
        recurringStarts: starts,
        recurringCancels,
        netRecurring: net,
        netRecurringDelta: cancelsComparable(prevStartIso) ? windowDelta(net, prevNet) : null,
      },
    }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/** ← fetchEngagement(db, locationId). */
async function engagement(db, locationId) {
  if (!locationId) return { success: false, error: 'No location' }
  try {
    const [subs, clients] = await Promise.all([
      listActiveSubs(db, locationId),
      listClientsAttendance(db, locationId),
    ])
    return { success: true, data: computeEngagement(engagementRows({ subs, clients })) }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/**
 * ← fetchRevenueMTD(db, locationId, now, zone). The same two windows: this
 * month from the studio's 1st 00:00, against last month's 1st up to the same
 * day-of-month (clamped to last month's length), as half-open UTC ranges.
 */
async function revenueMtd(db, locationId, now = new Date(), zone = DEFAULT_TZ) {
  if (!locationId) return { success: false, error: 'No location' }
  const nowMs = now.getTime()
  const [y, m, d] = dateKeyIn(nowMs, zone).split('-').map(Number)
  const monthStartIso = new Date(monthStartMsIn(nowMs, zone)).toISOString()
  const prevY = m === 1 ? y - 1 : y
  const prevM = m === 1 ? 12 : m - 1
  const daysInPrev = new Date(Date.UTC(y, m - 1, 0)).getUTCDate()
  const pad = (n) => String(n).padStart(2, '0')
  const prevRange = dayRangeMsIn(
    `${prevY}-${pad(prevM)}-01`,
    `${prevY}-${pad(prevM)}-${pad(Math.min(d, daysInPrev))}`,
    zone,
  )
  try {
    const [current, previous] = await Promise.all([
      listTransactionAmounts(db, locationId, monthStartIso),
      listTransactionAmounts(db, locationId, new Date(prevRange.startMs).toISOString(), new Date(prevRange.endMs).toISOString()),
    ])
    return { success: true, data: shapeRevenue({ current, previous }) }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/**
 * Who is behind on payment at `locationId` (see shapePastDue): one row per
 * (member, subscription) with a surviving open invoice or a live past-due
 * subscription. `contactIds` narrows to those contacts (an empty list is an
 * empty answer with no query; a non-array is refused rather than widened to
 * the whole studio). Reads no `contacts`.
 */
async function pastDue(db, locationId, { contactIds } = {}) {
  if (!locationId) return { success: false, error: 'No location' }
  if (contactIds != null && !Array.isArray(contactIds)) return { success: false, error: 'contactIds must be an array' }
  const ids = contactIds == null ? null : cleanIds(contactIds)
  if (ids && ids.length === 0) return { success: true, data: [] }
  try {
    const { pastDue: rows } = await loadBilling(db, locationId, ids)
    return { success: true, data: rows }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/**
 * The payments picture for a contact (or a merged set of contacts) at one
 * studio: fresh subscriptions, the newest `limit` transactions and fresh
 * invoices, and EVERY past-due row (`pastDues`, one per member and subscription,
 * earliest `since` first; `[]` when nothing is owed). There is no single-row
 * `pastDue`: a member with two overdue subscriptions must not lose the second.
 * `contactIds` must be an array (a non-array is refused, as pastDue does);
 * `limit` is clamped to 1000, the page cap a single capped read can honour.
 */
// ISO 4217 codes arrive lowercase ('eur') from un1t.online; formatMoney wants
// the upper-case code, as pastDue already returns via shapePastDue.
const upperCurrency = (c) => (c ? String(c).toUpperCase() : null)

async function paymentsFor(db, locationId, contactIds, { limit = DEFAULT_PAYMENTS_LIMIT } = {}) {
  if (!locationId) return { success: false, error: 'No location' }
  if (!Array.isArray(contactIds)) return { success: false, error: 'contactIds must be an array' }
  const ids = cleanIds(contactIds)
  if (ids.length === 0) {
    return { success: true, data: { subscriptions: [], transactions: [], invoices: [], pastDues: [] } }
  }
  const n = Number.isFinite(Number(limit)) && Number(limit) >= 1
    ? Math.min(Math.floor(Number(limit)), MAX_PAYMENTS_LIMIT)
    : DEFAULT_PAYMENTS_LIMIT
  try {
    const [billing, txRows] = await Promise.all([
      loadBilling(db, locationId, ids),
      listNewestTransactions(db, locationId, ids, n),
    ])
    return {
      success: true,
      data: {
        subscriptions: billing.subs.map((s) => ({
          productTitle: s.product_title ?? null,
          status: s.status ?? null,
          priceCents: s.price_cents ?? null,
          currency: upperCurrency(s.currency),
          interval: glofoxInterval(s.billing_interval, s.billing_interval_count),
          periodEnd: s.current_period_end ?? null,
          cancelAtPeriodEnd: s.cancel_at_period_end === true,
          pausedUntil: s.paused_until ?? null,
          pastDueAt: s.past_due_at ?? null,
        })),
        transactions: txRows.map((t) => ({
          at: t.remote_created_at ?? null,
          productTitle: t.product_title ?? null,
          type: t.type ?? null,
          amountCents: t.amount_cents ?? null,
          currency: upperCurrency(t.currency),
          refunded: t.refunded === true,
        })),
        invoices: [...billing.invoices]
          .sort((a, b) => newestFirst(a.remote_created_at, b.remote_created_at))
          .slice(0, n)
          .map((i) => ({
            at: i.remote_created_at ?? null,
            status: normaliseUn1tInvoiceStatus(i.status),
            rawStatus: i.status ?? null,
            amountCents: i.amount_cents ?? null,
            currency: upperCurrency(i.currency),
          })),
        pastDues: billing.pastDue,
      },
    }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

// The newest `limit` transactions across the contacts: each key chunk returns
// its own newest `limit` (one capped page, no pagination needed), then the
// union is cut again. Transactions are history, so they are not freshness-gated.
async function listNewestTransactions(db, loc, contactIds, limit) {
  const out = []
  for (let i = 0; i < contactIds.length; i += KEY_CHUNK) {
    const { data, error } = await db
      .from('un1t_transactions')
      .select(TX_COLS)
      .eq('location_id', loc)
      .in('contact_id', contactIds.slice(i, i + KEY_CHUNK))
      .order('remote_created_at', { ascending: false, nullsFirst: false })
      .range(0, limit - 1)
    if (error) throw new Error(error.message || String(error))
    out.push(...(data || []))
  }
  return out.sort((a, b) => newestFirst(a.remote_created_at, b.remote_created_at)).slice(0, limit)
}

// ---------------------------------------------------------------------------
// HATCHPIPE.2 — the pipeline inputs and trial eligibility (spec A §6.2).
// Both load one studio's un1t_* rows and hand them to the pure shapers in
// un1t-online-shape.js. Both also read the CRM's own write ledger for the trials
// it granted (listLedgerTrials, UN1TWRITE.9), because the mirror lags a grant by
// up to a sync cycle: eligibility counts every trial row that is done, sent or
// unknown (an attempt in flight or in doubt is a trial used); the board counts
// only done ones. A failed ledger read is a failed read, never "no trial".
// ---------------------------------------------------------------------------
// FIRSTPULL.1 — crm_written_at and first_seen_at date an account the CRM has
// just made, until a pull brings un1t.online's own date (signedUpAt).
const CLIENT_COLS = 'un1t_user_id, contact_id, credit_balance, credit_unlimited, last_attended_at, remote_created_at, crm_written_at, first_seen_at'
const PIPE_SUB_COLS = 'un1t_user_id, contact_id, status, paused_at, remote_created_at'
const ELIGIBILITY_SUB_COLS = 'un1t_id, un1t_user_id, contact_id, status'
const PIPE_TX_COLS = 'un1t_id, un1t_user_id, contact_id, product_id, product_type, type, amount_cents, refunded, remote_created_at'
// TRIALDONE.2 — expire_credits_in_days (from raw, as text) dates the trial's expiry.
const PRODUCT_COLS = 'un1t_id, type, price_cents, credits_per_period, title, expire_credits_in_days:raw->>expire_credits_in_days'
// PROMOCREDITS.1 — a granted free promo: who, how many credits, when, and until when.
const PROMO_GRANT_COLS = 'id, un1t_user_id, contact_id, credits, created_at, expires_at'
const BOOKING_COLS = 'un1t_user_id, contact_id, event_id, status, source, credit_charged, external_member_ref, remote_created_at'
// TRIALDONE.2 — ends_at (mig 726) dates "the 3rd class ended" for the outreach.
const EVENT_COLS = 'un1t_id, starts_at, ends_at'
// TRIALREGRANT.1 — trialEligibility's re-grant inputs.
const REGRANT_BOOKING_COLS = 'un1t_id, un1t_user_id, contact_id, status'
const REGRANT_CLIENT_COLS = 'un1t_user_id, credit_balance, credit_unlimited'
// Exactly these seven: no Glofox column is read (membership and the pipeline
// are separate per studio; only the contact is shared). HATCH39 added
// created_at: a form-only enquiry's New Leads clock starts at the later of its
// creation and its latest public-form touch.
const PIPE_CONTACT_COLS = 'id, name, email, location_id, pipeline_dismissed_at, last_lead_source_at, created_at'
// HATCH39 — the studio's own contacts read for form-only enquiries is bounded
// like the contacts path (pipeline-reclassify.js HARD_LIMIT); the cap is logged.
const HOME_CONTACTS_CAP = 20_000
// OPENCARD.1 — every client row at the studio, with the stamp of the pull that
// last returned it.
const PIPE_ALL_CLIENT_COLS = `${CLIENT_COLS}, synced_at`
// OPENCARD.1 — a card holder's own pointer to their un1t.online user.
const CONTACT_POINTER_COLS = 'id, un1t_user_id'
/**
 * OPENCARD.1 — how long an account must have been missing from the COMPLETED
 * pulls before the board calls it gone. Freshness (freshCutoff) is "within ten
 * minutes of the studio's clock for the table": the right test for "is this
 * row current", and the wrong one for "has this account been deleted". A row
 * stops being fresh the moment ONE completed pull misses it (a short list from
 * un1t.online, or a deletion too new to be sure of), and by the clock every
 * row looks old for as long as the sync is down. Until FRESHCLOCK.1 a client
 * row also looked stale while a sync was half-written, after a sync that
 * failed part-way, and whenever the CRM itself had created an account since
 * the last pull (mirrorCreate stamps its row with the CRM's clock, ahead of
 * every row that pull returned). So "gone" is read off the sync's own run log
 * (dayAgoPullMs), never off a clock or a stamp.
 */
export const GONE_ACCOUNT_AFTER_MS = 24 * 60 * 60 * 1000

const stampMs = (v) => {
  const n = Date.parse(v)
  return Number.isFinite(n) ? n : null
}

/**
 * OPENCARD.1 — the start of "the day-ago pull": the newest COMPLETED sync run
 * here (un1t_sync_runs, status 'ok') that began more than GONE_ACCOUNT_AFTER_MS
 * before the latest completed one. null when there is none (no completed run
 * on record, or less than a day of them).
 *
 * A run stamps every client row it returns with its own start, and a row is
 * never stamped backwards. So a row stamped BEFORE the day-ago pull was not
 * returned by it, nor by any run since, through a completed pull a day later:
 * missing from the completed pulls for a day. A run still writing, or one that
 * failed part-way, is not a completed pull and moves nothing here; if the sync
 * stops, both runs stand still and nobody becomes gone. Throws on a failed
 * read (unreadable is never "not gone": the caller's catch fails the pass).
 */
async function dayAgoPullMs(db, locationId) {
  const completed = () => db.from('un1t_sync_runs').select('started_at').eq('location_id', locationId).eq('status', 'ok')
  const { data: latest, error: latestErr } = await completed().order('started_at', { ascending: false }).range(0, 0)
  if (latestErr) throw new Error(latestErr.message)
  const latestMs = stampMs(latest?.[0]?.started_at)
  if (latestMs == null) return null
  const { data: older, error: olderErr } = await completed()
    .lt('started_at', new Date(latestMs - GONE_ACCOUNT_AFTER_MS).toISOString())
    .order('started_at', { ascending: false })
    .range(0, 0)
  if (olderErr) throw new Error(olderErr.message)
  return stampMs(older?.[0]?.started_at)
}

/** Every row of one un1t table at a studio, paginated (not freshness-gated). */
const listAtStudio = (db, loc, table, cols) => selectAll((from, to) => db
  .from(table)
  .select(cols)
  .eq('location_id', loc)
  .order('id', { ascending: true })
  .range(from, to), { pageSize: PAGE })

// listLedgerTrials: ids per .in() chunk. The ids are un1t user ids / contact uuids
// (short), so 150 keeps the request line short; the match set is paged per chunk.
const LEDGER_ID_CHUNK = 150
const LEDGER_TRIAL_STAGES = Object.freeze(['done', 'sent', 'unknown'])
const LEDGER_TRIAL_COLS = 'id, un1t_user_id, contact_id, target, stage, created_at'
// TRIALREGRANT.1 — the ledger ops listLedgerTrials may read.
const LEDGER_TRIAL_OPS = Object.freeze(['trial', 'trial_regrant'])

/**
 * The trials the CRM itself granted (or is granting) at a studio, from the
 * write ledger (un1t_write_events, op 'trial'):
 * `byUser: Map<un1tUserId, Array<{ at, product_id, stage }>>` and
 * `byContact: Map<contactId, Array<{ at, product_id, stage }>>`, where `at` is
 * the row's created_at and `product_id` its target. Both methods count (the €0
 * charge and the free checkout). A shaper reads `{ at, product_id }`.
 *
 * A row is found by its un1t user AND/OR its contact: an account the CRM just
 * created is not in `un1t_clients` until the next sync, so its trial row is
 * reachable only through the contact the ledger stamped on it. A row with both
 * keys is ONE entry object in both maps (callers de-duplicate by identity).
 *
 * `op` (default 'trial') is the ledger op: 'trial', or 'trial_regrant' for the
 * credit re-grants (TRIALREGRANT.1; their target is null, so product_id is too).
 * `stages` (default done, sent, unknown) picks which rows. `un1tUserIds` and
 * `contactIds`, when either is given, narrow to rows matching either list (an
 * empty list matches nothing; with both empty there is no query; a non-array is
 * refused rather than widened to the whole studio). With neither, every trial
 * row at the studio.
 *
 * Never throws and never answers an empty map for a failed read:
 * `{ ok:false, error }`, and the caller must fail with it.
 */
export async function listLedgerTrials(db, locationId, { op = 'trial', stages = LEDGER_TRIAL_STAGES, un1tUserIds, contactIds } = {}) {
  if (!locationId) return { ok: false, error: 'No location' }
  if (!LEDGER_TRIAL_OPS.includes(op)) return { ok: false, error: `op must be one of ${LEDGER_TRIAL_OPS.join(', ')}` }
  if (!Array.isArray(stages)) return { ok: false, error: 'stages must be an array' }
  if (un1tUserIds != null && !Array.isArray(un1tUserIds)) return { ok: false, error: 'un1tUserIds must be an array' }
  if (contactIds != null && !Array.isArray(contactIds)) return { ok: false, error: 'contactIds must be an array' }
  const byUser = new Map()
  const byContact = new Map()
  const scoped = un1tUserIds != null || contactIds != null
  const userKeys = cleanIds(un1tUserIds ?? [])
  const contactKeys = cleanIds(contactIds ?? [])
  if (scoped && userKeys.length === 0 && contactKeys.length === 0) return { ok: true, byUser, byContact }
  try {
    // created_at alone is not unique (two trials can share a stamp), and a page
    // boundary inside a tie would double-count or skip a row: id breaks the tie.
    const page = (q, from, to) => q
      .eq('location_id', locationId)
      .eq('op', op)
      .in('stage', stages)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
    const byKeys = (column, keys) => selectAllByKeys(
      keys,
      (chunk, from, to) => page(db.from('un1t_write_events').select(LEDGER_TRIAL_COLS).in(column, chunk), from, to),
      { chunkSize: LEDGER_ID_CHUNK, pageSize: PAGE },
    )
    const lists = scoped
      ? await Promise.all([byKeys('un1t_user_id', userKeys), byKeys('contact_id', contactKeys)])
      : [await selectAll((from, to) => page(db.from('un1t_write_events').select(LEDGER_TRIAL_COLS), from, to), { pageSize: PAGE })]
    const seen = new Map() // ledger id → the one entry object
    const file = (map, key, entry) => {
      if (key == null) return
      if (!map.has(key)) map.set(key, [])
      if (!map.get(key).includes(entry)) map.get(key).push(entry)
    }
    for (const r of lists.flat()) {
      if (!seen.has(r.id)) seen.set(r.id, { at: r.created_at ?? null, product_id: r.target ?? null, stage: r.stage })
      const entry = seen.get(r.id)
      file(byUser, r.un1t_user_id, entry)
      file(byContact, r.contact_id, entry)
    }
    return { ok: true, byUser, byContact }
  } catch (e) {
    return { ok: false, error: errMessage(e) }
  }
}

/** listLedgerTrials, but a failed read throws so the caller's catch answers { success:false }. */
async function ledgerTrialsOrThrow(db, locationId, opts) {
  const out = await listLedgerTrials(db, locationId, opts)
  if (!out.ok) throw new Error(out.error)
  return out
}

/** The ledger entries for these users and contacts, each ledger row once. */
const ledgerEntriesFor = (ledger, userIds, contactIds) => [...new Set([
  ...userIds.flatMap((id) => ledger.byUser.get(id) ?? []),
  ...contactIds.flatMap((id) => ledger.byContact.get(id) ?? []),
])]

const productsMap = (rows) => new Map(rows.map((p) => [p.un1t_id, p]))

/** Group rows into Map<key, row[]>; rows with no key are dropped. */
function groupBy(rows, keyOf) {
  const out = new Map()
  for (const r of rows) {
    const k = keyOf(r)
    if (k == null) continue
    if (!out.has(k)) out.set(k, [])
    out.get(k).push(r)
  }
  return out
}

/**
 * FIRSTPULL.1 — when an account was made. un1t.online's own date
 * (remote_created_at) whenever a pull has brought it. A row the CRM wrote that
 * no pull has dated yet (an account the CRM has just made, or just found by
 * email and linked: mirrorCreate knows only the id) is dated from the moment
 * the CRM wrote it: first_seen_at, which the database stamps once as the row
 * goes in. Never crm_written_at, which every later CRM write moves. Without it
 * a pass in those minutes put someone who had signed up minutes earlier in
 * Dormant, and they stayed there until a pass after the next sync.
 */
const signedUpAt = (c) => c.remote_created_at ?? (c.crm_written_at != null ? (c.first_seen_at ?? null) : null)

/** One person's classifier `client` from all of their un1t accounts at the studio. */
function mergeClients(rows) {
  const clients = rows.map((c) => ({ ...c, remote_created_at: signedUpAt(c) }))
  if (clients.length === 1) return clients[0]
  const balances = clients.map((c) => c.credit_balance).filter((v) => v != null)
  const pick = (key, better) => clients.map((c) => c[key]).filter((v) => Number.isFinite(Date.parse(v)))
    .reduce((best, v) => (best == null || better(Date.parse(v), Date.parse(best)) ? v : best), null)
  return {
    ...clients[0],
    credit_balance: balances.length ? balances.reduce((sum, v) => sum + Number(v), 0) : null,
    credit_unlimited: clients.some((c) => c.credit_unlimited === true),
    last_attended_at: pick('last_attended_at', (a, b) => a > b),
    // the first account is when the person joined; a later duplicate does not make them new
    remote_created_at: pick('remote_created_at', (a, b) => a < b),
  }
}

/**
 * Everything the pipeline board needs for one un1t.online studio: the people
 * (fresh un1t_clients linked to a contact) and one classifier snapshot each.
 * `unlinked` counts the fresh clients with no contact; `skipped_no_contact`
 * the linked ones whose contacts row could not be read (logged once, ids never
 * named). A booking, transaction or subscription belongs to a person by its
 * `un1t_user_id`, else by its `contact_id`. If several clients link to one
 * contact they are ONE person: one snapshot over the union of their rows
 * (credits summed, unlimited if any, latest attendance, earliest sign-up).
 * An account the CRM has just made is signed up when the CRM made it, until a
 * pull dates it (FIRSTPULL.1, signedUpAt).
 *
 * OPENCARD.1 — `cardHolders` is the board pass's own list of who holds an open
 * card on a board it reads here (running or held): a Map of contact id → when
 * their newest such card was opened. A holder who is on neither list above (not linked to a
 * fresh client, not a form-only enquiry) is answered too, or the pass would
 * read their card and skip it for ever:
 *   - an account here that has been missing from the completed pulls for a
 *     day (GONE_ACCOUNT_AFTER_MS, dayAgoPullMs: gone from un1t.online): shaped
 *     from that account's last mirrored rows, exactly as a live one is, so what
 *     the board knew still stands and time and the Cold button move the card
 *     again;
 *   - no account here at all (a contact filed at another studio whose card the
 *     website form opened, or this studio's own contact with no public-form
 *     touch): an enquiry from the contact row, dated from the card
 *     (shapeFormOnlySnapshot's cardOpenedAt).
 * `card_only` counts them, and `account_gone` (a Set of contact ids) names the
 * first kind: un1t.online no longer tells the CRM what those people do, so the
 * pass places their card and starts no follow-up from its moves.
 *
 * Both are inferences from the mirror, and the mirror can be wrong for a
 * moment, so a holder it cannot be SURE about is left exactly as the pass left
 * them before, and named in `card_waiting` (a Set) so the pass does not count
 * their card as unreadable:
 *   - an account missing from the latest pull, but not yet from a day of
 *     completed pulls;
 *   - a holder whose own pointer (contacts.un1t_user_id) names a client row
 *     here that is not linked to them: when its contact lookup fails, the
 *     sync keeps the link the row held (KEEPLINK.1), but a row with none to
 *     keep is written with no contact for that pull, and a member must never
 *     be read as a new enquiry, or judged from an older dead account, because
 *     of it.
 * Nobody is answered because of a card they do not hold, and a caller that
 * passes no cardHolders (the trial-done runner, the board's date restamp) gets
 * the answer it always had. Anything but a Map is refused: read as "nobody
 * holds a card" it would bring the silent skip back.
 */
async function pipelineInputs(db, locationId, { now = Date.now(), cardHolders = null } = {}) {
  if (!locationId) return { success: false, error: 'No location' }
  if (cardHolders != null && !(cardHolders instanceof Map)) return { success: false, error: 'cardHolders must be a Map' }
  const cardOpenedAt = cardHolders ?? new Map()
  try {
    const clients = await listFresh(db, locationId, 'un1t_clients', CLIENT_COLS)
    const linked = clients.filter((c) => c.contact_id != null)
    const unlinked = clients.length - linked.length

    // HATCH39 — the studio's paid-trial products (a €39 purchase is a claim,
    // never a pack) and every HOME contact of the studio: those with no client
    // row are form-only enquiries, placed from the contact row alone. Both are
    // inputs: a failed read fails the pass (the throw lands in the catch).
    const [paidTrialProductIds, homeContacts, anyClientRows] = await Promise.all([
      paidTrialProductIdsFor(db, locationId),
      selectAll((from, to) => db
        .from('contacts')
        .select(PIPE_CONTACT_COLS)
        .eq('location_id', locationId)
        .order('id', { ascending: true })
        .range(from, to), { pageSize: PAGE, hardCap: HOME_CONTACTS_CAP }),
      // Every client row at the studio, fresh or stale: a contact with ANY
      // account is not a form-only enquiry (a stale account is still an account).
      // OPENCARD.1 — with the client columns and the stamp of the pull that
      // last returned each row, so a card holder's gone account can be told
      // from a lagging one and shaped from its own row.
      listAtStudio(db, locationId, 'un1t_clients', PIPE_ALL_CLIENT_COLS),
    ])
    if (homeContacts.length >= HOME_CONTACTS_CAP) logWarn('un1t-pipeline', 'home contacts read hit its cap', { locationId, cap: HOME_CONTACTS_CAP })
    const hasAccount = new Set(anyClientRows.map((c) => c.contact_id).filter((id) => id != null))

    // OPENCARD.1 — the card holders on neither list. `cardWaiting` collects
    // the ones the mirror cannot be sure about: left as they are this pass.
    const cardWaiting = new Set()
    const liveContactIds = new Set(linked.map((c) => c.contact_id))
    // Holders with client rows linked to them, none of them fresh.
    const staleRowsBy = groupBy(
      anyClientRows.filter((c) => c.contact_id != null && cardOpenedAt.has(c.contact_id) && !liveContactIds.has(c.contact_id)),
      (c) => c.contact_id,
    )
    // Holders no client row links to, who are not already a form-only enquiry.
    const homeById = new Map(homeContacts.filter((c) => c?.id).map((c) => [c.id, c]))
    const unlinkedHolderIds = cleanIds([...cardOpenedAt.keys()])
      .filter((id) => !hasAccount.has(id) && homeById.get(id)?.last_lead_source_at == null)
    // Both are judged from the rows linked to them, and a link can be missing
    // for a pull (see the note above the function). The contact's own pointer
    // still names the account: a holder whose pointer names a client row here
    // that is NOT linked to them has an account this pass cannot see, and waits.
    const judgedIds = [...staleRowsBy.keys(), ...unlinkedHolderIds]
    const clientUserIds = new Set(anyClientRows.map((c) => String(c.un1t_user_id)))
    const pointers = judgedIds.length === 0 ? [] : await selectAllByKeys(
      judgedIds,
      (keys, from, to) => db.from('contacts').select(CONTACT_POINTER_COLS).in('id', keys).order('id', { ascending: true }).range(from, to),
      { chunkSize: KEY_CHUNK, pageSize: PAGE },
    )
    for (const c of pointers) {
      if (!c?.id || c.un1t_user_id == null) continue
      const pointer = String(c.un1t_user_id)
      const linkedToThem = (staleRowsBy.get(c.id) ?? []).some((r) => String(r.un1t_user_id) === pointer)
      if (clientUserIds.has(pointer) && !linkedToThem) cardWaiting.add(c.id)
    }
    // `gone`: the client rows of a holder whose EVERY account here has been
    // missing from the completed pulls for a day. They are shaped with the
    // fresh ones below. A holder whose rows are merely not fresh waits. The
    // run log is read only when there is such a holder to judge.
    const toJudge = [...staleRowsBy].filter(([contactId]) => !cardWaiting.has(contactId))
    const dayAgoMs = toJudge.length === 0 ? null : await dayAgoPullMs(db, locationId)
    const gone = []
    for (const [contactId, rows] of toJudge) {
      const isGone = dayAgoMs != null && rows.every((r) => {
        const stamped = stampMs(r.synced_at)
        return stamped != null && stamped < dayAgoMs
      })
      if (isGone) gone.push(...rows)
      else cardWaiting.add(contactId)
    }
    const accounts = gone.length > 0 ? [...linked, ...gone] : linked
    // `cardOnlyIds`: the holders with no account here. `awayIds` are the ones
    // this studio's own contacts read did not return (filed at another studio,
    // or past its cap): read by id.
    const cardOnlyIds = unlinkedHolderIds.filter((id) => !cardWaiting.has(id))
    const awayIds = cardOnlyIds.filter((id) => !homeById.has(id))

    // One enquiry (a person with no account here), from the contact row alone.
    const enquiryOf = (contact, studioDismissedAt, openedAt = null) => {
      const snapshot = shapeFormOnlySnapshot({ contact, locationId, studioDismissedAt, cardOpenedAt: openedAt })
      return {
        row: { id: contact.id, name: contact.name ?? null, email: contact.email ?? null, location_id: contact.location_id ?? null },
        snapshot,
        evidence: {
          client_created_at: snapshot.joined_at,
          attended_starts: [],
          attended_ends: [],
          member_since: null,
          classpass_since: null,
          gympass_since: null,
          membership_ended_at: null,
          dismissed_at: snapshot.pipeline_dismissed_at,
          trial_expires_at: null,
        },
      }
    }
    const collect = (entries) => {
      const contacts = []
      const snapshots = new Map()
      const evidence = new Map()
      for (const e of entries) {
        contacts.push(e.row)
        snapshots.set(e.row.id, e.snapshot)
        evidence.set(e.row.id, e.evidence)
      }
      return { contacts, snapshots, evidence }
    }
    const formOnlyOf = (studioDismissalBy) => collect(homeContacts
      // A form-only LEAD needs positive evidence of an enquiry: a public-form
      // touch (last_lead_source_at, stamped by the website lead form and the
      // class funnel). A contact row with no account and no touch (a race
      // signup, a WhatsApp-only chat) is not a lead by existing — the same
      // rule CROSSOVERDEAL.1 applies to a race entry at Stillorgan.
      .filter((contact) => contact?.id && !hasAccount.has(contact.id) && contact.last_lead_source_at != null)
      .map((contact) => enquiryOf(contact, studioDismissalBy.get(contact.id) ?? null)))
    // OPENCARD.1 — the open card is the evidence here, and its opening the
    // date. A holder whose contact row could not be read is left out (there is
    // nobody to place; the pass counts the card it could not place).
    const cardOnlyOf = (studioDismissalBy, awayById) => collect(cardOnlyIds
      .map((id) => [id, homeById.get(id) ?? awayById.get(id)])
      .filter(([, contact]) => contact?.id)
      .map(([id, contact]) => enquiryOf(contact, studioDismissalBy.get(id) ?? null, cardOpenedAt.get(id) ?? null)))

    const readStudioDismissals = () => selectAll((from, to) => db
      .from('contact_pipeline_dismissals')
      .select('contact_id, dismissed_at')
      .eq('location_id', locationId)
      .order('contact_id', { ascending: true })
      .range(from, to), { pageSize: PAGE })
    const readContactsById = (ids) => selectAllByKeys(
      ids,
      (keys, from, to) => db.from('contacts').select(PIPE_CONTACT_COLS).in('id', keys).order('id', { ascending: true }).range(from, to),
      { chunkSize: KEY_CHUNK, pageSize: PAGE },
    )

    // Nobody with an account to place: the people are the enquiries alone, and
    // none of the un1t tables (or the ledger) is read. OPENCARD.1 — a card
    // holder filed at another studio needs their contact row and this studio's
    // own Cold rows; with none, the reads are exactly the ones made before.
    if (accounts.length === 0) {
      const [studioDismissals, awayRows] = awayIds.length === 0
        ? [[], []]
        : await Promise.all([readStudioDismissals(), readContactsById(awayIds)])
      const studioDismissalBy = new Map(studioDismissals.map((d) => [d.contact_id, d.dismissed_at]))
      const formOnly = formOnlyOf(studioDismissalBy)
      const cardOnly = cardOnlyOf(studioDismissalBy, new Map(awayRows.map((c) => [c.id, c])))
      return {
        success: true,
        data: {
          contacts: [...formOnly.contacts, ...cardOnly.contacts],
          snapshots: new Map([...formOnly.snapshots, ...cardOnly.snapshots]),
          evidence: new Map([...formOnly.evidence, ...cardOnly.evidence]),
          unlinked,
          skipped_no_contact: 0,
          form_only: formOnly.contacts.length,
          card_only: cardOnly.contacts.length,
          account_gone: new Set(),
          card_waiting: cardWaiting,
        },
      }
    }

    const [subs, txs, products, bookings, events, memberships, contactRows, ledger, studioDismissals, promoClaims] = await Promise.all([
      listFresh(db, locationId, 'un1t_subscriptions', PIPE_SUB_COLS),
      listAtStudio(db, locationId, 'un1t_transactions', PIPE_TX_COLS),
      listAtStudio(db, locationId, 'un1t_products', PRODUCT_COLS),
      listAtStudio(db, locationId, 'un1t_bookings', BOOKING_COLS),
      listAtStudio(db, locationId, 'un1t_events', EVENT_COLS),
      selectAll((from, to) => db
        .from('contact_studios')
        .select(MEMBERSHIP_FACT_READ_COLS)
        .eq('location_id', locationId)
        .in('membership_status', ['active', 'ended'])
        .order('contact_id', { ascending: true })
        .range(from, to), { pageSize: PAGE }).then(membershipRowsFromStudioRows),
      // OPENCARD.1 — everyone with an account here, live or gone, and the card
      // holders filed at another studio: one read by id.
      readContactsById(cleanIds([...accounts.map((c) => c.contact_id), ...awayIds])),
      // The board counts a trial only once it is done: a sent or unknown row is
      // not yet a trial the person has (eligibility is the stricter read).
      ledgerTrialsOrThrow(db, locationId, { stages: ['done'] }),
      // HATCHCOLD.2 — Cold pressed on THIS board for contacts whose home is
      // another studio (mig 777). A failed read fails the pass, like every
      // read above: the board is never placed on a missing input.
      readStudioDismissals(),
      // PROMOCREDITS.1 — the free promo grants (Open Week, a /corp promo): their
      // credits sit on the same balance as a paid pack's and are never paid.
      selectAll((from, to) => db
        .from('corp_promo_claims')
        .select(PROMO_GRANT_COLS)
        .eq('location_id', locationId)
        .eq('platform', 'un1t_online')
        .eq('status', 'granted')
        .order('id', { ascending: true })
        .range(from, to), { pageSize: PAGE }),
    ])

    // OPENCARD.1 — a card holder's gone account is one of the accounts here:
    // its bookings and payments are filed under its un1t user like a live one's.
    const clientsByContact = groupBy(accounts, (c) => c.contact_id)
    const contactOfUser = new Map(accounts.map((c) => [c.un1t_user_id, c.contact_id]))
    // a row's person: its un1t user's contact, else its own contact_id
    const owner = (r) => (r.un1t_user_id != null ? contactOfUser.get(r.un1t_user_id) : null) ?? r.contact_id ?? null

    const eventsById = new Map(events.map((e) => [e.un1t_id, e]))
    const subsBy = groupBy(subs, owner)
    const txsBy = groupBy(txs, owner)
    const bookingsBy = groupBy(
      bookings.map((b) => ({
        ...b,
        starts_at: eventsById.get(b.event_id)?.starts_at ?? null,
        ends_at: eventsById.get(b.event_id)?.ends_at ?? null,
      })),
      owner,
    )
    const membershipsBy = groupBy(memberships, (m) => m.contact_id)
    const promoGrantsBy = groupBy(promoClaims, owner)
    const productsById = productsMap(products)
    const contactById = new Map(contactRows.map((c) => [c.id, c]))
    const studioDismissalBy = new Map(studioDismissals.map((d) => [d.contact_id, d.dismissed_at]))

    const contacts = []
    const snapshots = new Map()
    const evidence = new Map()
    let skipped = 0
    const accountGone = new Set() // OPENCARD.1: the people answered from an account the latest pull did not return
    for (const [contactId, theirClients] of clientsByContact) {
      const contact = contactById.get(contactId)
      if (!contact) { skipped += theirClients.length; continue }
      if (!liveContactIds.has(contactId)) accountGone.add(contactId)
      contacts.push({ id: contact.id, name: contact.name ?? null, email: contact.email ?? null, location_id: contact.location_id ?? null })
      const rows = {
        client: mergeClients(theirClients),
        contact,
        locationId,
        studioDismissedAt: studioDismissalBy.get(contactId) ?? null,
        freshSubs: subsBy.get(contactId) ?? [],
        transactions: txsBy.get(contactId) ?? [],
        productsById,
        bookings: bookingsBy.get(contactId) ?? [],
        memberships: membershipsBy.get(contactId) ?? [],
        ledgerTrials: ledgerEntriesFor(ledger, theirClients.map((c) => c.un1t_user_id), [contactId]),
        promoGrants: (promoGrantsBy.get(contactId) ?? []).map((g) => ({ at: g.created_at ?? null, credits: g.credits, expiresAt: g.expires_at ?? null })),
        paidTrialProductIds,
        now,
      }
      const snapshot = shapePipelineSnapshot(rows)
      snapshots.set(contact.id, snapshot)
      // HATCHPIPE.5 — what the board's real dates are read from (un1t-pipeline-dates.js).
      evidence.set(contact.id, shapePipelineDateEvidence({ ...rows, snapshot }))
    }

    // HATCH39 — form-only enquiries: the studio's own contacts with no client
    // row (the people the retired Waitlist board used to hold). A lead from
    // the contact row alone, dated at the enquiry; the moment a client row
    // links them, the loop above owns them instead.
    const formOnly = formOnlyOf(studioDismissalBy)
    // OPENCARD.1 — and the card holders with no client row who are not one of
    // those: an enquiry too, dated from their card.
    const cardOnly = cardOnlyOf(studioDismissalBy, contactById)
    for (const more of [formOnly, cardOnly]) {
      contacts.push(...more.contacts)
      for (const [id, snapshot] of more.snapshots) snapshots.set(id, snapshot)
      for (const [id, ev] of more.evidence) evidence.set(id, ev)
    }
    if (skipped > 0) logWarn('un1t-pipeline', 'client contact missing', { locationId, count: skipped })
    return {
      success: true,
      data: {
        contacts, snapshots, evidence, unlinked, skipped_no_contact: skipped,
        form_only: formOnly.contacts.length,
        card_only: accountGone.size + cardOnly.contacts.length,
        account_gone: accountGone,
        card_waiting: cardWaiting,
      },
    }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/**
 * PIPEEXCL.1 — this studio's ACTIVE members, as contact ids, for another
 * studio's acquisition board (src/lib/pipeline-other-studio-members.js).
 * Active = a FRESH subscription here in MEMBER_STATUSES (active, past_due: the
 * statuses membershipCounts counts; trialing, paused and ended are not). The
 * subscription's person is its un1t user's contact (a fresh un1t_clients row
 * here), else its own contact_id. The membership facts on contact_studios are
 * the sync's mirror of these subscriptions, so they are not read twice.
 * { success, data: { contactIds } } | { success:false, error }.
 */
async function activeMemberContactIds(db, locationId) {
  if (!locationId) return { success: false, error: 'No location' }
  try {
    const [subs, clients] = await Promise.all([
      listFresh(db, locationId, 'un1t_subscriptions', 'un1t_user_id, contact_id, status'),
      listFresh(db, locationId, 'un1t_clients', 'un1t_user_id, contact_id'),
    ])
    const contactOfUser = new Map(clients.filter((c) => c.contact_id != null).map((c) => [c.un1t_user_id, c.contact_id]))
    const ids = new Set()
    for (const s of subs) {
      if (!MEMBER_STATUSES.includes(s.status)) continue
      const id = (s.un1t_user_id != null ? contactOfUser.get(s.un1t_user_id) : null) ?? s.contact_id ?? null
      if (id) ids.add(id)
    }
    return { success: true, data: { contactIds: [...ids] } }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

/** Rows from two reads (by un1t user, by contact), de-duplicated on un1t_id. */
function unionByUn1tId(...lists) {
  const seen = new Set()
  const out = []
  for (const r of lists.flat()) {
    const k = r.un1t_id ?? JSON.stringify(r)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(r)
  }
  return out
}

/**
 * May this person get the free trial at `locationId` (see shapeTrialEligibility)?
 * Needs `un1tUserId` and/or `contactId`. "This person" is every un1t account
 * owned by the contact asked about AND by the contact of the account asked
 * about (their un1t_clients rows: one read for the account's own contact, one
 * for the accounts of those contacts) plus any user id given, AND any row that
 * carries only a contact id, so a trial booked under a second account, or a
 * sync row not yet stamped with a user, still denies.
 * Reads their transactions and subscriptions (history: no freshness window),
 * the studio's full products map, the CRM's own trial rows in `un1t_write_events`
 * (done, sent and unknown, by user id and by contact id; an account the CRM just
 * created is not in un1t_clients until the next sync), and, for a contact, its
 * membership facts on its contact_studios row here, any status. Any
 * failed read is { success:false }: an unreadable history is never eligible.
 *
 * TRIALREGRANT.1 — `data.regrant` (always a boolean) says whether a person who
 * is not eligible ONLY because the trial was used qualifies for the one-off
 * credit re-grant (see shapeTrialRegrant): it also reads their bookings (any
 * booking other than a cancelled one is a use), their accounts' mirrored credits and the
 * ledger's trial_regrant rows (done, sent and unknown, by user id and by
 * contact id). eligible and reasons are unchanged by it.
 */
async function trialEligibility(db, locationId, { un1tUserId, contactId } = {}) {
  if (!locationId) return { success: false, error: 'No location' }
  if (un1tUserId == null && contactId == null) return { success: false, error: 'un1tUserId or contactId is required' }
  try {
    // The contacts this person is: the one asked about, and the contact of the
    // account asked about (its un1t_clients row). A failed read throws: an
    // unreadable identity is never "no other accounts".
    const contactSet = new Set(contactId == null ? [] : [contactId])
    if (un1tUserId != null) {
      const own = await selectAll((from, to) => db
        .from('un1t_clients')
        .select('contact_id')
        .eq('location_id', locationId)
        .eq('un1t_user_id', un1tUserId)
        .order('id', { ascending: true })
        .range(from, to), { pageSize: PAGE })
      for (const c of own) if (c.contact_id != null) contactSet.add(c.contact_id)
    }
    const contactIds = [...contactSet]
    // Every account those contacts own, so a un1tUserId-only call still sees a
    // sibling account's history (and a ledger trial row with a NULL contact_id).
    const userIds = new Set(un1tUserId == null ? [] : [un1tUserId])
    if (contactIds.length > 0) {
      const accounts = await selectAllByKeys(
        contactIds,
        (keys, from, to) => db
          .from('un1t_clients')
          .select('un1t_user_id')
          .eq('location_id', locationId)
          .in('contact_id', keys)
          .order('id', { ascending: true })
          .range(from, to),
        { chunkSize: KEY_CHUNK, pageSize: PAGE },
      )
      for (const a of accounts) if (a.un1t_user_id != null) userIds.add(a.un1t_user_id)
    }
    const users = [...userIds]
    const rowsFor = (table, cols) => Promise.all([
      selectAllByKeys(
        users,
        (keys, from, to) => db.from(table).select(cols).eq('location_id', locationId).in('un1t_user_id', keys).order('id', { ascending: true }).range(from, to),
        { chunkSize: KEY_CHUNK, pageSize: PAGE },
      ),
      // UN1TWRITE.10: every contact this person is, not only the one asked
      // about (a un1tUserId-only call reaches its account's contact too).
      contactIds.length === 0 ? [] : selectAllByKeys(
        contactIds,
        (keys, from, to) => db.from(table).select(cols).eq('location_id', locationId).in('contact_id', keys).order('id', { ascending: true }).range(from, to),
        { chunkSize: KEY_CHUNK, pageSize: PAGE },
      ),
    ]).then((lists) => unionByUn1tId(...lists))

    const [transactions, subscriptions, products, memberships, ledger, bookings, clients, regrants, paidTrialProductIds] = await Promise.all([
      rowsFor('un1t_transactions', PIPE_TX_COLS),
      rowsFor('un1t_subscriptions', ELIGIBILITY_SUB_COLS),
      listAtStudio(db, locationId, 'un1t_products', PRODUCT_COLS),
      contactIds.length === 0 ? [] : selectAllByKeys(
        contactIds,
        (keys, from, to) => db
          .from('contact_studios')
          .select(MEMBERSHIP_FACT_READ_COLS)
          .eq('location_id', locationId)
          .in('contact_id', keys)
          .in('membership_status', ['active', 'ended'])
          .order('contact_id', { ascending: true })
          .range(from, to),
        { chunkSize: KEY_CHUNK, pageSize: PAGE },
      ).then(membershipRowsFromStudioRows),
      // Every ledger trial for these people counts, done, sent or unknown alike.
      ledgerTrialsOrThrow(db, locationId, { un1tUserIds: users, contactIds }),
      // TRIALREGRANT.1: was the trial ever used, do they hold credits, and
      // have they had the one re-grant already?
      rowsFor('un1t_bookings', REGRANT_BOOKING_COLS),
      users.length === 0 ? [] : selectAllByKeys(
        users,
        (keys, from, to) => db.from('un1t_clients').select(REGRANT_CLIENT_COLS).eq('location_id', locationId).in('un1t_user_id', keys).order('id', { ascending: true }).range(from, to),
        { chunkSize: KEY_CHUNK, pageSize: PAGE },
      ),
      ledgerTrialsOrThrow(db, locationId, { op: 'trial_regrant', un1tUserIds: users, contactIds }),
      // HATCH39 — a €39 buyer is ineligible under the true label (paid_trial, not paid_pack).
      paidTrialProductIdsFor(db, locationId),
    ])
    const eligibility = shapeTrialEligibility({
      transactions, subscriptions, memberships, productsById: productsMap(products),
      ledgerTrials: ledgerEntriesFor(ledger, users, contactIds), paidTrialProductIds,
    })
    const regrant = shapeTrialRegrant({
      eligibility, bookings, clients, ledgerRegrants: ledgerEntriesFor(regrants, users, contactIds),
    })
    return { success: true, data: { ...eligibility, regrant } }
  } catch (e) {
    return { success: false, error: errMessage(e) }
  }
}

// ---------------------------------------------------------------------------
// BIZBRIEF.1 — member standing and weekly flows (the weekly business brief
// and the nightly snapshot's paused / behind columns).
// ---------------------------------------------------------------------------
const STANDING_STATUSES = ['active', 'past_due', 'paused']
const memberOf = (s) => (s?.un1t_user_id != null && s.un1t_user_id !== '' ? String(s.un1t_user_id) : null)
const isPausedSub = (s) => s?.paused_at != null || String(s?.status ?? '').toLowerCase() === 'paused'

const listStandingSubs = async (db, loc) => {
  const cutoffIso = await freshCutoff(db, 'un1t_subscriptions', loc)
  if (cutoffIso === null) return [] // no subscription rows at all
  return selectAll((from, to) => db
    .from('un1t_subscriptions')
    .select('un1t_user_id, status, paused_at, past_due_at')
    .eq('location_id', loc)
    .in('status', STANDING_STATUSES)
    .gte('synced_at', cutoffIso)
    .order('id', { ascending: true })
    .range(from, to), { pageSize: PAGE })
}

/**
 * Three counts of MEMBERS (not subscriptions) at the studio, now:
 *   active  a subscription that is billing (isActiveRecurring: the snapshot's active_recurring)
 *   paused  a paused subscription and none billing
 *   behind  whoever the past-due read lists (pastDue: an open invoice or a past-due subscription)
 * Throws on a failed read.
 * @returns {Promise<{ active: number, paused: number, behind: number }>}
 */
async function memberStanding(db, locationId) {
  if (!locationId) throw new Error('member standing: no location')
  const [subs, billing] = await Promise.all([
    listStandingSubs(db, locationId),
    loadBilling(db, locationId, null),
  ])
  const active = new Set()
  const paused = new Set()
  for (const s of subs) {
    const member = memberOf(s)
    if (member && isActiveRecurring(s)) active.add(member)
  }
  for (const s of subs) {
    const member = memberOf(s)
    if (member && isPausedSub(s) && !active.has(member)) paused.add(member)
  }
  const behind = new Set()
  for (const row of billing.pastDue) {
    const member = row.un1tUserId ?? row.contactId
    if (member != null && member !== '') behind.add(String(member))
  }
  return { active: active.size, paused: paused.size, behind: behind.size }
}

/**
 * What moved in [fromIso, toIso). un1t.online keeps no log of a pause or a
 * debt that has ended, so `pausesEnded` and `cleared` are null (unknown), and
 * `pausesStarted` / `newlyBehind` see only a pause or a debt still running.
 * Throws on a failed read.
 */
async function memberWeekFlows(db, locationId, { fromIso, toIso } = {}) {
  if (!locationId) throw new Error('member flows: no location')
  if (!fromIso || !toIso) throw new Error('member flows: a window is required')
  const fromMs = Date.parse(fromIso)
  const toMs = Date.parse(toIso)
  const inWindow = (iso) => {
    const at = Date.parse(iso)
    return Number.isFinite(at) && at >= fromMs && at < toMs
  }
  const [saleTxs, ended, subs] = await Promise.all([
    listSubInitialTransactions(db, locationId),
    db.from('contact_studios')
      .select('contact_id', { count: 'exact', head: true })
      .eq('location_id', locationId)
      .eq('membership_status', 'ended')
      .gte('membership_ended_at', fromIso)
      .lt('membership_ended_at', toIso),
    listStandingSubs(db, locationId),
  ])
  if (ended.error) throw new Error(`member flows (cancelled): ${ended.error.message}`)
  const joined = firstSales(saleTxs).filter((t) => inWindow(t.remote_created_at)).length
  const members = (rows) => new Set(rows.map(memberOf).filter(Boolean)).size
  return {
    joined,
    cancelled: ended.count || 0,
    pausesStarted: members(subs.filter((s) => inWindow(s.paused_at))),
    pausesEnded: null,
    newlyBehind: members(subs.filter((s) => inWindow(s.past_due_at))),
    cleared: null,
  }
}

export const un1tOnlineReads = Object.freeze({
  membershipCounts,
  mrr,
  membershipFlows,
  growth,
  engagement,
  revenueMtd,
  pastDue,
  paymentsFor,
  pipelineInputs,
  trialEligibility,
  // PIPEEXCL.1 — active members, for other studios' acquisition boards
  activeMemberContactIds,
  // UN1TRADAR.1 — the radar row fetches (./un1t-online-radar.js)
  radarMembers,
  winbackContacts,
  // UN1TRADAR.2 — arrears on spec A's pastDue (./un1t-online-radar.js)
  radarPastDue,
  arrears,
  // RETAIN.2 — who is a member today and on what terms (./un1t-online-member-days.js)
  memberDayRows: un1tOnlineMemberDayRows,
  // BIZBRIEF.1 — active / paused / behind now, and what moved in a window
  memberStanding,
  memberWeekFlows,
  // the radar pins past-due members above At-risk at a un1t studio (spec B §3)
  pinArrears: true,
})
