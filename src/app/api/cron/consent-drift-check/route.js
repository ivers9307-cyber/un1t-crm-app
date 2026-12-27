// GET /api/cron/consent-drift-check — daily check that the two consent tables
// still agree (CLASSPASS-CONSENT.2).
//
// Marketing consent lives in two places: contact_preferences (the global row an
// operator sees in the CRM) and contact_location_preferences (the per-location
// row the SENDER reads, via contact_location_audience.loc_email_marketing —
// campaign-sender.js gates on `.eq('loc_email_marketing', true)`).
//
// They drifted apart silently and nothing looked. mig 544 fixed the cause: on a
// contact INSERTED already at classpass_payg, the ClassPass opt-out trigger
// fires BEFORE the trigger that creates the location row (Postgres orders AFTER
// triggers alphabetically by name), so the opt-out fanned out to zero rows and
// the location row was then created DEFAULT true. Eleven ClassPass contacts sat
// logged as opted out of all six channels while still passing the sender's
// consent gate. Nobody would have found that without a complaint.
//
// This is the standing check for the NEXT cause, whatever it turns out to be.
// It reports rather than repairs: an automatic fix would paper over a live
// write-path bug and make the next one just as invisible as this one was.
//
// defineCron owns the CRON_SECRET check and the heartbeat stamp. Heartbeat on
// a clean run only, so a query failure surfaces as staleness rather than a
// silent green. Drift FOUND is a clean run (the check looked); only a check
// that could not look answers 500, with fixed text (the detail is logged).

// PMSUPP.1 — this cron now also reconciles our database against POSTMARK's
// own suppression list for the marketing stream, in BOTH directions. Read
// reconcilePostmarkSuppressions below for why the two directions are handled
// differently.
//
// PMUNSUB.2 — it now also (a) switches off a person whose own unsubscribe is on
// Postmark's list and never reached us, and (b) checks that each organisation's
// server is still sending its notices, and turns them back on
// (checkServerWebhooks). (b) is the cause and (a) is the net under it: Postmark
// had stopped sending unsubscribe notices from UN1T Group's marketing stream,
// and for two months the only trace was this job's log line.
//
// W1.E4 — PER POSTMARK SERVER. A suppression list is per (server, stream). An
// org with a LIVE tenant_email_domains row sends from its OWN server, so the
// reconciliation runs once per server: the global CRM.UN1T server plus every
// live tenant server (planPostmarkServers). Each pass scopes the DATABASE side
// to that server's locations — one tenant's opted-out addresses must never be
// pushed onto another tenant's (or UN1T's) Postmark account, which would be a
// cross-tenant address leak into a third party's system. With no live tenant
// server (every org today) the plan is the global server alone, unscoped —
// byte-for-byte the pre-W1.E4 queries.

import { defineCron } from '@/lib/define-cron'
import { MARKETING_STREAM } from '@/lib/postmark'
import { listPostmarkSuppressions, suppressAtPostmark } from '@/lib/postmark-suppressions'
import { listLiveTenantServers } from '@/lib/postmark-server-for-location'
import { CONSENT_ACTIONS, LEGACY_CONSENT_ACTIONS, isConsentOptIn, isConsentOptOut } from '@/lib/consent-actions'
import { applyStudioPreferenceChange } from '@/lib/studio-consent'
import { checkServerWebhooks } from '@/lib/postmark-account'
import { CONSENT_SOURCE_CATEGORIES, sourcesInCategory } from '@/lib/consent-sources'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

// CLAUDE.md — every .select() returns at most 1,000 rows regardless of
// .limit(), so both reads below .range()-paginate under an explicit .order().
export const PAGE_SIZE = 1000

// How many suppressions ONE run may push. The first run after this ships has
// a standing backlog to clear (every opt-out ever taken through our own
// surfaces), and a cron that tries to make thousands of Postmark calls in one
// invocation is a timeout, not a repair. The set is ordered, healed addresses
// drop out of it, and the job runs daily — so it converges, and the response
// reports what is left.
//
// W1.E4 — the cap is PER SERVER PASS (global + each live tenant server), not
// per run: each server's backlog converges on its own clock.
export const MAX_SUPPRESSIONS_PER_RUN = 500

// PMUNSUB.2 — how many PEOPLE one server pass may switch off. A handful a week
// is normal, so more than this in one morning is worth spreading over several
// runs; the job is daily and reports what is left.
export const MAX_SWITCH_OFFS_PER_RUN = 100

/** consent_log.source of an unsubscribe this job took from Postmark's list. */
export const UNSUBSCRIBE_SOURCE = 'postmark_unsubscribe_sync'

// PMSUPP.1 — WHICH opt-outs the auto-heal is allowed to push, by
// consent_log.source. Derived from the GAPS-P7 taxonomy in
// @/lib/consent-sources rather than hand-listed, so a source added there is
// classified once and this set follows.
//
//   VOLUNTARY      → push. A person's own decision: an unsubscribe link, the
//                    preference centre, a form, or staff recording a choice
//                    somebody made at the desk.
//   BULK           → skip. Imported state and one-off corrections.
//   POLICY         → skip. A standing rule reclassified them; nobody left.
//   DELIVERABILITY → skip. Postmark is where those came from in the first
//                    place, and it already refuses the address.
//
// THE ONE ADDITION BEYOND VOLUNTARY is `duplicate_propagation` (DUPEUNSUB.1),
// which the taxonomy files under POLICY. That classification is right for what
// it was written for — the NET LIST CHANGE headline excludes it so one
// person's decision is not counted once per duplicate record we happen to
// hold. But in SUBSTANCE it mirrors a genuine opt-out onto another address the
// same person owns, and suppressing that address is exactly the belt-and-
// braces this change buys everywhere else. It is an exception on purpose, not
// a taxonomy mistake.
export const AUTO_HEAL_SOURCES = Object.freeze(
  [...sourcesInCategory(CONSENT_SOURCE_CATEGORIES.VOLUNTARY), 'duplicate_propagation'].sort(),
)

// Both spellings. mig 516 backfilled 'opted_out' to 'opt_out', but
// consent-actions.js keeps the legacy vocabulary precisely so a reader is
// correct against anything restored from an older dump — deriving the list
// from it beats writing 'opted_out' out by hand and forgetting why.
const OPT_OUT_ACTIONS = Object.freeze([
  CONSENT_ACTIONS.OPT_OUT,
  ...Object.keys(LEGACY_CONSENT_ACTIONS).filter(isConsentOptOut),
])
const OPT_IN_ACTIONS = Object.freeze([
  CONSENT_ACTIONS.OPT_IN,
  ...Object.keys(LEGACY_CONSENT_ACTIONS).filter(isConsentOptIn),
])

/**
 * Contacts opted out of email marketing globally but still mailable on a
 * location list. Backed by the mig 544 consent_drift_rows() function, which
 * excludes source='waitlist_form' — that shape is the legitimate LEADCAP.1
 * case (opted out at Stillorgan, opted IN to the Hatch Street waitlist).
 *
 * Returns [] on failure rather than throwing: the caller distinguishes the two
 * by the returned error, and a thrown query must not take the route down
 * before it can report.
 */
export async function findConsentDrift(db) {
  const { data, error } = await db.rpc('consent_drift_rows')
  if (error) {
    console.error('[consent-drift-check] query failed:', error.message)
    return { rows: [], error: error.message }
  }
  return { rows: data || [], error: null }
}

/**
 * Page through a query under an explicit order, honouring the 1,000-row cap.
 * `build(from, to)` must return a fresh query builder each call — a builder is
 * single-use.
 *
 * Returns { rows, error }: same posture as findConsentDrift above, because a
 * partial read must never be mistaken for a complete one. Half the mailable
 * set would make the auto-heal suppress people who are still opted in
 * somewhere, which is the one thing it must never do.
 */
async function pageAll(build, label) {
  const rows = []
  for (let page = 0; ; page += 1) {
    const from = page * PAGE_SIZE
    const { data, error } = await build(from, from + PAGE_SIZE - 1)
    if (error) {
      console.error(`[consent-drift-check] ${label} read failed:`, error.message)
      return { rows: [], error: `${label}: ${error.message}` }
    }
    const batch = data || []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) return { rows, error: null }
  }
}

/**
 * Addresses our database says are opted out of email marketing GLOBALLY.
 *
 * contacts.email_marketing is the denormalised mirror of
 * contact_preferences.email_marketing (mig 155 trigger) — the same column the
 * audience builder used before LOCCOMMS.3, and still the honest answer to "is
 * this person globally opted out". A location-scoped opt-out deliberately does
 * NOT appear here: it leaves the global row true, and a Postmark suppression
 * is server-wide.
 */
export async function loadOptedOutEmails(db, { locationIds = null } = {}) {
  return pageAll(
    (from, to) => {
      let q = db
        .from('contacts')
        .select('id, email')
        .eq('email_marketing', false)
        .not('email', 'is', null)
      // W1.E4 — null = every location (the global server with no tenants);
      // an array = only this server's locations. CAVEAT: once any tenant is
      // live, a contact with a NULL location_id matches no server's .in() and
      // is reconciled by none of the passes (0 such rows today).
      if (Array.isArray(locationIds)) q = q.in('location_id', locationIds)
      return q.order('id', { ascending: true }).range(from, to)
    },
    'contacts',
  )
}

/**
 * Addresses the SENDER would still mail marketing to, anywhere.
 *
 * The filters mirror buildAudienceQuery exactly — per-location consent on
 * contact_location_audience (mig 491), plus the reputation and repeat-bounce
 * gates — so "mailable" here means what it means at send time, not something
 * adjacent to it.
 *
 * Ordered by (id, audience_location_id): id alone is NOT unique on this view
 * (one row per list the contact is on), and .range() over a non-unique sort
 * silently drops and repeats rows at the page boundaries.
 */
export async function loadMailableEmails(db, { locationIds = null } = {}) {
  return pageAll(
    (from, to) => {
      let q = db
        .from('contact_location_audience')
        .select('id, email, audience_location_id')
        .eq('loc_email_marketing', true)
        .not('email_status', 'in', '("bounced","complained")')
        .is('email_suppressed_at', null)
        .not('email', 'is', null)
      // W1.E4 — "still mailable SOMEWHERE" means somewhere this server sends
      // for; a list at another org's location goes out on another server.
      if (Array.isArray(locationIds)) q = q.in('audience_location_id', locationIds)
      return q
        .order('id', { ascending: true })
        .order('audience_location_id', { ascending: true })
        .range(from, to)
    },
    'contact_location_audience',
  )
}

/**
 * W1.E4 — the Postmark servers this run must reconcile, each with the
 * locations whose mail goes out on it.
 *
 *   no live tenant server → [ global, locationIds: null ]  (unscoped — today)
 *   N live tenant servers → [ global (every location NOT in a tenant org),
 *                             one per tenant (its org's locations) ]
 *
 * `locationIds: null` means "no location filter at all", which keeps the
 * global pass byte-identical to PMSUPP.1 until the first tenant goes live;
 * from then on the global pass is scoped too, so a tenant's addresses never
 * reach UN1T's server. A location with no organization_id stays global.
 *
 * `locations` is paged (pageAll): under the 1k cap a tenant's 1,001st
 * location would silently land on the global pass.
 *
 * Returns `{ servers, error }`; `serverToken` on each entry is a SECRET that
 * goes to the header builder and nowhere else — GET strips it before the
 * response. Never throws (both reads report `{ error }`, and anything else is
 * caught); a failed read is an error, not "no tenants".
 */
export async function planPostmarkServers(db) {
  const { servers: tenants, error: tenantError } = await listLiveTenantServers(db)
  if (tenantError) return { servers: [], error: `tenant_email_domains: ${tenantError}` }

  const global = { label: 'global', organizationId: null, serverToken: null, locationIds: null }
  if (tenants.length === 0) return { servers: [global], error: null }

  let locations
  try {
    const { rows, error: locError } = await pageAll(
      (from, to) => db.from('locations').select('id, organization_id').order('id', { ascending: true }).range(from, to),
      'locations',
    )
    if (locError) return { servers: [], error: locError }
    locations = rows
  } catch (err) {
    return { servers: [], error: `locations: ${err?.message || String(err)}` }
  }

  const byOrg = new Map(tenants.map(t => [t.organizationId, []]))
  const globalIds = []
  for (const loc of locations || []) {
    if (loc.organization_id && byOrg.has(loc.organization_id)) byOrg.get(loc.organization_id).push(loc.id)
    else globalIds.push(loc.id)
  }
  return {
    servers: [
      { ...global, locationIds: globalIds },
      ...tenants.map(t => ({
        label: `tenant:${t.organizationId}`,
        organizationId: t.organizationId,
        serverToken: t.serverToken,
        locationIds: byOrg.get(t.organizationId),
      })),
    ],
    error: null,
  }
}

/**
 * The contacts whose email-marketing opt-out was a PERSON'S DECISION, by
 * consent_log.source (see AUTO_HEAL_SOURCES).
 *
 * Evidence, not state: this says why the opt-out happened, and the caller
 * intersects it with contacts.email_marketing = false, which says whether it
 * still holds. Somebody who opted out voluntarily and later opted back in is
 * excluded by that intersection, not by this query.
 */
export async function loadVoluntaryOptOutContactIds(db) {
  const { rows, error } = await pageAll(
    (from, to) => db
      .from('consent_log')
      .select('id, contact_id')
      .eq('channel', 'email_marketing')
      .in('action', OPT_OUT_ACTIONS)
      .in('source', AUTO_HEAL_SOURCES)
      .order('id', { ascending: true })
      .range(from, to),
    'consent_log',
  )
  if (error) return { ids: null, error }
  return { ids: new Set(rows.map(r => r.contact_id)), error: null }
}

/**
 * PMUNSUB.2 — when each of these contacts last opted IN to marketing email, as
 * epoch ms. Read in blocks of 100 ids: the list travels in the request's URL.
 */
export async function loadLatestOptIns(db, contactIds) {
  const latest = new Map()
  const ids = [...new Set(contactIds)]
  for (let i = 0; i < ids.length; i += 100) {
    const block = ids.slice(i, i + 100)
    const { rows, error } = await pageAll(
      (from, to) => db
        .from('consent_log')
        .select('id, contact_id, created_at')
        .eq('channel', 'email_marketing')
        .in('action', OPT_IN_ACTIONS)
        .in('contact_id', block)
        .order('id', { ascending: true })
        .range(from, to),
      'consent_log',
    )
    if (error) return { latest: null, error }
    for (const r of rows) {
      const at = Date.parse(r.created_at)
      if (at > (latest.get(r.contact_id) ?? -Infinity)) latest.set(r.contact_id, at)
    }
  }
  return { latest, error: null }
}

/** The person pressed Unsubscribe: not a bounce, a complaint, or an address the account added. */
const isOwnUnsubscribe = (s) => s?.SuppressionReason === 'ManualSuppression' && s?.Origin === 'Recipient'

const lower = (e) => String(e || '').trim().toLowerCase()

/**
 * Reconcile our consent state against Postmark's suppression list on the
 * marketing stream, in both directions.
 *
 * ┌─ THE ASYMMETRY IS THE POINT ─────────────────────────────────────────────┐
 * │ WE SAY OPTED OUT, POSTMARK IS NOT SUPPRESSED → AUTO-HEAL.                │
 * │   Pushing the suppression only ever ADDS a refusal. It cannot make       │
 * │   anybody newly mailable and it cannot change a consent record, so it is │
 * │   safe to do unattended. This is the direction that closes the gap this  │
 * │   whole change exists for: opt-outs taken on OUR surfaces never reached  │
 * │   Postmark, so our database was the single gate — and mig 544 is what a  │
 * │   single gate failing looks like.                                        │
 * │                                                                          │
 * │ POSTMARK IS SUPPRESSED, WE SAY MAILABLE → SWITCH OFF ONLY THE PERSON'S   │
 * │ OWN UNSUBSCRIBE; REPORT THE REST (PMUNSUB.2, the owner's decision,       │
 * │ 27 Dec 2026).                                                            │
 * │   ManualSuppression + Origin Recipient is not an inference: Postmark     │
 * │   recorded that person pressing Unsubscribe. They are switched off at    │
 * │   this server's own studios (its list stops all of them), through the    │
 * │   shared studio write, with a consent_log row. Left on and reported: a   │
 * │   bounce, a complaint, an address the account added, one with no         │
 * │   readable date, and anyone who opted in AFTER the unsubscribe.          │
 * │   A suppression is never lifted here: that would reactivate a hard       │
 * │   bounce.                                                                │
 * └──────────────────────────────────────────────────────────────────────────┘
 *
 * Never throws. Returns `{ error }` set when it could not complete, which the
 * caller turns into "no heartbeat" — a check that could not look must go
 * stale rather than report health it never measured.
 */
export async function reconcilePostmarkSuppressions(db, { stream = MARKETING_STREAM, serverToken = null, locationIds = null } = {}) {
  const empty = {
    missingSuppression: 0, suppressed: 0, suppressFailed: 0, remaining: 0,
    suppressedButMailable: 0, byReason: {}, suppressedButMailableSample: [],
    switchedOff: 0, switchOffFailed: 0, switchOffRemaining: 0, optedInSince: 0,
  }

  // Read Postmark FIRST. An empty list from a failed dump would read as
  // "nothing is suppressed" and push the entire opted-out backlog for no
  // reason — listPostmarkSuppressions returns an explicit error so it cannot.
  // W1.E4 — this server's list, and only this server's locations on our side.
  const { suppressions, error: pmError } = await listPostmarkSuppressions({ stream, serverToken })
  if (pmError) return { ...empty, error: `postmark: ${pmError}` }

  const { rows: optedOut, error: optedOutError } = await loadOptedOutEmails(db, { locationIds })
  if (optedOutError) return { ...empty, error: optedOutError }

  const { rows: mailableRows, error: mailableError } = await loadMailableEmails(db, { locationIds })
  if (mailableError) return { ...empty, error: mailableError }

  const { ids: voluntaryOptOuts, error: voluntaryError } = await loadVoluntaryOptOutContactIds(db)
  if (voluntaryError) return { ...empty, error: voluntaryError }

  // Case-insensitive on every axis: contacts are stored mixed-case in this
  // database and Postmark echoes whatever casing it was given.
  const mailable = new Set(mailableRows.map(r => lower(r.email)))
  const suppressedReason = new Map(
    suppressions.filter(s => s?.EmailAddress).map(s => [lower(s.EmailAddress), s.SuppressionReason || 'Unknown']),
  )

  // ── Direction 1: auto-heal ────────────────────────────────────────
  //
  // TWO FILTERS, EACH FOR A DIFFERENT REASON.
  //
  // 1. STILL MAILABLE SOMEWHERE → skip. "Opted out globally" alone is not
  //    enough: someone opted out globally but opted IN at one location (the
  //    LEADCAP.1 waitlist shape, the case consent_drift_rows itself excludes)
  //    is genuinely mailable there, and a Postmark suppression is per
  //    (server, stream) — it would silently kill the mail they asked for.
  //
  // 2. NOT A PERSON'S DECISION → skip (AUTO_HEAL_SOURCES, above). This is a
  //    SCOPING choice, made by the owner on measured numbers rather than a
  //    technical limit: 5,177 addresses are opted out and unsuppressed today,
  //    but 3,963 of them are `bulk_import` and 1,533 `auto_classpass_backfill`
  //    — imported opted-out state and ClassPass relay addresses, never
  //    subscribers who left. Only ~132 are somebody's actual decision.
  //
  //    Pushing all 5,177 would take ten days at the cap and, worse, would turn
  //    Postmark's suppression list into a 5,000-row mirror of our own database.
  //    That list is currently a READABLE RECORD of who asked to leave and how
  //    — its `Origin` and `SuppressionReason` were used on 2026-08-14 to
  //    reconstruct what had happened to these opt-outs in the first place.
  //    Drowning 132 decisions in 5,000 imported rows spends that forensic
  //    value for no added protection: the bulk rows are already refused by our
  //    own database, which is the gate that was never in doubt for them.
  //
  //    The decision is "backfill the genuine ones, forward-suppress everything
  //    new" — the forward half is the route-level suppression in
  //    /api/unsubscribe and /api/preferences, whose paths are voluntary by
  //    construction and therefore need no source check at all.
  const missing = []
  const seen = new Set()
  for (const contact of optedOut) {
    const key = lower(contact.email)
    if (!key || seen.has(key)) continue
    if (mailable.has(key) || suppressedReason.has(key)) continue
    if (!voluntaryOptOuts.has(contact.id)) continue
    seen.add(key)
    missing.push(contact.email)
  }

  const toPush = missing.slice(0, MAX_SUPPRESSIONS_PER_RUN)
  let suppressed = 0
  let suppressFailed = 0
  if (toPush.length > 0) {
    const result = await suppressAtPostmark(toPush, { stream, serverToken })
    suppressed = result?.ok || 0
    suppressFailed = result?.failed?.length || 0
    console.error(
      `[consent-drift-check] ${missing.length} contact(s) opted out in the CRM were not suppressed at Postmark — ` +
      `pushed ${suppressed}, failed ${suppressFailed}, ${Math.max(missing.length - toPush.length, 0)} left for the next run`,
    )
  }

  // ── Direction 2: Postmark refuses them, we still list them ────────
  const suppressionFor = new Map(suppressions.filter(s => s?.EmailAddress).map(s => [lower(s.EmailAddress), s]))
  // One entry per ADDRESS: two contact records can share a mailbox, and the
  // person behind it made one decision.
  const mismatched = new Map()
  for (const r of mailableRows) {
    const key = lower(r.email)
    if (!suppressionFor.has(key)) continue
    if (!mismatched.has(key)) mismatched.set(key, { email: r.email, suppression: suppressionFor.get(key), rows: [] })
    mismatched.get(key).rows.push(r)
  }

  const byReason = {}
  for (const { suppression } of mismatched.values()) {
    const reason = suppression.SuppressionReason || 'Unknown'
    byReason[reason] = (byReason[reason] || 0) + 1
  }

  const own = [...mismatched.values()].filter(m => isOwnUnsubscribe(m.suppression))
  const { latest: latestOptIns, error: optInError } = await loadLatestOptIns(db, own.flatMap(m => m.rows.map(r => r.id)))
  if (optInError) {
    return { ...empty, missingSuppression: missing.length, suppressed, suppressFailed, error: optInError }
  }

  const leftOn = [...mismatched.values()].filter(m => !isOwnUnsubscribe(m.suppression))
  const toSwitchOff = []
  let optedInSince = 0
  for (const m of own) {
    const unsubscribedAt = Date.parse(m.suppression.CreatedAt)
    if (Number.isNaN(unsubscribedAt)) { leftOn.push(m); continue }
    // Their later choice stands. Postmark still refuses them, so a person has
    // to lift that; the report below is how anyone finds out.
    if (m.rows.some(r => (latestOptIns.get(r.id) ?? -Infinity) > unsubscribedAt)) {
      optedInSince += 1
      leftOn.push(m)
      continue
    }
    toSwitchOff.push(m)
  }

  let switchedOff = 0
  let switchOffFailed = 0
  for (const m of toSwitchOff.slice(0, MAX_SWITCH_OFFS_PER_RUN)) {
    let ok = true
    for (const r of m.rows) {
      try {
        const out = await applyStudioPreferenceChange(db, {
          contact: { id: r.id, email: r.email },
          locationId: r.audience_location_id,
          changes: { email_marketing: false },
          source: UNSUBSCRIBE_SOURCE,
          note: `Unsubscribed on ${m.suppression.CreatedAt}, as recorded by Postmark; found by the daily check.`,
        })
        if (!out?.ok) ok = false
      } catch (err) {
        ok = false
        console.error(`[consent-drift-check] switching off contact ${r.id} threw: ${err?.message || err}`)
      }
    }
    if (ok) switchedOff += 1
    else switchOffFailed += 1
  }
  const switchOffRemaining = Math.max(toSwitchOff.length - MAX_SWITCH_OFFS_PER_RUN, 0)
  if (toSwitchOff.length > 0) {
    console.error(
      `[consent-drift-check] ${toSwitchOff.length} person(s) had unsubscribed at Postmark and were still on a list here — ` +
      `switched off ${switchedOff}, failed ${switchOffFailed}, ${switchOffRemaining} left for the next run`,
    )
  }

  const sample = leftOn.map(m => ({ email: m.email, reason: m.suppression.SuppressionReason || 'Unknown' }))
  if (sample.length > 0) {
    console.error(
      `[consent-drift-check] ${sample.length} address(es) are SUPPRESSED AT POSTMARK but still mailable in the CRM, and were ` +
      `left as they are (${optedInSince} opted in after unsubscribing). Sample: ` +
      sample.slice(0, 20).map(r => `${r.email} (${r.reason})`).join(', '),
    )
  }

  return {
    error: null,
    missingSuppression: missing.length,
    suppressed,
    suppressFailed,
    remaining: Math.max(missing.length - toPush.length, 0),
    // Everyone found, by Postmark's reason; the four counts after say what was done.
    suppressedButMailable: mismatched.size,
    byReason,
    switchedOff,
    switchOffFailed,
    switchOffRemaining,
    optedInSince,
    // Only those LEFT ON. Capped so the JSON response stays readable.
    suppressedButMailableSample: sample.slice(0, 50),
  }
}

/** The fixed line a failed server pass carries out of the route; the detail is logged. */
export const RECONCILE_FAILED = 'Postmark reconciliation failed'
export const NOTICES_FAILED = 'Postmark notices are not arriving'
export const NOTICES_UNREADABLE = 'could not be checked'

/** PMUNSUB.2 — one organisation's server: are its notices on? Never throws. */
async function checkNotices(server, failures) {
  try {
    const out = await checkServerWebhooks(server.serverToken)
    if (out.repaired.length > 0) {
      console.error(`[consent-drift-check] ${server.label}: Postmark had stopped sending ${out.repaired.join(', ')}; turned back on`)
    }
    if (out.problems.length > 0) {
      console.error(`[consent-drift-check] ${server.label}: Postmark is not sending ${out.problems.join(', ')} and it could not be turned back on`)
      failures.push(server.label)
    }
    return out
  } catch (err) {
    console.error(`[consent-drift-check] ${server.label}: the Postmark notices could not be checked: ${err?.message || err}`)
    failures.push(server.label)
    return { repaired: [], problems: [NOTICES_UNREADABLE] }
  }
}

export const GET = defineCron({ heartbeat: 'consent-drift-check' }, async ({ db }) => {
  const { rows, error } = await findConsentDrift(db)

  if (error) {
    // No heartbeat — a failed check must go stale, not report success.
    // findConsentDrift has logged the detail.
    return { ok: false, body: { error: 'Consent drift query failed' } }
  }

  if (rows.length > 0) {
    console.error(
      `[consent-drift-check] ${rows.length} contact(s) opted out of email marketing globally but still mailable at a location: ` +
      rows.map(r => r.email).join(', '),
    )
  }

  // PMSUPP.1 — the second half of the check: our database vs Postmark.
  // W1.E4 — once per Postmark server (the global one first, then every live
  // tenant server). Every server is visited even after one fails, so the
  // response says what each one did; but ANY failure means no heartbeat —
  // same rule as the drift query above. A reconciliation that could not read
  // one of its two sides has not checked anything, and going stale is how
  // that surfaces. Nothing customer-facing depends on this route, so failing
  // loudly here costs nobody their opt-out.
  const { servers, error: planError } = await planPostmarkServers(db)
  if (planError) {
    console.error(`[consent-drift-check] Postmark server plan failed: ${planError}`)
    return {
      ok: false,
      body: { error: 'Could not plan the Postmark servers', data: { drift: rows.length, contacts: rows } },
    }
  }

  const results = []
  const noticeFailures = []
  for (const server of servers) {
    const result = await reconcilePostmarkSuppressions(db, { serverToken: server.serverToken, locationIds: server.locationIds })
    if (result.error) {
      console.error(`[consent-drift-check] Postmark reconciliation failed on ${server.label}: ${result.error}`)
    }
    // The token never leaves this handler: label + org id only. Nor does the
    // raw error text: a failed pass carries the fixed line.
    results.push({
      server: server.label,
      organization_id: server.organizationId,
      ...result,
      error: result.error ? RECONCILE_FAILED : result.error,
      ...(server.serverToken ? { webhooks: await checkNotices(server, noticeFailures) } : {}),
    })
  }
  const postmark = results[0]
  const tenants = results.slice(1)
  const failed = results.filter(r => r.error)
  if (failed.length > 0) {
    return {
      ok: false,
      body: {
        error: `${RECONCILE_FAILED}: ${failed.map(r => r.server).join(', ')}`,
        data: { drift: rows.length, contacts: rows, postmark, tenants },
      },
    }
  }

  // Everything above has been done; only the health stamp is withheld. A log
  // line alone went unread for two months, and a stale heartbeat is raised.
  if (noticeFailures.length > 0) {
    return {
      ok: false,
      body: {
        error: `${NOTICES_FAILED}: ${noticeFailures.join(', ')}`,
        data: { drift: rows.length, contacts: rows, postmark, tenants },
      },
    }
  }

  return { body: { data: { drift: rows.length, contacts: rows, postmark, tenants } } }
})
