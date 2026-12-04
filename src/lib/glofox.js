// Glofox integration helpers (GLOFOX1).
//
// Pure functions — no DB / no fetch — so the receiver route can be
// thin and the tests can be tight. The receiver imports:
//   verifyGlofoxSignature() — HMAC-SHA256 against the operator's
//                             Glofox webhook secret. Constant-time.
//   parseGlofoxEvent()      — pull event_id / event_type / entity_id
//                             / contact_email out of an unfamiliar
//                             payload shape. Defensive — returns
//                             nulls rather than throwing on missing
//                             fields so dark-launch can still record
//                             the event for shape inspection.
//   tagsForGlofoxEvent()    — map a Glofox event_type string to the
//                             list of CRM tags to apply. Single
//                             source of truth — extending the
//                             integration with a new event type is
//                             a one-line change here.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { readGlofoxConfig, findGlofoxConfigByBranchId } from '@/lib/connection-registry'
import { logError, logWarn } from '@/lib/log'
import { GLOFOX_SETTINGS_UNREADABLE } from '@/lib/glofox-settings-read'
import { toMobileE164 } from '@/lib/phone-validate'
import { recordErrorEvent } from '@/lib/error-events'

// ─────────────────────────────────────────────────────────────
// Signature verification (HMAC-SHA256 hex)
// ─────────────────────────────────────────────────────────────
//
// Per Glofox docs:
//   Signature = Hex( HMAC-SHA256( YourSecretKey, StringToSign ) )
//
// The "StringToSign" is the raw request body (consistent with the
// Twilio/Stripe convention). The signature value arrives in a
// header — Glofox uses 'signature' (lowercase) in their docs.
// We treat it case-insensitively.

export function verifyGlofoxSignature({ rawBody, signatureHeader, secret }) {
  if (!rawBody || !signatureHeader || !secret) return false
  if (typeof rawBody !== 'string' || typeof signatureHeader !== 'string') return false

  const expected = createHmac('sha256', secret).update(rawBody).digest('hex')
  // Constant-time compare. Length mismatch returns false immediately
  // (timingSafeEqual would throw if buffers differ in length).
  if (expected.length !== signatureHeader.length) return false
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader))
  } catch {
    return false
  }
}

// ─────────────────────────────────────────────────────────────
// Payload parsing
// ─────────────────────────────────────────────────────────────
//
// We don't have official payload samples yet — the operator just
// requested webhook setup, real shapes will land during dark-launch.
// This parser is defensive: it tries the most likely paths for each
// field and returns null when nothing matches. Once we see real
// payloads we tighten the parser without changing the call sites.

const EVENT_ID_PATHS = [
  ['event_id'],
  ['eventId'],
  ['id'],
  ['_id'],
  ['message_id'],
  ['data', 'event_id'],
  ['data', 'id'],
  // GLOFOX2.1.20 — newer event schemas (INVOICE_UPDATED,
  // MEMBER_UPDATED, MEMBERSHIP_UPDATED) wrap data under Payload.
  ['Payload', 'id'],
  ['Metadata', 'trace_id'],
  // GLOFOX-REACTIVE — SERVICE_* events (per openapi.yaml) use
  // lowercase metadata/payload. Their per-emission id is
  // metadata.trace_id. We deliberately do NOT fall back to
  // payload.id (the service id) as an event id: it's stable across
  // updates, so a pause→resume SERVICE_UPDATED would be dropped as a
  // "duplicate". If trace_id is absent the receiver inserts without
  // dedup, which is safe — the service upsert is idempotent.
  ['metadata', 'trace_id'],
]
const EVENT_TYPE_PATHS = [
  ['event_type'],
  ['eventType'],
  ['type'],
  ['Type'],
  ['event'],
  ['data', 'event_type'],
]
const BRANCH_ID_PATHS = [
  ['branch_id'],
  ['branchId'],
  ['data', 'branch_id'],
  ['data', 'branchId'],
  // INVOICE_UPDATED carries location_id under Metadata; use it as
  // a branch_id fallback (the receiver looks up the location by
  // branch_id first, but invoice events Glofox-side use the
  // location/branch interchangeably).
  ['Metadata', 'location_id'],
  ['Metadata', 'branch_id'],
  ['Payload', 'branch_id'],
  // GLOFOX-REACTIVE — SERVICE_* events carry the location under
  // lowercase metadata (same location/branch interchangeability as
  // invoice events).
  ['metadata', 'location_id'],
  ['metadata', 'branch_id'],
]
const ENTITY_ID_PATHS = [
  ['data', 'id'],
  ['data', '_id'],
  ['data', 'booking_id'],
  ['data', 'member_id'],
  ['data', 'membership_id'],
  ['entity_id'],
  ['Payload', 'id'],
  // GLOFOX-REACTIVE — SERVICE_* service id (lowercase payload).
  ['payload', 'id'],
]
// Email lives under different keys depending on the entity:
//   - member.created     → data.email
//   - booking.created    → data.member.email OR data.member_email
//   - membership.cancelled → data.member.email
//   - INVOICE_UPDATED    → Payload.user.email
//   - MEMBER_UPDATED     → Payload.email (per spec)
const CONTACT_EMAIL_PATHS = [
  ['data', 'email'],
  ['data', 'member_email'],
  ['data', 'member', 'email'],
  ['data', 'user', 'email'],
  ['data', 'customer', 'email'],
  ['email'],
  ['Payload', 'user', 'email'],
  ['Payload', 'email'],
  ['Payload', 'contact_email'],
]
// GLOFOX5.1 — Glofox member ID lookup paths. Many event payloads
// (BOOKING_*, MEMBERSHIP_*, COURSE_BOOKING_*) carry only user_id +
// no email — we use this as a fallback contact-lookup key against
// contacts.glofox_member_id. MEMBER_* events use Payload.id (the
// member's own ID) since user_id isn't present on a member payload.
const USER_ID_PATHS = [
  ['Payload', 'user_id'],
  ['Payload', 'user', 'id'],
  ['data', 'user_id'],
  ['data', 'member_id'],
  ['data', 'member', 'id'],
  ['data', 'user', 'id'],
  // MEMBER_* events: the member ID IS the entity ID.
  ['Payload', 'id'],
  ['data', 'id'],
  // GLOFOX-REACTIVE — SERVICE_* events link to the member via
  // payload.member_ids (an array). pluck() walks integer keys as
  // array indices, so [.., 0] resolves the first member id — which
  // matches contacts.glofox_member_id (the existing fallback lookup
  // in the receiver, no new lookup path needed). member_id_2 covers
  // a shared/family service's second member defensively.
  ['payload', 'member_ids', 0],
  ['Payload', 'member_ids', 0],
  ['payload', 'user_id'],
]

function pluck(obj, paths) {
  for (const path of paths) {
    let cur = obj
    let ok = true
    for (const key of path) {
      if (cur == null || typeof cur !== 'object') { ok = false; break }
      cur = cur[key]
    }
    if (ok && cur != null && cur !== '') return cur
  }
  return null
}

export function parseGlofoxEvent(payload) {
  if (!payload || typeof payload !== 'object') {
    return { eventId: null, eventType: null, branchId: null, entityId: null, contactEmail: null, userId: null }
  }
  const eventId = pluck(payload, EVENT_ID_PATHS)
  const eventType = pluck(payload, EVENT_TYPE_PATHS)
  const branchId = pluck(payload, BRANCH_ID_PATHS)
  const entityId = pluck(payload, ENTITY_ID_PATHS)
  const emailRaw = pluck(payload, CONTACT_EMAIL_PATHS)
  const contactEmail = typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase() : null
  // GLOFOX5.1 — Glofox member ID for contact lookup when email isn't
  // in the payload (BOOKING_*, MEMBERSHIP_*).
  const userId = pluck(payload, USER_ID_PATHS)
  return {
    eventId: eventId != null ? String(eventId) : null,
    eventType: eventType != null ? String(eventType) : null,
    branchId: branchId != null ? String(branchId) : null,
    entityId: entityId != null ? String(entityId) : null,
    contactEmail,
    userId: userId != null ? String(userId) : null,
  }
}

// ─────────────────────────────────────────────────────────────
// Event-type → CRM tag map (GLOFOX2.1.12 — spec-aligned)
// ─────────────────────────────────────────────────────────────
//
// Single source of truth for "when Glofox says X, apply tag Y to
// the matching CRM contact." Each tag becomes the trigger for any
// sequence the operator has built with trigger_type='tag_added'
// + trigger_config.tag === '<tag>'.
//
// Tag naming convention: glofox_<entity>_<verb>. Snake_case. Matches
// the codebase's existing contact_tags conventions.
//
// GLOFOX2.1.12 — keys updated to UPPERCASE_SNAKE_CASE per the
// official Glofox openapi.yaml. The descriptions of the webhook
// endpoints (member, membership, booking, course_booking, invoice,
// access, event, eagreement, service) confirm these exact event
// type strings:
//
//   member:         MEMBER_CREATED, MEMBER_UPDATED
//   membership:     MEMBERSHIP_CREATED, MEMBERSHIP_UPDATED, MEMBERSHIP_DELETED
//   booking:        BOOKING_CREATED, BOOKING_DELETED, BOOKING_UPDATED
//   course_booking: COURSE_BOOKING_CREATED, COURSE_BOOKING_DELETED
//   invoice:        INVOICE_UPDATED
//   access:         MEMBER_ACCESS_INFO_CREATED, MEMBER_ACCESS_INFO_UPDATED
//   event:          EVENT_CREATED, EVENT_UPDATED, EVENT_DELETED
//   eagreement:     EAGREEMENT_CREATED, EAGREEMENT_UPDATED
//   service:        SERVICE_CREATED, SERVICE_UPDATED, SERVICE_DELETED
//
// tagsForGlofoxEvent() also accepts the dotted-lowercase variants
// (member.created, etc.) for backward compatibility — the
// normaliser maps both forms to the same canonical lookup.

const EVENT_TYPE_TAGS = {
  // Members
  'MEMBER_CREATED':              ['glofox_member_created'],
  'MEMBER_UPDATED':              ['glofox_member_updated'],
  // Memberships
  'MEMBERSHIP_CREATED':          ['glofox_membership_created'],
  'MEMBERSHIP_UPDATED':          ['glofox_membership_updated'],
  'MEMBERSHIP_DELETED':          ['glofox_membership_deleted'],
  // Bookings
  'BOOKING_CREATED':             ['glofox_booking_created'],
  'BOOKING_UPDATED':             ['glofox_booking_updated'],
  'BOOKING_DELETED':             ['glofox_booking_cancelled'],
  // Course bookings (multi-session courses)
  'COURSE_BOOKING_CREATED':      ['glofox_course_booking_created'],
  'COURSE_BOOKING_DELETED':      ['glofox_course_booking_cancelled'],
  // Invoices
  'INVOICE_UPDATED':             ['glofox_invoice_updated'],
  // Access (barcodes / door access info)
  'MEMBER_ACCESS_INFO_CREATED':  ['glofox_access_created'],
  'MEMBER_ACCESS_INFO_UPDATED':  ['glofox_access_updated'],
  // Events (class schedule changes — rarely contact-relevant)
  'EVENT_CREATED':               ['glofox_event_created'],
  'EVENT_UPDATED':               ['glofox_event_updated'],
  'EVENT_DELETED':               ['glofox_event_deleted'],
  // E-agreement signatures
  'EAGREEMENT_CREATED':          ['glofox_eagreement_created'],
  'EAGREEMENT_UPDATED':          ['glofox_eagreement_updated'],
  // Service catalog
  'SERVICE_CREATED':             ['glofox_service_created'],
  'SERVICE_UPDATED':             ['glofox_service_updated'],
  'SERVICE_DELETED':             ['glofox_service_deleted'],
}

// Backward compat: dotted-lowercase variants (which we shipped in
// EVENT_TYPE_TAGS pre-2.1.12 based on a guess about the Glofox
// convention) map to the same canonical UPPERCASE_SNAKE_CASE form.
// This keeps any existing test fixtures + manually-crafted webhook
// replays working.
const EVENT_TYPE_ALIASES = {
  'booking.created':       'BOOKING_CREATED',
  'booking.cancelled':     'BOOKING_DELETED',
  'booking.canceled':      'BOOKING_DELETED',
  'booking.no_show':       'BOOKING_UPDATED',
  'booking.attended':      'BOOKING_UPDATED',
  'booking.late_cancel':   'BOOKING_UPDATED',
  'membership.created':    'MEMBERSHIP_CREATED',
  'membership.cancelled':  'MEMBERSHIP_DELETED',
  'membership.canceled':   'MEMBERSHIP_DELETED',
  'membership.ended':      'MEMBERSHIP_DELETED',
  'membership.expired':    'MEMBERSHIP_DELETED',
  'membership.paused':     'MEMBERSHIP_UPDATED',
  'membership.unpaused':   'MEMBERSHIP_UPDATED',
  'membership.renewed':    'MEMBERSHIP_UPDATED',
  'member.created':        'MEMBER_CREATED',
  'member.updated':        'MEMBER_UPDATED',
  'lead.created':          'MEMBER_CREATED',
  'access.created':        'MEMBER_ACCESS_INFO_CREATED',
  'access.updated':        'MEMBER_ACCESS_INFO_UPDATED',
}

export function tagsForGlofoxEvent(eventType) {
  if (!eventType) return []
  // 1. Direct UPPERCASE_SNAKE_CASE hit (the canonical Glofox form
  //    per openapi.yaml).
  const direct = EVENT_TYPE_TAGS[eventType]
  if (direct) return direct.slice()
  // 2. Normalise to UPPERCASE_SNAKE_CASE and re-try. Handles
  //    lowercase, hyphens, dots, mixed case from older fixtures.
  const upper = String(eventType).toUpperCase().replace(/[.\-]/g, '_')
  if (EVENT_TYPE_TAGS[upper]) return EVENT_TYPE_TAGS[upper].slice()
  // 3. Dotted-lowercase aliases for backward compat.
  const lower = String(eventType).toLowerCase()
  const aliasTarget = EVENT_TYPE_ALIASES[lower]
  if (aliasTarget && EVENT_TYPE_TAGS[aliasTarget]) {
    return EVENT_TYPE_TAGS[aliasTarget].slice()
  }
  return []
}

// Surface the registry for tests + future admin UI.
export { EVENT_TYPE_TAGS }

// ─────────────────────────────────────────────────────────────
// Per-location credentials (GLOFOX1.6)
// ─────────────────────────────────────────────────────────────
//
// All Glofox config lives on locations.settings.glofox:
//   { branch_id, api_key, api_token, webhook_secret }
// — set via the LocationForm "Glofox Integration" panel. Helpers
// here read from the DB, so multi-location works out of the box
// (when Hatch Street goes live on Glofox, each location's row
// carries its own four values; nothing in env to update).
//
// Earlier (GLOFOX1) we used env vars. They're gone now — see the
// .env.local.example diff in the GLOFOX1.6 commit for the cleanup.
//
// Base URL is the production Glofox host. Sandbox endpoints would
// need a parallel constant + a way to switch between them; we'll
// add that when/if Glofox confirms sandbox credentials are
// separate (see request-access doc — they say both sets point at
// the same env config which is unusual).

const GLOFOX_API_BASE = 'https://gf-api.aws.glofox.com/prod'

// REGISTRYREAD.1a — one credentials object shape for every answer. On a
// failed settings read every credential is null (so missingGlofoxCredentials…
// still lists all three and unmigrated callers behave exactly as before) and
// readError says WHY. Callers that act on "not configured" must check it.
function glofoxCredsFromConfig(cfg, readError = null) {
  return {
    branchId:      cfg.branch_id      || null,
    apiKey:        cfg.api_key        || null,
    apiToken:      cfg.api_token      || null,
    // PIPELINE5.5e: namespace is required by /Analytics/report and
    // a few v3 endpoints. We had been silently dropping it from
    // every call (Glofox returns 200-but-empty when it's absent on
    // the analytics endpoint). Source of truth: the studio's
    // namespace as it appears in webhook payload.Payload.namespace
    // (e.g. "untstillorgan"). Surface it via settings.glofox.namespace
    // — one row UPDATE per location to backfill.
    namespace:     cfg.namespace      || null,
    // STUDIO-KPI.4: operator-editable trainer-id → display-name map
    // (settings.glofox.trainer_names, via the Glofox settings tab).
    // Overrides API-resolved names in resolveTrainerNames.
    trainerNames:  (cfg.trainer_names && typeof cfg.trainer_names === 'object')
      ? cfg.trainer_names
      : null,
    // REGISTRYREAD.1a: the public deny-list rides on THIS read, so
    // listPublicClasses needs no second read that could fail open.
    hiddenClassKeywords: cfg.hidden_class_keywords ?? null,
    webhookSecret: cfg.webhook_secret || null,
    readError,
  }
}

/**
 * Pull Glofox credentials for a single location.
 * @param {object} db        Service-role Supabase client
 * @param {string} locationId  CRM location uuid
 * @returns {Promise<{branchId, apiKey, apiToken, namespace, trainerNames, hiddenClassKeywords, webhookSecret, readError}>}
 *   Credential fields are null when missing. readError is
 *   'glofox_settings_unreadable' when the settings could not be READ (a DB
 *   blip) — that is not "not configured"; null otherwise. Use
 *   missingGlofoxCredentialsForLocation() for the missing-field names.
 */
export async function glofoxCredentialsForLocation(db, locationId) {
  if (!db || !locationId) return glofoxCredsFromConfig({})
  // INTEG-A2 dual-read: active channel_connections row first, legacy
  // locations.settings.glofox otherwise (same shape either way).
  const { cfg, error } = await readGlofoxConfig(db, locationId)
  if (error) {
    logError('glofox', 'credentials unreadable: the settings read failed (this is not "not configured")', { locationId, err: error })
    return glofoxCredsFromConfig({}, GLOFOX_SETTINGS_UNREADABLE)
  }
  return glofoxCredsFromConfig(cfg)
}

/**
 * Pull Glofox credentials by branch_id (used by the inbound webhook
 * receiver — it knows the branch from the payload before it knows the
 * location). Never throws.
 *
 * @param {object} db
 * @param {string} branchId
 * @returns {Promise<{ creds: (null | {locationId, branchId, apiKey, apiToken, webhookSecret}), error: (object|null) }>}
 *   creds null + error null = no location has this branch (a real answer).
 *   error set = the lookup could not be made (REGISTRYREAD.1a): never
 *   "unknown branch".
 */
export async function readGlofoxCredentialsByBranchId(db, branchId) {
  if (!db || !branchId) return { creds: null, error: null }
  // INTEG-A2 dual-read: the registry indexes (platform,
  // external_account_id), so an active glofox row resolves directly.
  // A registry error answers null here (logged) and falls to legacy.
  const fromRegistry = await findGlofoxConfigByBranchId(db, branchId)
  // More than one studio holds this branch id: an error, never either studio
  // (and never the legacy lookup, which would pick one). The registry logged it.
  if (fromRegistry?.ambiguous) {
    return { creds: null, error: new Error('glofox branch id is held by more than one studio') }
  }
  if (fromRegistry) {
    const cfg = fromRegistry.cfg
    return {
      creds: {
        locationId:    fromRegistry.locationId,
        branchId:      cfg.branch_id      || null,
        apiKey:        cfg.api_key        || null,
        apiToken:      cfg.api_token      || null,
        webhookSecret: cfg.webhook_secret || null,
      },
      error: null,
    }
  }
  // Legacy fallback. settings is JSONB; the @> operator finds rows
  // where the settings tree contains the given subtree. Index on
  // settings (mig 004 GIN if present) keeps this fast even at scale.
  let data
  try {
    const res = await db
      .from('locations')
      .select('id, settings')
      .filter('settings', 'cs', JSON.stringify({ glofox: { branch_id: branchId } }))
      .limit(2)
    if (res.error) return { creds: null, error: res.error }
    data = res.data
  } catch (e) {
    return { creds: null, error: e }
  }
  // Same rule as the registry lookup: two holders is an error, never the first.
  if (data?.length > 1) {
    logError('glofox', 'glofox branch id is held by more than one studio (legacy settings); the webhook is not routed', {
      locationIds: data.map((r) => r.id),
    })
    return { creds: null, error: new Error('glofox branch id is held by more than one studio') }
  }
  const row = data?.[0]
  if (!row) return { creds: null, error: null }
  const cfg = row.settings?.glofox || {}
  return {
    creds: {
      locationId:    row.id,
      branchId:      cfg.branch_id      || null,
      apiKey:        cfg.api_key        || null,
      apiToken:      cfg.api_token      || null,
      webhookSecret: cfg.webhook_secret || null,
    },
    error: null,
  }
}

/**
 * Returns array of friendly field names that are NOT set on a
 * location. Used by the ping endpoint for "tell the operator
 * exactly what to fill in."
 */
export function missingGlofoxCredentialsForLocation(creds) {
  const missing = []
  if (!creds?.branchId)      missing.push('Branch ID')
  if (!creds?.apiKey)        missing.push('API Key')
  if (!creds?.apiToken)      missing.push('API Token')
  // Webhook secret isn't required for outbound calls — only for
  // inbound webhook signature verification. Caller decides whether
  // to flag it as missing.
  return missing
}

/**
 * Outbound Glofox API call with the three required headers
 * sourced from a per-location credentials object.
 *
 * @param {{branchId, apiKey, apiToken}} creds  From glofoxCredentialsForLocation
 * @param {string} pathOrUrl  Path like '/2.0/members?limit=1' OR a full URL
 * @param {RequestInit} options  Standard fetch options (method, body, headers)
 * @returns {Promise<Response>}
 */
// GLOFOX-BACKOFF (2026-05-30) — transient-failure retry. The
// glofox-detail-backfill cron fans out thousands of /members/:id
// calls 5-at-a-time; without a retry on 429 (rate-limit) / 5xx
// (upstream blip) those land as fetch_failed and only get retried a
// whole tick later, slowing coverage. A bounded in-place retry that
// honours Retry-After lets the call succeed within the same tick.
//
// GLOFOXPOSTRETRY.1 — but only where a repeat is safe. A 429 is Glofox
// refusing BEFORE it processes the request, so it is retried for every
// method. A 5xx can come AFTER Glofox processed it (a trial bought, a booking
// made, then the answer lost), so a 5xx is retried only for a read: GET/HEAD,
// or a call that says `retry: 'idempotent'` (the read-POSTs). Every other
// write returns its first 5xx, unless it passes `retry: { verify }`: a dedupe
// read that answers 'landed' | 'absent' | 'unknown' after the backoff and
// before each re-send. Only 'absent' re-sends.
const GLOFOX_MAX_RETRIES = 3
const GLOFOX_RETRYABLE_METHODS = new Set(['GET', 'HEAD'])

/**
 * The retry policy of one glofoxFetch call (GLOFOXPOSTRETRY.1). Pure.
 *   retry: 'idempotent' → 429 and 5xx retried (a read, whatever its method)
 *   retry: 'never'      → 429 retried; a 5xx returned at once
 *   retry: { verify }   → 429 retried; a 5xx re-sent only when verify() says 'absent'
 *   (unset)             → 'idempotent' for GET/HEAD, 'never' for any other method
 * An unknown value throws: it is a programming error, and guessing would
 * either re-send a write or stop retrying a read.
 * @returns {{ mode: 'idempotent'|'never'|'verify', verify?: () => Promise<'landed'|'absent'|'unknown'> }}
 */
export function glofoxRetryPolicy(options = {}) {
  const r = options?.retry
  if (r === 'idempotent' || r === 'never') return { mode: r }
  if (r && typeof r === 'object' && typeof r.verify === 'function') return { mode: 'verify', verify: r.verify }
  if (r !== undefined) throw new TypeError(`glofoxFetch: unknown retry policy ${JSON.stringify(r)}`)
  const method = String(options?.method || 'GET').toUpperCase()
  return { mode: GLOFOX_RETRYABLE_METHODS.has(method) ? 'idempotent' : 'never' }
}

// CREDITSREAD.1 — Glofox headroom, measured. glofoxFetch retried 429/5xx and
// said nothing, so nobody could tell how close we run to Glofox's limit. These
// counters are per server INSTANCE (module scope): a cron reads them with
// glofoxHttpStatsSince(before), which can include a concurrent request on the
// same instance, so a run's numbers mean "at least this run's traffic".
const glofoxHttpCounters = {
  requests: 0,       // HTTP attempts, retries included
  retries: 0,        // attempts after the first
  status_429: 0,     // 429 responses
  status_5xx: 0,     // 5xx responses
  network_errors: 0, // fetch threw
  gave_up: 0,        // calls still 429/5xx after every retry
  aborted: 0,        // calls cancelled by the caller while 429/5xx (retries cut short)
  // GLOFOXPOSTRETRY.1 — writes that answered 5xx:
  unsafe_not_retried: 0, // retry 'never': returned without a re-send
  verify_landed: 0,      // the dedupe read found the first attempt: not re-sent
  verify_absent: 0,      // the dedupe read found nothing: re-sent (a give-up on the last attempt)
  verify_unknown: 0,     // the dedupe read could not tell: not re-sent
}

/** A copy of the instance's Glofox HTTP counters. */
export function glofoxHttpStats() {
  return { ...glofoxHttpCounters }
}

/** Counter deltas since a glofoxHttpStats() snapshot. */
export function glofoxHttpStatsSince(before) {
  const now = glofoxHttpStats()
  const out = {}
  for (const k of Object.keys(now)) out[k] = now[k] - (Number(before?.[k]) || 0)
  return out
}

/**
 * Run a write's dedupe read and count its verdict. Anything but 'landed' or
 * 'absent' (a throw included) is 'unknown', which never re-sends.
 */
async function runGlofoxVerify(verify) {
  let verdict
  try {
    verdict = await verify()
  } catch (err) {
    logWarn('glofox', 'write dedupe read threw; not retried', { err })
    verdict = 'unknown'
  }
  if (verdict === 'absent') { glofoxHttpCounters.verify_absent++; return 'absent' }
  if (verdict === 'landed') { glofoxHttpCounters.verify_landed++; return 'landed' }
  glofoxHttpCounters.verify_unknown++
  return 'unknown'
}

// GLOFOXWRITEJUDGE.1 — the counters above are per instance and only the crons
// (which only read) write them down, so a request-path WRITE's 5xx / 429 /
// no-reply lived only in a log line Vercel keeps for 24 h. A write call that
// ends that way now leaves ONE error_events row (mig 435; storm-guarded,
// never throws; Sentinel's crm.error-events check reads it). Reads never do.
const GLOFOX_WRITE_FAILURE_TEXT = {
  never: 'not re-sent, because Glofox may already have done it',
  unknown: 'not re-sent: the check read could not tell whether it went through',
  gave_up: 'still failing after every retry',
  aborted: 'the caller gave up while Glofox was failing',
  no_reply: 'no reply from Glofox (network error), so the outcome is unknown',
}

/**
 * Is this glofoxFetch call a write? A method other than GET/HEAD whose policy
 * is not 'idempotent' (the read-POSTs), unless the caller marks it readOnly
 * (a read-POST sent once as a write's dedupe read). Pure.
 */
export function isGlofoxWrite(options = {}) {
  if (options?.readOnly === true) return false
  const method = String(options?.method || 'GET').toUpperCase()
  if (GLOFOX_RETRYABLE_METHODS.has(method)) return false
  return glofoxRetryPolicy(options).mode !== 'idempotent'
}

/** The error_events row for a failed Glofox write. Pure; no ids (path label). */
export function glofoxWriteFailureEvent({ method, pathOrUrl, status, attempts, reason }) {
  const m = String(method || 'POST').toUpperCase()
  const path = glofoxPathLabel(pathOrUrl)
  const name = reason === 'no_reply' ? 'glofox_write_no_reply' : status === 429 ? 'glofox_write_429' : 'glofox_write_5xx'
  const answer = reason === 'no_reply' ? 'no reply' : `HTTP ${status}`
  return {
    vercel_id: null,
    runtime: process.env.NEXT_RUNTIME || null,
    route_path: `glofox:${m} ${path}`,
    route_type: 'glofox_write',
    method: m,
    name,
    message: `Glofox ${m} ${path} answered ${answer} after ${attempts} attempt(s); ${GLOFOX_WRITE_FAILURE_TEXT[reason] || reason}`.slice(0, 500),
    digest: null,
  }
}

// error_events' storm guard (30 rows a minute per instance) is shared with
// every unhandled and handled route error. A Glofox outage fails every write,
// so its rows get their own smaller cap and can never use up that budget: past
// it, a minute's further failures are dropped with ONE summary warn (each
// failure still has its own glofox warn line).
export const GLOFOX_WRITE_FAILURE_ROWS_PER_MIN = 5
let glofoxFailureWindowStart = 0
let glofoxFailureWindowCount = 0
let glofoxFailureWindowWarned = false

function mayRecordGlofoxWriteFailure() {
  const now = Date.now()
  if (now - glofoxFailureWindowStart > 60_000) {
    glofoxFailureWindowStart = now
    glofoxFailureWindowCount = 0
    glofoxFailureWindowWarned = false
  }
  if (glofoxFailureWindowCount < GLOFOX_WRITE_FAILURE_ROWS_PER_MIN) {
    glofoxFailureWindowCount++
    return true
  }
  if (!glofoxFailureWindowWarned) {
    glofoxFailureWindowWarned = true
    logWarn('glofox', 'Glofox write-failure rows capped this minute; further failures are only logged', {
      cap: GLOFOX_WRITE_FAILURE_ROWS_PER_MIN,
    })
  }
  return false
}

// Test seam only: the cap is module-level state.
export function _resetGlofoxWriteFailureCapForTests() {
  glofoxFailureWindowStart = 0
  glofoxFailureWindowCount = 0
  glofoxFailureWindowWarned = false
}

async function recordGlofoxWriteFailure(args) {
  try {
    if (!mayRecordGlofoxWriteFailure()) return
    await recordErrorEvent(glofoxWriteFailureEvent(args))
  } catch { /* recordErrorEvent never throws; observability must not change the call's answer */ }
}

const GLOFOX_ID_SEGMENT = [
  /^[0-9a-f]{16,}$/i,                                              // Mongo-style ids
  /^\d{6,}$/,                                                      // numeric ids
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUIDs (v3.0 payment links)
]

/**
 * A Glofox path safe to log: the query dropped (it carries user_id=…) and every
 * id-like segment (16+ hex chars, 6+ digits, or a UUID) replaced by ':id'.
 */
export function glofoxPathLabel(pathOrUrl) {
  let p = String(pathOrUrl || '')
  if (/^https?:\/\//i.test(p)) {
    try { p = new URL(p).pathname } catch { /* keep the raw string */ }
  }
  p = p.split('?')[0]
  return p.split('/').map((seg) => (GLOFOX_ID_SEGMENT.some((re) => re.test(seg)) ? ':id' : seg)).join('/')
}

/**
 * Backoff delay (ms) for a transient Glofox response. Honours a
 * numeric Retry-After (seconds, capped 30s) when present, else
 * exponential 500ms·2^attempt capped at 8s plus jitter. Pure —
 * exported for unit testing.
 */
export function computeGlofoxBackoffMs(attempt, retryAfterSeconds = null) {
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    return Math.min(30_000, retryAfterSeconds * 1000)
  }
  const base = Math.min(8000, 500 * 2 ** attempt)
  return base + Math.floor(Math.random() * 250)
}

// PAYLINK.5b — abortable: a caller (getGlofoxInvoicePaymentLink) that bounds
// the whole call with AbortSignal.timeout() must have that signal bound the
// backoff sleeps too, not just the underlying fetch — otherwise an abort
// mid-retry still leaves the caller waiting out the remaining sleep(s).
// Races the delay against the signal's 'abort' event; never rejects.
export function _glofoxSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const onAbort = () => { clearTimeout(timer); resolve() }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function glofoxFetch(creds, pathOrUrl, options = {}) {
  if (!creds || !creds.branchId || !creds.apiKey || !creds.apiToken) {
    throw new Error('Glofox API credentials missing (need branchId, apiKey, apiToken on the location)')
  }
  const policy = glofoxRetryPolicy(options)
  // The policy and the read marker are ours; fetch never sees them.
  const { retry: _policyOption, readOnly: _readOnlyOption, ...fetchOptions } = options
  const write = isGlofoxWrite(options)
  const method = String(fetchOptions.method || 'GET').toUpperCase()
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${GLOFOX_API_BASE}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`
  const headers = {
    'x-glofox-branch-id': creds.branchId,
    'x-api-key':          creds.apiKey,
    'x-glofox-api-token': creds.apiToken,
    ...(fetchOptions.headers || {}),
  }
  let res
  let attempts = 0
  let aborted = false
  let notResent = null // 'never' | 'landed' | 'unknown': a write's 5xx we chose not to re-send
  for (let attempt = 0; ; attempt++) {
    attempts++
    glofoxHttpCounters.requests++
    try {
      res = await fetch(url, { ...fetchOptions, headers })
    } catch (e) {
      glofoxHttpCounters.network_errors++
      if (write) await recordGlofoxWriteFailure({ method, pathOrUrl, status: 0, attempts, reason: 'no_reply' })
      throw e
    }
    if (res.status === 429) glofoxHttpCounters.status_429++
    else if (res.status >= 500) glofoxHttpCounters.status_5xx++
    // Retry only transient statuses, and only while we have budget.
    if (res.status !== 429 && res.status < 500) break
    const budgetLeft = attempt < GLOFOX_MAX_RETRIES
    // GLOFOXPOSTRETRY.1 — a 5xx on a write may already have been processed.
    // A 'never' write is counted as not re-sent whether or not budget is left
    // (a 5xx after three 429s is still an answer we chose not to repeat).
    const unsafe5xx = res.status >= 500 && policy.mode !== 'idempotent'
    if (unsafe5xx && policy.mode === 'never') {
      glofoxHttpCounters.unsafe_not_retried++
      notResent = 'never'
      break
    }
    // Out of budget: give up, except that a verified write still reads once
    // after its LAST 5xx, only to report a landing (never to re-send).
    if (!budgetLeft && !unsafe5xx) break
    // PAYLINK.5b — an aborted caller (timed out, or otherwise cancelled)
    // stops retrying immediately and returns the last response as-is,
    // rather than sleeping out a full backoff first.
    if (fetchOptions.signal?.aborted) { aborted = true; break }
    const retryAfter = Number(res.headers?.get?.('retry-after'))
    await _glofoxSleep(computeGlofoxBackoffMs(attempt, Number.isFinite(retryAfter) ? retryAfter : null), fetchOptions.signal)
    if (fetchOptions.signal?.aborted) { aborted = true; break }
    // The dedupe read runs AFTER the backoff, so a write Glofox is still
    // committing has had the same time to show up.
    if (unsafe5xx) {
      const verdict = await runGlofoxVerify(policy.verify)
      if (verdict === 'landed') { notResent = 'landed'; break }
      if (!budgetLeft) break // absent or unknown on the last 5xx: a give-up
      if (verdict !== 'absent') { notResent = verdict; break }
    }
    glofoxHttpCounters.retries++
  }
  // CREDITSREAD.1 — one line per call that is STILL failing after its retries
  // (never per retry: a throttled minute would write thousands). No ids.
  // A call the caller cancelled mid-retry did not use its retries, so it is
  // counted apart (aborted) and not logged as a give-up. GLOFOXPOSTRETRY.1 — a
  // write we chose not to re-send is its own line (reason: never | landed |
  // unknown), not a give-up: it used none of its remaining retries.
  let failure = null
  if (aborted) {
    glofoxHttpCounters.aborted++
    failure = 'aborted'
  } else if (notResent) {
    logWarn('glofox', 'Glofox write answered 5xx; not retried', {
      status: res.status, attempts, path: glofoxPathLabel(pathOrUrl), reason: notResent,
    })
    failure = notResent
  } else if (res.status === 429 || res.status >= 500) {
    glofoxHttpCounters.gave_up++
    logWarn('glofox', 'Glofox still failing after retries', {
      status: res.status, attempts, path: glofoxPathLabel(pathOrUrl),
    })
    failure = 'gave_up'
  }
  // GLOFOXWRITEJUDGE.1 — a write's failure outlives the 24 h log window. A
  // write whose check read found it went through ('landed') is a success the
  // caller reports as recovered, so it leaves no failure row.
  if (failure && failure !== 'landed' && write) await recordGlofoxWriteFailure({ method, pathOrUrl, status: res.status, attempts, reason: failure })
  // GLOFOX-SPEC-2026-09 — Glofox's own guidance: "Older endpoints sometimes
  // return a 200 status code with a success field set to false. That
  // indicates a bad request." Each caller judges that per endpoint
  // (interpretBookingResult and friends); the wrapper only NAMES it, so a
  // caller that never looks shows up in the logs as a warning instead of as
  // a silent no-op. Peek at a clone so the caller's own body read is
  // untouched; a non-JSON or unreadable body has nothing to say.
  if (res.status === 200 && typeof res.clone === 'function') {
    try {
      const peek = await res.clone().json()
      if (peek && typeof peek === 'object' && peek.success === false) {
        console.warn(`[glofox] 200 with success:false on ${String(pathOrUrl).split('?')[0]} — Glofox says treat it as a 400 (message_code: ${peek.message_code || 'none'})`)
      }
    } catch { /* not JSON, or the clone was unreadable — nothing to report */ }
  }
  return res
}

// ─────────────────────────────────────────────────────────────
// Per-member API helpers (GLOFOX2.1.11 — Plan A credit detection)
// ─────────────────────────────────────────────────────────────

/**
 * The active + historical credit packs for a Glofox member, as
 * { ok, credits }. `ok: false` is a read that FAILED (429/5xx after
 * glofoxFetch's retries, any other non-2xx, a network throw): "unknown",
 * never "no packs" (MIA-CREDITS.1, CREDITSREAD.1). The old fetchUserCredits,
 * which collapsed a failure into [], is gone (TRIALGRANT.1: no callers were
 * left after CBPCREDITREAD.1).
 */
export async function fetchUserCreditsResult(creds, userId) {
  if (!creds || !userId) return { ok: false, credits: [] }
  try {
    const r = await glofoxFetch(creds, `/2.0/credits?user_id=${encodeURIComponent(userId)}`)
    if (!r.ok) return { ok: false, credits: [] }
    const body = await r.json()
    return { ok: true, credits: Array.isArray(body?.data) ? body.data : [] }
  } catch {
    return { ok: false, credits: [] }
  }
}

/**
 * Fetch a Glofox Membership (the catalog entry, with plans[]) by
 * its id. Optional `cache` Map memoises within a sync run — many
 * members share the same Membership (e.g., everyone on Class Packs
 * shares membership 6512ae6b179d3834bb0b7f78), so the bulk cron
 * benefits from caching across the run.
 *
 * Returns the membership object or null on failure / not-found.
 * Only answers are cached (CREDITSREAD.1), a not-found included: a failed
 * read is retried by the next caller in the run instead of poisoning the
 * cache with null.
 */
export async function fetchMembership(creds, membershipId, cache = null) {
  const { membership } = await fetchMembershipResult(creds, membershipId, cache)
  return membership
}

// CREDITSREAD.1 — ok-aware variant. Only an ANSWER is cached: a failed read
// (429, 5xx, network, bad JSON) used to be cached as null for the whole bulk
// run, so one blip re-labelled every credit member the run touched as
// 'member'. Now the next member in the run simply asks again. A 4xx other
// than 429 (a 404 above all) IS an answer, "no such membership": it is
// { ok: true, membership: null } and cached, so the run asks once.
export async function fetchMembershipResult(creds, membershipId, cache = null) {
  if (!creds || !membershipId) return { ok: false, membership: null }
  if (cache && cache.has(membershipId)) return { ok: true, membership: cache.get(membershipId) }
  try {
    const r = await glofoxFetch(creds, `/2.0/memberships/${encodeURIComponent(membershipId)}`)
    if (r.status >= 400 && r.status < 500 && r.status !== 429) {
      if (cache) cache.set(membershipId, null)
      return { ok: true, membership: null }
    }
    if (!r.ok) return { ok: false, membership: null }
    const membership = await r.json()
    if (cache) cache.set(membershipId, membership)
    return { ok: true, membership }
  } catch {
    return { ok: false, membership: null }
  }
}

/**
 * Fetch a paginated list of leads from a branch via
 * POST /2.1/branches/{branchId}/leads/filter.
 *
 * IMPORTANT (GLOFOX2.4): this endpoint scopes to the LEADS funnel
 * view only — it returns 0 for converted MEMBERs even when
 * lead_status='MEMBER' is in the filter. Confirmed against live
 * Stillorgan data (8129 total members, /leads/filter with MEMBER
 * filter returned 0). For "every user at the studio" use
 * fetchAllMembersPage instead.
 *
 * Kept around for funnel-specific lookups (e.g., "all leads
 * created in the last hour" — useful for Sales pipeline UIs that
 * truly only want leads). Not used by bulk-sync or the cron any
 * more.
 *
 * Per the spec, UserFilters supports:
 *   lead_status: array of LEAD/TRIAL/COLD/MEMBER/NO_SALE_TRIAL/TOUR/NO_SALE_TOUR
 *   source:      array of MEMBER_APP/CLASSPASS/DASHBOARD/etc.
 *   created:     { start, end } — Unix seconds
 *   modified:    { start, end } — Unix seconds
 *   name:        string — searches name/first_name/last_name/email/phone
 *   deleted:     boolean — default false (active users only)
 *
 * Returns { data, total } shape from the response, OR { data: [],
 * total: 0 } on failure. Best-effort.
 */
export async function fetchBranchLeads(creds, filters = {}, pagination = { skip: 0, limit: 50 }) {
  if (!creds || !creds.branchId) return { data: [], total: 0 }
  try {
    const r = await glofoxFetch(
      creds,
      `/2.1/branches/${encodeURIComponent(creds.branchId)}/leads/filter`,
      {
        method: 'POST',
        // A leads filter, not a write: safe to repeat (GLOFOXPOSTRETRY.1).
        retry: 'idempotent',
        body: JSON.stringify({ filters, pagination }),
      },
    )
    if (!r.ok) return { data: [], total: 0 }
    const body = await r.json()
    return {
      data: Array.isArray(body?.data) ? body.data : (Array.isArray(body) ? body : []),
      total: typeof body?.total_count === 'number' ? body.total_count
           : typeof body?.total === 'number' ? body.total
           : null,
      raw: body,
    }
  } catch {
    return { data: [], total: 0 }
  }
}

/**
 * Fetch a paginated page of ALL members at the branch via
 * GET /2.0/members?page=N&limit=M. This is the canonical "every
 * user at the studio" endpoint per Glofox.
 *
 * Empirically confirmed (GLOFOX2.4):
 *   - Returns every user regardless of lead_status (TRIAL / LEAD /
 *     MEMBER / NO_SALE_* etc all in the same response).
 *   - Sorted by `modified` DESC (most recently modified first).
 *     Critical for the daily cron — early-terminate as soon as
 *     we see a member with modified < cutoff to skip the rest.
 *   - Response shape: { object, page, limit, has_more, total_count, data: [...] }
 *   - Uses page+limit (NOT skip+limit). Convert from skip via
 *     page = Math.floor(skip / limit) + 1.
 *
 * Returns { data, total, hasMore } or { data: [], total: 0,
 * hasMore: false } on failure. Best-effort.
 */
export async function fetchAllMembersPage(creds, { page = 1, limit = 50 } = {}) {
  if (!creds || !creds.branchId) return { data: [], total: 0, hasMore: false }
  const safePage = Math.max(1, Math.floor(page))
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100)
  try {
    const r = await glofoxFetch(creds, `/2.0/members?page=${safePage}&limit=${safeLimit}`)
    if (!r.ok) return { data: [], total: 0, hasMore: false }
    const body = await r.json()
    return {
      data: Array.isArray(body?.data) ? body.data : (Array.isArray(body) ? body : []),
      total: typeof body?.total_count === 'number' ? body.total_count
           : typeof body?.total === 'number' ? body.total
           : null,
      hasMore: body?.has_more === true,
    }
  } catch {
    return { data: [], total: 0, hasMore: false }
  }
}

/**
 * Fetch the studio payments report via POST /Analytics/report.
 *
 * Per the spec, the body shape is PaymentsReportRequest:
 *   { branch_id, namespace, start, end, model: 'TransactionsList',
 *     filter: { ReportByMembers: bool, CompareToRanges: bool,
 *               PaymentMethods: [{id}] } }
 *
 * Returns { ok, status, body }. The body shape is
 * PaymentsReportResponse — { TransactionsList: { details: [Transaction] } }
 * by default. The ReportByMembers=true variant isn't documented;
 * surface the raw body so the caller can inspect.
 *
 * PIPELINE5.5d: the OpenAPI example for /Analytics/report always
 * populates filter.PaymentMethods with every documented method
 * type. Earlier callers that omitted it (GLOFOX2.1.19, PIPELINE5.5)
 * received HTTP 200 with TransactionsList.details: []. Strong
 * hypothesis is that filter.PaymentMethods behaves as "match ANY of
 * these methods" and an absent array filters every transaction out.
 * We now default to the full list so omitting it from a call site
 * doesn't silently suppress everything.
 */
const DEFAULT_PAYMENT_METHODS = [
  { id: 'cash' },
  { id: 'credit_card' },
  { id: 'bank_transfer' },
  { id: 'paypal' },
  { id: 'direct_debit' },
  { id: 'complimentary' },
  { id: 'wallet' },
]

export async function fetchPaymentsReport(creds, opts = {}) {
  if (!creds || !creds.branchId) {
    return { ok: false, status: 400, body: { error: 'missing branch credentials' } }
  }
  const startSec = Number.isFinite(opts.start)
    ? opts.start
    : Math.floor((Date.now() - 30 * 86400 * 1000) / 1000)
  const endSec = Number.isFinite(opts.end)
    ? opts.end
    : Math.floor(Date.now() / 1000)
  // Default to the full payment-methods list (see comment on
  // DEFAULT_PAYMENT_METHODS). Caller can pass `paymentMethods: []`
  // to test the unfiltered behaviour explicitly, or pass a subset
  // for narrower reports.
  const paymentMethods = Array.isArray(opts.paymentMethods)
    ? opts.paymentMethods
    : DEFAULT_PAYMENT_METHODS
  // namespace: prefer caller-supplied; fall back to creds.namespace
  // (read from settings.glofox.namespace by glofoxCredentialsForLocation).
  // Glofox returns 200-but-empty when this is missing, so make sure
  // SOMETHING is set rather than silently dropping it from the body.
  const body = {
    branch_id: creds.branchId,
    namespace: opts.namespace || creds.namespace || null,
    start: String(startSec),
    end: String(endSec),
    model: opts.model || 'TransactionsList',
    filter: {
      ReportByMembers: opts.byMembers === true,
      CompareToRanges: false,
      PaymentMethods: paymentMethods,
    },
  }
  try {
    const r = await glofoxFetch(creds, '/Analytics/report', {
      method: 'POST',
      // A report query, not a write: safe to repeat (GLOFOXPOSTRETRY.1).
      retry: 'idempotent',
      body: JSON.stringify(body),
    })
    let parsed
    try { parsed = await r.json() } catch { parsed = null }
    return { ok: r.ok, status: r.status, body: parsed, request_body: body }
  } catch (e) {
    return { ok: false, status: 0, body: { error: e?.message || 'network error' } }
  }
}

// ─────────────────────────────────────────────────────────────
// CRM → Glofox push helpers (GLOFOX3.1 — bidirectional sync)
// ─────────────────────────────────────────────────────────────
//
// Three operations needed for the bidirectional model the
// operator chose (per-flow opt-in, not blanket every-contact):
//
//   1. Search by email — dup detection on every CRM contact
//      create (link existing Glofox member rather than duplicate)
//   2. Register a new Glofox member — when an opt-in flow
//      (booking form, event with checkbox, manual button) wants
//      a fresh Glofox account
//   3. Purchase a membership — pair with register() so new
//      accounts land with the studio's trial product attached
//
// Plus a helper for the LocationForm picker to list available
// memberships at the studio (operator chooses which one to use
// as the trial).

/**
 * Search Glofox for a member by email and/or phone via the v3 namespace
 * search (`POST /v3.0/namespaces/members/retrieve`).
 *
 * GLOFOX-SPEC-2026-09 — the September 2026 spec added `phone` (E.164,
 * exact match against the member's normalised number) beside `email`.
 * Send one or both; Glofox ANDs them. Phone searches return `MEMBER` rows
 * only (leads and cancelled included, staff excluded) and never a member
 * whose stored phone could not be normalised. The phone is normalised
 * here with toMobileE164 (the public funnels' own gate), so a landline or
 * placeholder is "no usable phone", not a query.
 *
 * Returns { found, member, error }. found=true with a member object means
 * a Glofox account for this identity already exists. What that entitles
 * the caller to do is the CALLER's rule: an email match may be linked; a
 * phone-only match must not be (couples share numbers — PERSON-ACCT.9).
 *
 * `retry: 'never'` (GLOFOXPOSTRETRY.1) makes every request ONE attempt: a
 * write's dedupe read (registerGlofoxMember) must answer at once, not stall
 * behind nested backoffs. The default keeps the search's retries.
 */
export async function searchGlofoxMember(creds, { email, phone, retry = 'idempotent' } = {}) {
  const lc = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null
  const e164 = typeof phone === 'string' ? toMobileE164(phone) : null
  if (!creds?.branchId || (!lc && !e164)) {
    return { found: false, member: null, error: 'missing args' }
  }
  // Response shapes vary by endpoint — accept the common ones.
  const rowsOf = (body) => Array.isArray(body?.data) ? body.data
    : Array.isArray(body?.members) ? body.members
    : Array.isArray(body) ? body
    : (body && typeof body === 'object' && body._id ? [body] : [])
  // Match the exact identity we asked for: email case-insensitive, phone by
  // NORMALISED value (v3 returns E.164; the 2.x lists return the raw string
  // the member typed, e.g. "0830000186"). The searches are documented as
  // exact; this defends against a fuzzy upstream match ever passing as a
  // person match. Rows are given `_id` (v3 spells it `id`) so every caller
  // can link on `member._id` whichever endpoint answered.
  const matches = (rows) => rows
    .filter(c => (!lc || (typeof c?.email === 'string' && c.email.toLowerCase() === lc))
      && (!e164 || (typeof c?.phone === 'string' && toMobileE164(c.phone) === e164)))
    .map(c => (c._id || !c.id) ? c : { ...c, _id: String(c.id) })
  const verdict = (exact) => {
    if (exact.length === 1) return { found: true, member: exact[0], error: null }
    if (exact.length > 1) {
      // Multiple Glofox accounts for one identity — operator review.
      return { found: true, member: exact[0], error: 'multiple_glofox_matches', allMatches: exact }
    }
    return { found: false, member: null, error: null }
  }
  const httpErr = (r) => ({ found: false, member: null, error: `Glofox HTTP ${r.status}` })

  try {
    const filter = {}
    if (lc) filter.email = lc
    if (e164) filter.phone = e164
    const r = await glofoxFetch(creds, '/v3.0/namespaces/members/retrieve', {
      method: 'POST',
      // A search, not a write: safe to repeat (GLOFOXPOSTRETRY.1), unless a
      // write's dedupe read asks for ONE attempt (retry: 'never').
      retry: retry === 'never' ? 'never' : 'idempotent',
      // A search even when sent once: never recorded as a failed write.
      readOnly: true,
      body: JSON.stringify(filter),
    })
    if (r.ok) return verdict(matches(rowsOf(await r.json())))
    if (r.status !== 401 && r.status !== 403) return httpErr(r)

    // Live probe 2026-09-12: the namespace search answers 401 for our
    // integrator in EVERY shape (email-only included) while every other v3
    // endpoint we use still works; the last prod call that succeeded was
    // 7 Sep, the spec re-drop landed 12 Sep. Glofox has been asked. Until
    // it is re-enabled, fall back to the endpoints we ARE authorised for,
    // both verified live against one member's account:
    //   email → the documented `GET /2.1/branches/{id}/users?filters[email]=`
    //           (exact, one row);
    //   phone → `GET /2.0/members?phone=`, which matches the RAW stored
    //           string — so try the national spelling first ("0830000186"
    //           is what Glofox held), then the E.164 forms. Stop at the
    //           first hit. `filters[phone]` on 2.1 is ignored (returns all).
    const b = encodeURIComponent(creds.branchId)
    if (lc) {
      const r2 = await glofoxFetch(creds, `/2.1/branches/${b}/users?${encodeURIComponent('filters[email]')}=${encodeURIComponent(lc)}`, { retry })
      if (!r2.ok) return httpErr(r2)
      return verdict(matches(rowsOf(await r2.json())))
    }
    for (const spelling of phoneSpellingsForGlofox(e164)) {
      const r2 = await glofoxFetch(creds, `/2.0/members?phone=${encodeURIComponent(spelling)}&limit=20`, { retry })
      if (!r2.ok) return httpErr(r2)
      const exact = matches(rowsOf(await r2.json()))
      if (exact.length > 0) return verdict(exact)
    }
    return { found: false, member: null, error: null }
  } catch (e) {
    return { found: false, member: null, error: e?.message || 'search failed' }
  }
}

/**
 * The spellings a Glofox member record may hold for one E.164 mobile, in
 * the order worth asking `/2.0/members?phone=` (raw-string match): the
 * national trunk form first (what Glofox held for the live probe), then
 * the +CC and bare-CC forms, then the trunkless national digits.
 * Pure — exported for tests.
 */
export function phoneSpellingsForGlofox(e164) {
  if (typeof e164 !== 'string' || !e164.startsWith('+')) return []
  const digits = e164.slice(1)
  const out = []
  for (const cc of ['353', '44']) {
    if (digits.startsWith(cc)) {
      const national = digits.slice(cc.length)
      out.push(`0${national}`, e164, digits, national)
      return out
    }
  }
  return [e164, digits]
}

/**
 * Search Glofox for a member by email — the email-only face of
 * searchGlofoxMember, kept so every existing caller (and their mocks)
 * is untouched. Returns { found, member, error }; found=true means LINK
 * rather than create.
 */
export async function searchGlofoxByEmail(creds, email, { retry } = {}) {
  if (typeof email !== 'string' || !email.trim()) {
    return { found: false, member: null, error: 'missing args' }
  }
  return searchGlofoxMember(creds, { email, ...(retry ? { retry } : {}) })
}

export const GLOFOX_EMAIL_IN_USE = 'EMAIL_ALREADY_IN_USE'

/** Glofox's "that email already has an account" refusal (seen live as a
 *  200 success:false LOGIN_ALREADY_IN_USE,EMAIL_ALREADY_IN_USE, with
 *  message_code null and the same words in message and errors[]). */
function isGlofoxEmailInUse(body) {
  if (!body || typeof body !== 'object') return false
  const errs = Array.isArray(body.errors) ? body.errors : []
  return [body.message_code, body.message, body.error, body.code, ...errs]
    .some((v) => typeof v === 'string' && /EMAIL_ALREADY_IN_USE/i.test(v))
}

/**
 * GLOFOXWRITEJUDGE.1 — judge a POST /2.0/register answer. Pure.
 *
 * Glofox: "older endpoints sometimes return a 200 with success:false; that is
 * a bad request". Seen live on register (June 2026: the content-type bug's
 * "The first name field is required., …"; August: EMAIL_ALREADY_IN_USE). The
 * live success shape is { success: true, user: { _id } } (27/27 prod rows).
 * A success therefore needs a 2xx, success !== false AND a member id; anything
 * else is { ok: false, code, error } with Glofox's own words in `error`.
 *   code: 'EMAIL_ALREADY_IN_USE' | Glofox's message_code | 'REGISTER_REFUSED'
 *         | 'HTTP_<status>' | 'NO_MEMBER_ID'
 */
export function interpretRegisterResult({ httpOk, httpStatus = null, body } = {}) {
  const b = body && typeof body === 'object' ? body : null
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  if (!httpOk || b?.success === false) {
    const errs = Array.isArray(b?.errors) ? b.errors.map(str).filter(Boolean) : []
    const words = str(b?.error) || str(b?.message) || str(b?.message_code) || (errs.length ? errs.join('; ') : null)
    const code = isGlofoxEmailInUse(b)
      ? GLOFOX_EMAIL_IN_USE
      : (str(b?.message_code) || (httpOk ? 'REGISTER_REFUSED' : `HTTP_${httpStatus}`))
    return { ok: false, member: null, code, error: (words || (httpOk ? 'Glofox refused the registration without saying why' : `Glofox HTTP ${httpStatus}`)).slice(0, 300) }
  }
  const member = b?.user || b?.data || b
  const id = member?._id || member?.id
  if (!id) return { ok: false, member: null, code: 'NO_MEMBER_ID', error: 'Glofox answered without a member id' }
  return { ok: true, member: member._id ? member : { ...member, _id: String(id) }, code: null, error: null }
}

/**
 * Register a new Glofox member via POST /2.0/register.
 *
 * Required body fields per the spec: first_name, last_name, email,
 * type='MEMBER', lead_status, password. Optional: phone, birth,
 * emergency_contact, consent.
 *
 * Returns { ok, member, error, code?, glofox_response? }; ok needs a member
 * id (interpretRegisterResult). member._id is the new
 * glofox_member_id we write to the CRM contact row.
 *
 * Best-effort: API failures return ok:false with the error
 * message; caller decides how to surface (audit row + Review tab).
 *
 * GLOFOXPOSTRETRY.1 — after a 5xx it re-sends only once an email search
 * finds no account; one it finds comes back as
 * { ok: true, member, error: null, glofox_response: null, recovered: 'landed_after_5xx' }.
 */
export async function registerGlofoxMember(creds, payload) {
  if (!creds?.branchId) {
    return { ok: false, member: null, error: 'missing branchId' }
  }
  if (!payload?.first_name || !payload?.last_name || !payload?.email || !payload?.password) {
    return { ok: false, member: null, error: 'missing required fields (first_name, last_name, email, password)' }
  }
  const body = {
    first_name: payload.first_name,
    last_name: payload.last_name,
    email: String(payload.email).trim().toLowerCase(),
    type: 'MEMBER',
    lead_status: payload.lead_status || 'LEAD',
    password: payload.password,
    ...(payload.phone ? { phone: payload.phone } : {}),
    ...(payload.birth ? { birth: payload.birth } : {}),
    ...(payload.emergency_contact ? { emergency_contact: payload.emergency_contact } : {}),
    ...(payload.consent ? { consent: payload.consent } : {}),
  }
  // GLOFOXPOSTRETRY.1 — a 5xx can come after Glofox created the account. Before
  // a re-send, search the email (the caller already found none before this
  // POST, so a hit now is the account we just made, with the password we
  // sent): found → return it, no re-send; none → re-send; search failed, or
  // more than one account (no guessing which) → the 5xx stands (never create
  // on a failed search). Glofox would refuse a second account on the email
  // anyway (EMAIL_ALREADY_IN_USE), but as a failure that left the contact
  // unlinked.
  let landedMember = null
  let verifiedAbsent = false
  const verifyRegistered = async () => {
    const s = await searchGlofoxByEmail(creds, body.email, { retry: 'never' })
    if (s.error) return 'unknown'
    if (s.found && s.member?._id) { landedMember = s.member; return 'landed' }
    verifiedAbsent = true
    return 'absent'
  }
  try {
    const r = await glofoxFetch(creds, '/2.0/register', {
      method: 'POST',
      retry: { verify: verifyRegistered },
      // MUST set this: without it fetch sends the body as text/plain and Glofox
      // never parses the JSON, rejecting every field as "required" (and the new
      // member is never created → the booking dead-ends in staff review). Mirrors
      // createBooking, the working POST.
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (landedMember) return { ok: true, member: landedMember, error: null, glofox_response: null, recovered: 'landed_after_5xx' }
    let parsed
    try { parsed = await r.json() } catch { parsed = null }
    // A re-send after a read that found no account, refused because the
    // email is now in use: the first attempt landed after that read. Search
    // once more (one attempt) and link only an unambiguous single account.
    if (verifiedAbsent && isGlofoxEmailInUse(parsed)) {
      const s = await searchGlofoxByEmail(creds, body.email, { retry: 'never' })
      if (!s.error && s.found && s.member?._id) {
        return { ok: true, member: s.member, error: null, glofox_response: parsed, recovered: 'landed_after_5xx' }
      }
    }
    // GLOFOXWRITEJUDGE.1 — judged on the body, not the HTTP status: a 200
    // success:false is Glofox refusing. `code` lets the caller act on
    // EMAIL_ALREADY_IN_USE (search and link) instead of filing "unknown".
    const verdict = interpretRegisterResult({ httpOk: r.ok, httpStatus: r.status, body: parsed })
    if (!verdict.ok) {
      return { ok: false, member: null, code: verdict.code, error: verdict.error, glofox_response: parsed }
    }
    return { ok: true, member: verdict.member, error: null, glofox_response: parsed }
  } catch (e) {
    return { ok: false, member: null, error: e?.message || 'network error' }
  }
}

/**
 * Update an existing Glofox member via PUT /2.0/members/{userId}.
 *
 * Per the spec: "Only send the fields you want to change". We
 * pass through whatever the caller hands us, no field-shape
 * validation (caller is responsible for sending the right keys).
 */
export async function updateGlofoxMember(creds, userId, patch) {
  if (!creds?.branchId || !userId) {
    return { ok: false, error: 'missing args' }
  }
  if (!patch || typeof patch !== 'object' || Object.keys(patch).length === 0) {
    return { ok: false, error: 'empty patch' }
  }
  try {
    const r = await glofoxFetch(creds, `/2.0/members/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      // GLOFOXPOSTRETRY.1 — explicit, like every write. No callers today.
      retry: 'never',
      body: JSON.stringify(patch),
    })
    let parsed
    try { parsed = await r.json() } catch { parsed = null }
    if (!r.ok) {
      return { ok: false, error: parsed?.error || parsed?.message || `Glofox HTTP ${r.status}`, glofox_response: parsed }
    }
    return { ok: true, glofox_response: parsed }
  } catch (e) {
    return { ok: false, error: e?.message || 'network error' }
  }
}

/**
 * TRIALGRANT.1 — judge a membership purchase
 * (POST /2.2/branches/{b}/users/{u}/memberships/{m}/plans/{p}/purchase).
 *
 * Glofox's spec (v2.3.0) answers 200 with { success, message, message_code,
 * status: 'SUCCESS' | 'PENDING-INTENT' | 'ERROR', invoice_id }, and its own
 * guidance says older endpoints 200 with success:false for a bad request.
 * So HTTP ok alone is not a purchase. Granted = a 2xx whose body does not
 * say success:false and whose status is neither ERROR nor PENDING-INTENT (a
 * payment still awaiting action is not a usable credit yet; any case, `_` or
 * `-`).
 *
 * A clean 2xx with neither field is granted: the /start mint path has run on
 * this call for months (27/27 new accounts in the 90 days to 30 Sep 2026 got
 * their €0 trial invoice). Its body shape is logged so the real success shape
 * can be pinned: MIA-BOOK.3's lesson, where the booking id sat one level
 * down for fourteen months because nobody printed the shape.
 *
 * Pure apart from that one log line.
 * @returns {{ granted: boolean, messageCode: string|null, purchaseStatus: string|null, invoiceId: string|null, message: string|null }}
 */
export function interpretPurchaseResult({ httpOk, httpStatus = null, body } = {}) {
  const b = body && typeof body === 'object' ? body : {}
  const str = (v) => (typeof v === 'string' && v ? v : null)
  const messageCode = str(b.message_code)
  const purchaseStatus = str(b.status)
  const invoiceId = str(b.invoice_id)
  const message = str(b.message)
  // Compared normalised: Glofox spells the pending state both PENDING-INTENT
  // (this endpoint's spec) and PENDING_INTENT (invoices). purchaseStatus
  // itself stays as Glofox sent it, for the card and the logs.
  const statusKey = purchaseStatus ? purchaseStatus.toUpperCase().replace(/_/g, '-') : null
  const refused = b.success === false || statusKey === 'ERROR' || statusKey === 'PENDING-INTENT'
  const granted = !!httpOk && !refused
  if (granted && b.success === undefined && purchaseStatus === null) {
    logWarn('glofox', 'membership purchase 2xx without success/status; extend interpretPurchaseResult', { httpStatus, shape: describeBodyShape(body) })
  }
  return { granted, messageCode, purchaseStatus, invoiceId, message }
}

/**
 * Purchase a membership for a member via the cart-less direct
 * purchase endpoint:
 *   POST /2.2/branches/{branchId}/users/{userId}/memberships/{membershipId}/plans/{planCode}/purchase
 *
 * Used right after registerGlofoxMember to attach the studio's trial
 * membership to a fresh account (glofox-push.js), and by the approve path
 * of a needs_credit_grant card (agent/trial-grant.js). Per-location trial
 * config: the glofox connection's trial_membership_id + trial_plan_code.
 *
 * Returns { ok, error?, http_status, message_code, purchase_status,
 * invoice_id, glofox_response }. TRIALGRANT.1: `ok` is the PURCHASE
 * (interpretPurchaseResult), not the HTTP status; `error` is set only when
 * !ok.
 * GLOFOXPOSTRETRY.1: outcome_unknown: true when Glofox gave no clear answer
 * (a network error or a 5xx); the purchase is never re-sent after a 5xx.
 */
export async function purchaseGlofoxMembership(creds, userId, membershipId, planCode, opts = {}) {
  const none = { http_status: null, message_code: null, purchase_status: null, invoice_id: null }
  if (!creds?.branchId || !userId || !membershipId || !planCode) {
    return { ok: false, error: 'missing args', ...none }
  }
  const path = `/2.2/branches/${encodeURIComponent(creds.branchId)}/users/${encodeURIComponent(userId)}/memberships/${encodeURIComponent(membershipId)}/plans/${encodeURIComponent(planCode)}/purchase`
  try {
    const r = await glofoxFetch(creds, path, {
      method: 'POST',
      // GLOFOXPOSTRETRY.1 — NEVER re-sent after a 5xx. Glofox has no dedupe on
      // a purchase, and a 5xx can come after it has bought: a re-send stacks a
      // second trial. A 5xx is outcome_unknown instead (below), which
      // grantTrialBeforeBooking refuses to buy over unless credits show.
      retry: 'never',
      // Declare the JSON body's content-type (as createBooking/register do).
      // The trial purchase is the next call after register in the booking flow;
      // the body is empty today, but set it so Glofox can't ignore a body we
      // later add — the exact class of bug that broke registration.
      headers: { 'Content-Type': 'application/json' },
      // TRIALSTARTDATE.1 (closed, Richard 20 Oct 2026): no start_date. The
      // v2.3.0 spec marks it required, but Glofox accepts {} and starts the
      // membership at once (a live trial bought this way on 17 Oct went
      // SUCCESS and was booked against). Its format was never verified, so
      // adding one is a money-path guess: see docs/BACKLOG.md.
      body: JSON.stringify(opts.body || {}),
    })
    let parsed
    try { parsed = await r.json() } catch { parsed = null }
    const v = interpretPurchaseResult({ httpOk: r.ok, httpStatus: r.status, body: parsed })
    const out = {
      ok: v.granted,
      http_status: r.status,
      message_code: v.messageCode,
      purchase_status: v.purchaseStatus,
      invoice_id: v.invoiceId,
      glofox_response: parsed,
    }
    if (!v.granted) out.error = v.message || v.messageCode || (v.purchaseStatus ? `purchase ${v.purchaseStatus}` : `Glofox HTTP ${r.status}`)
    // A 5xx may come after Glofox processed the purchase: like no reply at
    // all, it says nothing about whether the trial was bought.
    if (r.status >= 500) out.outcome_unknown = true
    return out
  } catch (e) {
    return { ok: false, error: e?.message || 'network error', ...none, http_status: 0, outcome_unknown: true }
  }
}

/**
 * List the membership catalog at the studio via GET /2.0/memberships.
 *
 * Used by the LocationForm trial-membership picker — operator
 * picks one (membership + plan_code combo) to use as the trial
 * product for new Glofox accounts at this location.
 *
 * Returns { ok, memberships: [{ _id, name, plans: [{ code, type, price }] }] }
 * or { ok: false, error }.
 */
export async function listGlofoxMemberships(creds) {
  if (!creds?.branchId) return { ok: false, error: 'missing branchId', memberships: [] }
  try {
    const r = await glofoxFetch(creds, '/2.0/memberships')
    if (!r.ok) return { ok: false, error: `Glofox HTTP ${r.status}`, memberships: [] }
    const body = await r.json()
    const items = Array.isArray(body?.data) ? body.data
                : Array.isArray(body) ? body
                : []
    const memberships = items.map(m => ({
      _id: String(m?._id || ''),
      name: String(m?.name || ''),
      trial: m?.trial === true,
      plans: Array.isArray(m?.plans) ? m.plans.map(p => ({
        code: String(p?.code || ''),
        type: String(p?.type || ''),
        price: Number(p?.price) || 0,
        name: String(p?.name || ''),
      })).filter(p => p.code) : [],
    })).filter(m => m._id)
    return { ok: true, memberships }
  } catch (e) {
    return { ok: false, error: e?.message || 'network error', memberships: [] }
  }
}

/**
 * Generate a one-time passcode for a new Glofox account. Used as
 * the initial password on /2.0/register. It is returned once to the
 * caller and never stored or sent (PASSCODEREAD.1, mig 651): the desk
 * Create-in-Glofox button shows it to the staff member who pressed it,
 * and anyone else sets their own password with Glofox's "Forgot password?".
 *
 * Glofox enforces a multi-class password policy (live failure 2026-06-30:
 * PASSWORD_RULE_LOWER_CASE — the old uppercase+digits-only alphabet could
 * never produce a lowercase letter, so every brand-new lead's account
 * creation failed). Every output is now GUARANTEED to contain >=1 lowercase,
 * >=1 uppercase, >=1 digit, and a hyphen (the special char Glofox already
 * accepted). 8 alphanumeric chars, hyphenated XXXX-XXXX for readability
 * (e.g. 'Abc4-K7np'). Crypto-random. Visually-ambiguous chars (0/O/o, 1/I/l)
 * are excluded from every class so the member can retype it.
 */
export function generateGlofoxPasscode() {
  const UPPER = 'ABCDEFGHJKMNPQRSTUVWXYZ' // A-Z minus I, L, O
  const LOWER = 'abcdefghijkmnpqrstuvwxyz' // a-z minus l, o
  const DIGIT = '23456789' // 2-9 minus 0, 1
  const ALL = UPPER + LOWER + DIGIT
  const pick = (str) => str[randIndex(str.length)]

  // One guaranteed char from each class (deterministic, so no output can ever
  // miss a class), then fill the rest from the union and shuffle.
  const chars = [pick(UPPER), pick(LOWER), pick(DIGIT)]
  while (chars.length < 8) chars.push(pick(ALL))
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randIndex(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  // XXXX-XXXX — the hyphen doubles as the special char Glofox already accepts.
  return chars.slice(0, 4).join('') + '-' + chars.slice(4).join('')
}

/**
 * Crypto-strong, unbiased integer in [0, n). Rejection-samples a byte so there
 * is no modulo bias (the old `byte % 31` slightly favoured low indices). Uses
 * the global Web Crypto API (Edge/Node 18+/browser) with a Math.random
 * fallback. n must be <= 256.
 */
function randIndex(n) {
  const limit = Math.floor(256 / n) * n // largest multiple of n <= 256
  const buf = new Uint8Array(1)
  const hasCrypto = typeof crypto !== 'undefined' && crypto.getRandomValues
  for (;;) {
    if (hasCrypto) crypto.getRandomValues(buf)
    else buf[0] = Math.floor(Math.random() * 256)
    if (buf[0] < limit) return buf[0] % n
  }
}

/**
 * UIX-P3b — the BookingRequest model value for booking a member into
 * a class. LIVE-PROBED 2026-06-11 (booking_dryrun): POST /2.0/bookings
 * with { user_id, event_id } resolved (no WRONG_URL — bookings exist
 * on this tier) but validation answered "The model field is required.,
 * The model id field is required." and did NOT flag user_id — so the
 * real shape is { user_id, model, model_id } (polymorphic target).
 * LIVE-CONFIRMED 2026-06-11: the operator's real class booking
 * SUCCEEDED via the book route's self-discovery sweep after 'Event'
 * failed the enum ("The selected model is invalid") — so the
 * accepted token is one of the lowercase candidates. 'event' is the
 * sweep's preferred event-family value; if Glofox's enum actually
 * uses a different spelling the self-discovery fallback in
 * /api/glofox/classes/book still corrects it at runtime (one ~4s
 * sweep), so a wrong constant degrades to slow, never broken.
 */
export const GLOFOX_BOOKING_MODEL = 'event'

/**
 * Create a booking on behalf of a member via /2.0/bookings.
 *
 * Body is passed through verbatim — per the 2026-06-11 dry-run the
 * accepted shape is { user_id, model, model_id } (see
 * GLOFOX_BOOKING_MODEL above; the old { user_id, event_id } guess
 * fails validation). Glofox enforces capacity, double-book
 * prevention, and waitlist behaviour server-side — error responses
 * include a message_code (e.g. YOU_HAVE_BOOKED_FOR_THIS_EVENT,
 * EVENT_HAS_BEEN_CANCELLED) so the caller can surface what went wrong.
 *
 * Returns the parsed JSON response. status + ok hoisted onto the
 * return so the operator-facing endpoint can route on them.
 *
 * GLOFOXPOSTRETRY.1 — after a 5xx it re-sends only once a read of the member's
 * bookings shows the booking did not land; a landed one comes back as
 * { ok: true, status: 200, body: { success: true, Booking }, recovered: 'landed_after_5xx' }.
 */
export async function createBooking(creds, bookingRequest) {
  if (!creds || !bookingRequest) return { ok: false, status: 400, body: { error: 'missing args' } }
  // GLOFOXPOSTRETRY.1 — a 5xx can come after Glofox booked. Before a re-send,
  // read the member's bookings: landed → report it booked (no re-send);
  // absent → re-send (Glofox's own member+event dedupe is the second net);
  // unknown → no re-send, the 5xx goes to the caller's failure lane. Without
  // both ids there is nothing to check, so a 5xx is final.
  const userId = bookingRequest.user_id
  const eventId = bookingRequest.model_id ?? bookingRequest.event_id
  let landed = null
  // Before the first send: a booking created from here on is this call's.
  const sentAt = Date.now()
  const verifyBooked = async () => {
    const v = await findLandedBooking(creds, userId, eventId, { sentAt })
    if (v.state === 'landed') landed = v.booking
    return v.state
  }
  try {
    const r = await glofoxFetch(creds, '/2.0/bookings', {
      method: 'POST',
      retry: userId && eventId ? { verify: verifyBooked } : 'never',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bookingRequest),
    })
    if (landed) {
      // Shaped like Glofox's own success body ({ success, Booking }), so
      // interpretBookingResult reads it as booked with the found id.
      return { ok: true, status: 200, body: { success: true, Booking: landed }, recovered: 'landed_after_5xx' }
    }
    let body
    try { body = await r.json() } catch { body = null }
    return { ok: r.ok, status: r.status, body }
  } catch (e) {
    return { ok: false, status: 0, body: { error: e?.message || 'network error' } }
  }
}

export const GLOFOX_ALREADY_BOOKED_CODE = 'YOU_HAVE_BOOKED_FOR_THIS_EVENT'

/**
 * Interpret a createBooking result. Glofox returns HTTP 200 with a
 * failure body (message_code YOU_HAVE_NO_CREDITS_LEFT — seen live
 * 2026-07-27) when the member cannot book, so HTTP ok alone is NOT
 * booking success.
 *
 * MIA-BOOK.2 — but an id-REQUIRED rule is too strict the other way:
 * Glofox's live success body has NEVER matched the harvest shapes below
 * (0/9 historical funnel bookings captured an id; one member on
 * 2026-07-28 booked fine on a 200 we then mislabelled a failure). So:
 *   - a 2xx WITH a message code, or with `success: false`, is only booked
 *     when an id came back too
 *     (the 200-with-error shape — the no-credits case stays a failure);
 *   - a CLEAN 2xx (no message code) is booked, id or not — the id is a
 *     reconciliation bonus, never the success gate. When a clean 2xx has
 *     no harvestable id we log the body keys once so the real success
 *     shape can be added to the harvest list.
 *
 * MIA-BOOK.3 — that log answered it: prod printed `body keys: success,Booking`
 * on every clean-2xx booking (2026-09-08). The id was never absent, it sat one
 * level down under a PascalCase wrapper. Glofox spells the booking id `_id` on
 * the /2.0/bookings GET item and `id` on the webhook payload (see
 * src/lib/class-bookings.js), so the wrapper is read with both spellings. The
 * diagnostic now prints one level down too — printing only top-level keys is
 * why proving where the id lived took a second incident.
 *
 * `alreadyBooked` flags Glofox's server-side member+event dedupe:
 * `booked` stays false (no new booking id comes back), but most callers
 * should treat it as success — the member IS in the class (e.g. a re-run
 * whose first attempt landed, or staff booked manually before approving
 * a pending fallback card).
 *
 * Returns { booked, bookingId, messageCode, alreadyBooked }.
 */
export function interpretBookingResult(result) {
  const body = result?.body
  const bookingId = body?._id || body?.id || body?.booking_id
    || body?.data?._id || body?.data?.id
    || body?.Booking?._id || body?.Booking?.id
    || null
  const messageCode = body?.message_code || body?.message || null
  const alreadyBooked = messageCode === GLOFOX_ALREADY_BOOKED_CODE
  // GLOFOXWRITEJUDGE.1 — Glofox's own rule: an older endpoint's 200 with
  // success:false is a bad request. Like a message code, it needs an id to
  // count as booked. (Every failure body seen live also carried a code; this
  // closes the corner the staff Book panel used to check by hand.)
  const failureSignal = !!messageCode || body?.success === false
  const booked = !!result?.ok && (!failureSignal || !!bookingId)
  if (booked && !bookingId) {
    console.warn(`[glofox] booking 2xx without a harvestable id — extend the harvest shapes. ${describeBodyShape(body)}`)
  }
  return { booked, bookingId, messageCode, alreadyBooked }
}

/**
 * One-line shape sketch of an unrecognised booking body: top-level keys plus
 * the keys of each object-valued property, so an unknown wrapper is readable
 * from the log line alone rather than needing another production incident.
 * Pure; one level deep on purpose (a booking body is small, a log line is not
 * a dump).
 */
function describeBodyShape(body) {
  if (!body || typeof body !== 'object') return `body keys: ${typeof body}`
  const keys = Object.keys(body)
  if (!keys.length) return 'body keys: empty'
  const nested = keys
    .filter((k) => body[k] && typeof body[k] === 'object' && !Array.isArray(body[k]))
    .map((k) => `${k} keys: ${Object.keys(body[k]).join(',') || 'empty'}`)
  return [`body keys: ${keys.join(',')}`, ...nested].join('; ')
}

/**
 * UIX-P3b — upcoming classes for the unified inbox's Book tab.
 *
 * VERIFIED against the live Stillorgan branch
 * (/api/glofox/probe?check=events_discovery, 2026-06-11):
 * GET /2.0/events?start=<unix-secs>&end=<unix-secs>&limit=N → 200 with
 * { object:'list', page, limit, has_more, total_count, data:[event] };
 * the time window is honoured (windowed and unwindowed calls return
 * different first items). Event fields seen live: _id, name,
 * description, time_start, duration, size, booked, waiting, trainers,
 * active, private, booking_status, program_obj, …
 * (/2.0/calendar does NOT exist on this tier — WRONG_URL.)
 *
 * GLOFOX-SPEC-2026-09 — reads the branch-scoped
 * `GET /2.0/branches/{branchId}/events`; the bare `/2.0/events` is
 * deprecated in the spec ("use the branch path with the same query
 * parameters; this path remains supported").
 *
 * Returns { ok, status, body, events } — events is body.data or [].
 */
export async function fetchUpcomingEvents(creds, { start, end, limit = 100 } = {}) {
  if (!creds) return { ok: false, status: 400, body: { error: 'missing creds' }, events: [] }
  const now = Math.floor(Date.now() / 1000)
  const qs = new URLSearchParams({
    start: String(start ?? now),
    end:   String(end ?? now + 7 * 86400),
    limit: String(limit),
  })
  try {
    const r = await glofoxFetch(creds, `/2.0/branches/${encodeURIComponent(creds.branchId)}/events?${qs.toString()}`)
    let body
    try { body = await r.json() } catch { body = null }
    const events = Array.isArray(body?.data) ? body.data : []
    return { ok: r.ok, status: r.status, body, events }
  } catch (e) {
    return { ok: false, status: 0, body: { error: e?.message || 'network error' }, events: [] }
  }
}

/**
 * Cancel a booking via POST /booking/{bookingId}/user/{userId}/cancel.
 * Studios can configure "no cancellation allowed within X hours of class"
 * — Glofox returns the rule violation message in the response body.
 *
 * GLOFOXPOSTRETRY.1 — after a 5xx it re-sends only while a read of the
 * member's bookings shows the booking still live; one that reads cancelled
 * comes back as { ok: true, status: 200, body: { success: true }, recovered: 'landed_after_5xx' }.
 */
export async function cancelBooking(creds, bookingId, userId) {
  if (!creds || !bookingId || !userId) {
    return { ok: false, status: 400, body: { error: 'missing args' } }
  }
  // GLOFOXPOSTRETRY.1 — a 5xx can come after Glofox cancelled. Before a
  // re-send, read the member's bookings: this booking cancelled → ok, no
  // re-send; still live → re-send; not found or unreadable → the 5xx stands.
  let cancelled = false
  const verifyCancelled = async () => {
    const state = await findBookingCancelState(creds, userId, bookingId)
    if (state === 'landed') cancelled = true
    return state
  }
  try {
    const r = await glofoxFetch(
      creds,
      `/booking/${encodeURIComponent(bookingId)}/user/${encodeURIComponent(userId)}/cancel`,
      { method: 'POST', retry: { verify: verifyCancelled } },
    )
    if (cancelled) return { ok: true, status: 200, body: { success: true }, recovered: 'landed_after_5xx' }
    let body
    try { body = await r.json() } catch { body = null }
    return { ok: r.ok, status: r.status, body }
  } catch (e) {
    return { ok: false, status: 0, body: { error: e?.message || 'network error' } }
  }
}

// ─────────────────────────────────────────────────────────────
// Membership cancellation (CANCEL-FORM.1)
// ─────────────────────────────────────────────────────────────
//
// docs/LESSONS.md: POST /v3.0/memberships/{userMembershipId}/cancel is the
// one membership WRITE Glofox documents. Facts that shape this client:
//   - only `when: 'ON_DATE'` works (NOW / END_OF_CYCLE are spec-annotated
//     "not supported yet");
//   - the call is member-initiated, so it REQUIRES the
//     x-glofox-impersonated-member-id header (the member's Glofox _id);
//   - a malformed id makes Glofox's router answer WRONG_URL before the
//     route resolves, which reads exactly like "no such endpoint" — so
//     ids are shape-checked here and never sent malformed;
//   - `userMembershipId` is the per-member membership INSTANCE id from
//     GET /2.0/members/{id} → membership.user_membership_id, distinct from
//     the catalog membershipId.
// Pause has a live sibling route that REJECTS impersonation and has no
// documented body — it is deliberately not automated.

const GLOFOX_OBJECT_ID_RE = /^[0-9a-f]{24}$/i
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/

// Form reason codes → Glofox's MembershipCancellationRequest.reason enum.
// Codes with no Glofox equivalent map to '' (the spec allows the empty
// string); the customer's own words travel on the request row instead.
export const GLOFOX_CANCELLATION_REASONS = Object.freeze({
  price: 'MEMBERSHIP_CANCELLATION_PRICE',
  moving: 'MEMBERSHIP_CANCELLATION_MOVED',
  not_using: 'MEMBERSHIP_CANCELLATION_NO_USAGE',
  service: 'MEMBERSHIP_CANCELLATION_CUSTOMER_SERVICE',
  schedule: 'MEMBERSHIP_CANCELLATION_EVENT_SCHEDULE',
  change_membership: 'MEMBERSHIP_CANCELLATION_CHANGE_MEMBERSHIP',
  injury_health: '',
  other: '',
})
const GLOFOX_CANCELLATION_REASON_VALUES = new Set(Object.values(GLOFOX_CANCELLATION_REASONS))

export function glofoxCancellationReason(code) {
  return Object.prototype.hasOwnProperty.call(GLOFOX_CANCELLATION_REASONS, code)
    ? GLOFOX_CANCELLATION_REASONS[code]
    : ''
}

/**
 * Resolve the per-member membership instance id the cancel endpoint
 * addresses. Falls back on a live single-member GET because the bulk
 * list sync never carried it (contacts.glofox_user_membership_id is only
 * populated once the detail sync has touched the row).
 * @returns {Promise<string|null>}
 */
export async function resolveUserMembershipId(creds, memberId) {
  if (!creds || !memberId) return null
  const { ok, member } = await fetchMemberResult(creds, memberId)
  if (!ok || !member) return null
  const id = member.membership && typeof member.membership === 'object'
    ? member.membership.user_membership_id
    : null
  return typeof id === 'string' && id ? id : null
}

/**
 * Cancel a member's membership ON a date. Never throws.
 *
 * @param {object} creds
 * @param {{userMembershipId:string, memberId:string, localDate:string, reason?:string}} args
 *   reason must be a value of GLOFOX_CANCELLATION_REASONS (default '').
 * @returns {Promise<{ok:boolean, status:number, message_code:(string|null), local_planned_end_date:(string|null), body:any}>}
 *   message_code is Glofox's own code (body.message_code, else body.message)
 *   kept verbatim so the approval card can show it; INVALID_ARGS and
 *   NETWORK_ERROR are ours.
 */
export async function cancelGlofoxMembership(creds, { userMembershipId, memberId, localDate, reason = '' } = {}) {
  const invalid = !creds
    || !GLOFOX_OBJECT_ID_RE.test(String(userMembershipId || ''))
    || !GLOFOX_OBJECT_ID_RE.test(String(memberId || ''))
    || !ISO_DAY_RE.test(String(localDate || ''))
    || !GLOFOX_CANCELLATION_REASON_VALUES.has(reason)
  if (invalid) {
    return { ok: false, status: 400, message_code: 'INVALID_ARGS', local_planned_end_date: null, body: null }
  }
  try {
    const r = await glofoxFetch(creds, `/v3.0/memberships/${userMembershipId}/cancel`, {
      method: 'POST',
      // GLOFOXPOSTRETRY.1 — never re-sent after a 5xx: Glofox's answer to a
      // second ON_DATE cancel is unverified, and the approval card's Fix &
      // retry is the recovery (auto-cancel is off at every location).
      retry: 'never',
      headers: {
        'Content-Type': 'application/json',
        'x-glofox-impersonated-member-id': memberId,
      },
      body: JSON.stringify({ when: 'ON_DATE', local_date: localDate, reason }),
    })
    let body
    try { body = await r.json() } catch { body = null }
    const payload = body && typeof body === 'object' && body.data && typeof body.data === 'object' ? body.data : body
    const plannedEnd = payload && typeof payload.local_planned_end_date === 'string' ? payload.local_planned_end_date : null
    const messageCode = body && typeof body === 'object'
      ? (typeof body.message_code === 'string' ? body.message_code : (typeof body.message === 'string' ? body.message : null))
      : null
    return { ok: r.ok, status: r.status, message_code: r.ok ? (messageCode ?? null) : messageCode, local_planned_end_date: r.ok ? plannedEnd : null, body }
  } catch (e) {
    return { ok: false, status: 0, message_code: 'NETWORK_ERROR', local_planned_end_date: null, body: { error: e?.message || 'network error' } }
  }
}

/**
 * Fetch a Glofox member's interactions log via
 * /2.1/branches/{branchId}/leads/{userId}/interactions.
 *
 * Per the spec, an Interaction has:
 *   _id, branch_id, user_id, description, created (Unix sec)
 *   type: NOTE | CALLED_AND_CONNECTED | CALLED_AND_NO_ANSWER | MANUAL_EMAIL
 *
 * Returns the data array (Interaction[]) or [] on failure.
 * Best-effort — failures don't bubble (the contact still syncs).
 */
export async function fetchUserInteractions(creds, userId) {
  if (!creds || !userId || !creds.branchId) return []
  try {
    const r = await glofoxFetch(
      creds,
      `/2.1/branches/${encodeURIComponent(creds.branchId)}/leads/${encodeURIComponent(userId)}/interactions`,
    )
    if (!r.ok) return []
    const body = await r.json()
    if (Array.isArray(body)) return body
    if (Array.isArray(body?.data)) return body.data
    return []
  } catch {
    return []
  }
}

/**
 * Create a Glofox interaction (note / manual email) for a user via
 * POST /2.1/branches/{branchId}/leads/{userId}/interactions.
 *
 * Glofox accepts only type NOTE or MANUAL_EMAIL on create, description
 * <= 500 chars. The response has NO body (the created interaction id is
 * not returned) — reconciliation happens later via the inbound pull +
 * the glofox_note_pushes ledger. Best-effort: returns { ok, status }.
 */
export async function createGlofoxInteraction(creds, userId, { type, description } = {}) {
  if (!creds || !creds.branchId || !userId || !type) return { ok: false, status: 0 }
  try {
    const r = await glofoxFetch(
      creds,
      `/2.1/branches/${encodeURIComponent(creds.branchId)}/leads/${encodeURIComponent(userId)}/interactions`,
      {
        method: 'POST',
        // GLOFOXPOSTRETRY.1 — never re-sent after a 5xx: a repeat is a
        // duplicate note in Glofox, the response has no id to check against,
        // and a lost copy is recorded 'failed' in glofox_note_pushes while the
        // CRM note itself is untouched.
        retry: 'never',
        // Required: without it fetch sends the body as text/plain, Glofox never
        // parses the JSON and rejects every field as "required" (the exact bug
        // that broke registration). Mirrors registerGlofoxMember/createBooking.
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId, type, description: description ?? '' }),
      },
    )
    return { ok: r.ok, status: r.status }
  } catch (e) {
    return { ok: false, status: 0, error: e?.message || 'network error' }
  }
}

/**
 * Fetch a Glofox member's recent bookings via /2.0/bookings.
 *
 * Per the spec, the endpoint is paginated (limit defaults 50, max
 * 100). For engagement-aggregate purposes we want the last ~30 days
 * of activity — defaults to ~30d window via time_start. Caller can
 * override.
 *
 * Returns the data array (Booking[]) or [] on failure / no data.
 * Best-effort: a network or auth failure here returns [] so the
 * containing sync can still write the contact + skip booking
 * aggregates (next sync will fill them in).
 *
 * @param {object} creds  per-location credentials
 * @param {string} userId Glofox member _id
 * @param {object} [opts]
 * @param {string} [opts.branchId]   override branch (defaults to creds.branchId)
 * @param {number} [opts.windowDays] history window in days (default 30)
 * @param {number} [opts.limit]      page size (default 100, max 100)
 */
export async function fetchUserBookings(creds, userId, opts = {}) {
  return (await fetchUserBookingsResult(creds, userId, opts)).bookings
}

/**
 * Error-aware variant of fetchUserBookings.
 *
 * fetchUserBookings collapses "no bookings" and "request failed"
 * into the same []. That's fine for the delta sync (which writes
 * the contact regardless), but a full attendance refresh must NOT
 * overwrite a member's aggregates with zeros on a transient Glofox
 * error. This variant reports which it was:
 *
 *   { ok: true,  bookings: [...] }  — request succeeded (may be empty)
 *   { ok: false, bookings: [] }     — request failed; caller should
 *                                     skip and retry on the next run
 *
 * @returns {Promise<{ ok: boolean, bookings: Array }>}
 */
export async function fetchUserBookingsResult(creds, userId, opts = {}) {
  if (!creds || !userId) return { ok: false, bookings: [] }
  const branchId = opts.branchId || creds.branchId
  if (!branchId) return { ok: false, bookings: [] }
  const windowDays = Number.isFinite(opts.windowDays) ? opts.windowDays : 30
  const limit = Math.min(opts.limit || 100, 100)
  // ATTHISTORY.1 — the history pager (fetchUserBookingHistoryResult) walks
  // page 2, 3, … of the same query; every other caller reads page 1.
  const page = Number.isInteger(opts.page) && opts.page > 1 ? opts.page : 1
  const cutoffSec = Math.floor((Date.now() - windowDays * 24 * 60 * 60 * 1000) / 1000)
  // sort_by=-created → newest first; time_start filters by class
  // start time (not booking creation), but the cutoff still bounds
  // historical scope. exclude_cancelled=false so we can count
  // cancellations toward the bookings_30d aggregate too.
  const qs = new URLSearchParams({
    branchId,
    user_id: userId,
    limit: String(limit),
    page: String(page),
    sort_by: '-created',
    time_start: String(cutoffSec),
    exclude_cancelled: 'false',
  })
  try {
    // opts.retry: a dedupe read passes 'never' (GLOFOXPOSTRETRY.1), so a
    // failing read answers 'unknown' at once instead of stalling the write
    // behind its own backoffs. Unset keeps the GET default (retried).
    const r = await glofoxFetch(creds, `/2.0/bookings?${qs.toString()}`, { retry: opts.retry })
    if (!r.ok) return { ok: false, bookings: [] }
    const body = await r.json()
    return { ok: true, bookings: Array.isArray(body?.data) ? body.data : [] }
  } catch {
    return { ok: false, bookings: [] }
  }
}

// ATTHISTORY.1 — the full history is a ten-year window, read in pages of 100.
export const BOOKING_HISTORY_WINDOW_DAYS = 3650
export const BOOKING_HISTORY_PAGE_SIZE = 100
// 40 pages = 4,000 bookings: more than any member has (five years at
// five classes a week is 1,300). A member past it is reported `truncated`
// and still read as ok (the newest 4,000 bookings answer "ever attended").
export const BOOKING_HISTORY_MAX_PAGES = 40

/**
 * ATTHISTORY.1 — a Glofox member's WHOLE booking history: every page of
 * /2.0/bookings back BOOKING_HISTORY_WINDOW_DAYS, newest first.
 *
 *   { ok: true,  bookings, pages, truncated }  every page answered
 *   { ok: false, bookings: [], pages }         a page failed; nothing is
 *                                              reported, because a partial
 *                                              history (newest first) that
 *                                              shows no attended class would
 *                                              be read as "never attended"
 *                                              and never re-checked.
 *
 * Stops after a page shorter than the page size (the last one), or at the
 * page cap. Reads only: GET, retried by glofoxFetch like any other read.
 */
export async function fetchUserBookingHistoryResult(creds, userId, opts = {}) {
  const limit = BOOKING_HISTORY_PAGE_SIZE
  const maxPages = Number.isInteger(opts.maxPages) && opts.maxPages > 0 ? opts.maxPages : BOOKING_HISTORY_MAX_PAGES
  const windowDays = Number.isFinite(opts.windowDays) ? opts.windowDays : BOOKING_HISTORY_WINDOW_DAYS
  const bookings = []
  let pages = 0
  for (let page = 1; page <= maxPages; page++) {
    const r = await fetchUserBookingsResult(creds, userId, { ...opts, windowDays, limit, page })
    pages = page
    if (!r.ok) return { ok: false, bookings: [], pages }
    bookings.push(...r.bookings)
    if (r.bookings.length < limit) return { ok: true, bookings, pages, truncated: false }
  }
  return { ok: true, bookings, pages, truncated: true }
}

/** Glofox spells a cancelled booking both ways. */
function isCancelledBookingStatus(status) {
  const s = String(status || '').toUpperCase()
  return s === 'CANCELLED' || s === 'CANCELED'
}

// Clock skew allowed between us and Glofox when asking "was this booking
// created by the send that started at sentAt?".
const GLOFOX_LANDED_SKEW_MS = 2 * 60 * 1000

/**
 * A Glofox timestamp as epoch ms, or NaN. The bookings GET gives `created` as
 * epoch seconds (trimRecentBookings stores Number(b.created)); other payloads
 * carry ISO strings, and some carry "YYYY-MM-DD HH:MM:SS" with no zone, which
 * is read as UTC. Epoch ms is accepted too.
 */
function glofoxTimeMs(v) {
  if (v === null || v === undefined || v === '') return NaN
  const n = typeof v === 'number' ? v : (/^\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : NaN)
  if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n
  const s = String(v).trim()
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) return Date.parse(`${s.replace(' ', 'T')}Z`)
  return Date.parse(s)
}

/**
 * GLOFOXPOSTRETRY.1 — did a booking POST that answered 5xx land anyway?
 * Reads the member's bookings (class start in the last 7 days onward, newest
 * first, cancelled included, ONE attempt) and looks for a NOT-cancelled one
 * on this event (model_id, or the older event_id) that is this member's (a
 * row naming another user_id is ignored, whatever the query filter did).
 *   - created at or after sentAt (less clock skew): this send made it →
 *     'landed' (a new waitlist entry included: that is what the send did);
 *   - otherwise an older BOOKED entry → 'landed' (the send would have been
 *     refused as already booked, so the member IS booked);
 *   - otherwise an older entry of any other status, e.g. the waitlist entry
 *     a member held before a spot opened, or one with no readable created
 *     → 'unknown': it proves nothing about this send, and reporting it as
 *     booked would tell a waitlisted member they have a place.
 * @returns {Promise<{ state: 'landed'|'absent'|'unknown', booking: object|null }>}
 *   unknown also = the read failed; never re-send on it.
 */
export async function findLandedBooking(creds, userId, eventId, { sentAt = NaN } = {}) {
  const read = await fetchUserBookingsResult(creds, userId, { windowDays: 7, retry: 'never' })
  if (!read.ok) return { state: 'unknown', booking: null }
  const mine = read.bookings.filter((b) =>
    String(b?.model_id ?? b?.event_id ?? '') === String(eventId)
    && !isCancelledBookingStatus(b?.status)
    && (b?.user_id === undefined || b?.user_id === null || String(b.user_id) === String(userId)))
  if (!mine.length) return { state: 'absent', booking: null }
  const fresh = Number.isFinite(sentAt)
    ? mine.find((b) => glofoxTimeMs(b?.created) >= sentAt - GLOFOX_LANDED_SKEW_MS)
    : null
  if (fresh) return { state: 'landed', booking: fresh }
  const booked = mine.find((b) => String(b?.status || '').toUpperCase() === 'BOOKED')
  if (booked) return { state: 'landed', booking: booked }
  return { state: 'unknown', booking: null }
}

/**
 * GLOFOXPOSTRETRY.1 — did a booking-cancel POST that answered 5xx land anyway?
 * @returns {Promise<'landed'|'absent'|'unknown'>} landed = the booking reads
 *   cancelled; absent = it is still live (re-send); unknown = the read failed
 *   or the booking is not in it (never re-send on it).
 */
export async function findBookingCancelState(creds, userId, bookingId) {
  const read = await fetchUserBookingsResult(creds, userId, { windowDays: 7, retry: 'never' })
  if (!read.ok) return 'unknown'
  const hit = read.bookings.find((b) => String(b?._id ?? b?.id ?? '') === String(bookingId))
  if (!hit) return 'unknown'
  return isCancelledBookingStatus(hit.status) ? 'landed' : 'absent'
}

/**
 * STUDIO-KPI.4 — a Glofox user's display name. Event payloads carry
 * only trainer ids (trainers_obj arrives empty), so trainer names are
 * resolved via the API and this picks the name off whatever user/
 * trainer shape comes back.
 */
export function glofoxDisplayName(user) {
  if (!user || typeof user !== 'object') return null
  if (typeof user.name === 'string' && user.name.trim()) return user.name.trim()
  const joined = [user.first_name, user.last_name]
    .filter((s) => typeof s === 'string' && s.trim())
    .map((s) => s.trim())
    .join(' ')
  return joined || null
}

/**
 * STUDIO-KPI.4 — best-effort trainer list via GET /2.0/trainers.
 * UNPROBED endpoint: it may not exist on this Glofox tier (like
 * /2.0/calendar, which WRONG_URLs). Any failure returns [] and the
 * caller falls back to per-id /2.0/members lookups — trainers are
 * users in Glofox's model, so their ids resolve there.
 */
export async function fetchGlofoxTrainers(creds) {
  if (!creds?.branchId) return []
  try {
    const r = await glofoxFetch(creds, '/2.0/trainers?limit=100')
    if (!r.ok) return []
    const body = await r.json()
    return Array.isArray(body?.data) ? body.data : (Array.isArray(body) ? body : [])
  } catch {
    return []
  }
}

/**
 * MEMBERRESULT.1 — judge a 2xx body from GET /2.0/members/{id}.
 *
 * Glofox answers 200 with `{ success: false, message_code }` for an id it will
 * not serve (a deleted or merged account, a trainer id): "Resource not
 * available, empty result cant be processed", seen live every 10 minutes since
 * 30 Aug 2026. Its own guidance is to treat that as a 400. So:
 *   - success === false                      → refused, Glofox's code kept
 *     (message_code, else message, else GLOFOX_SUCCESS_FALSE);
 *   - no member object, or a member without
 *     _id / id / member_id (the ids mapGlofoxMember needs) → refused,
 *     NO_MEMBER_IN_BODY;
 *   - otherwise                              → the member (unwrapped from
 *     `data` when wrapped).
 * Pure; exported for tests and for any future /2.0/members reader.
 *
 * @returns {{ member: (object|null), refused: boolean, messageCode: (string|null) }}
 */
export function interpretMemberBody(body) {
  const none = { member: null, refused: true, messageCode: 'NO_MEMBER_IN_BODY' }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return none
  if (body.success === false) {
    const code = (typeof body.message_code === 'string' && body.message_code)
      || (typeof body.message === 'string' && body.message)
      || 'GLOFOX_SUCCESS_FALSE'
    return { member: null, refused: true, messageCode: code }
  }
  const member = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : body
  // Same id rule as mapGlofoxMember's pluck: the first of _id / id / member_id
  // that is not null and not blank (an empty _id falls through to id).
  const id = [member._id, member.id, member.member_id].find((v) => v != null && String(v).trim() !== '')
  if (id === undefined) return none
  return { member, refused: false, messageCode: null }
}

/**
 * Error-aware single-member fetch — GET /2.0/members/{id}.
 *
 * The /2.0/members LIST payload carries only a thin membership
 * object (no membership_plan_name / status); the single-member
 * endpoint carries the full one. Used by the attendance-refresh
 * cron to keep contacts.glofox_membership_plan current for the
 * whole member base.
 *
 *   { ok: true,  member, refused: false, messageCode: null } — a member
 *   { ok: false, member: null, refused: true,  messageCode }  — Glofox
 *       answered 2xx WITHOUT a member (200 success:false, or no member id):
 *       "no data", never a write. Callers count it apart from a blip.
 *   { ok: false, member: null, refused: false, messageCode: null } — the
 *       request failed (non-2xx, network, bad JSON); retry next run.
 *
 * Either ok:false: the caller leaves the member's stored data untouched
 * (never wipe to null).
 *
 * @returns {Promise<{ ok: boolean, member: (object|null), refused: boolean, messageCode: (string|null) }>}
 */
export async function fetchMemberResult(creds, memberId) {
  const failed = { ok: false, member: null, refused: false, messageCode: null }
  if (!creds || !memberId) return failed
  try {
    const r = await glofoxFetch(creds, `/2.0/members/${encodeURIComponent(memberId)}`)
    if (!r.ok) return failed
    const { member, refused, messageCode } = interpretMemberBody(await r.json())
    return { ok: !refused, member, refused, messageCode }
  } catch {
    return failed
  }
}

// ─────────────────────────────────────────────────────────────
// Invoice payment link (PAYLINK.1)
// ─────────────────────────────────────────────────────────────
//
// Live probe 2026-09-12: POST /v3.0/payment-links/invoices/{invoiceID}
// answers with the three integration headers + x-glofox-impersonated-
// member-id (the member's Glofox _id). The spec says "Bearer member JWT";
// for an integrator that is wrong — headers alone 403, a Bearer of the api
// token 401, impersonation 200. `is_retriable:false` means the invoice
// cannot be paid by link right now (a custom fee, or Glofox mid-retry).

// PAYLINK.4b — this call sits on the webhook request path (INVOICE_UPDATED →
// maybeEnrolDunning → capturePaymentForRun) and on an operator's "Send
// payment reminder" button, so it must NOT inherit glofoxFetch's unbounded
// wait. PAYLINK.5b — the signal genuinely bounds the WHOLE call now: every
// fetch attempt AND every retry-backoff sleep in between (glofoxFetch checks
// `signal.aborted` before and after each sleep and passes the signal into
// _glofoxSleep, so an abort mid-backoff returns immediately instead of
// waiting out the remaining sleep(s)) — not just a single attempt's hang.
const GLOFOX_PAYMENT_LINK_TIMEOUT_MS = 8000

/**
 * @param {{branchId, apiKey, apiToken}} creds
 * @param {{ memberId: string, invoiceId: string }} [args]
 * @returns {Promise<{ ok:boolean, status:number, retriable:boolean, link:string|null,
 *   amountCents:number|null, currency:string|null, summary:string|null,
 *   invoiceId:string|null, error:string|null }>}  never throws
 */
export async function getGlofoxInvoicePaymentLink(creds, args = {}) {
  const { memberId, invoiceId } = args || {}
  const inv = typeof invoiceId === 'string' ? invoiceId.trim() : ''
  const empty = (status, error) => ({
    ok: false, status, retriable: false, link: null, amountCents: null, currency: null,
    summary: null, invoiceId: inv || null, error,
  })
  if (!creds?.branchId || !creds?.apiKey || !creds?.apiToken
    || !GLOFOX_OBJECT_ID_RE.test(String(memberId || '')) || !inv || inv.length > 200) {
    return empty(400, 'INVALID_ARGS')
  }
  try {
    const r = await glofoxFetch(creds, `/v3.0/payment-links/invoices/${encodeURIComponent(inv)}`, {
      method: 'POST',
      // Returns a pay link for an existing invoice; nothing is charged, so a
      // repeat is harmless and a lost link is a lost reminder (GLOFOXPOSTRETRY.1).
      retry: 'idempotent',
      signal: AbortSignal.timeout(GLOFOX_PAYMENT_LINK_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', 'x-glofox-impersonated-member-id': memberId },
      body: '{}',
    })
    let body
    try { body = await r.json() } catch { body = null }
    if (!r.ok) {
      const code = typeof body?.message_code === 'string' ? body.message_code : (typeof body?.code === 'string' ? body.code : null)
      return empty(r.status, code ? `Glofox HTTP ${r.status} (${code})` : `Glofox HTTP ${r.status}`)
    }
    // GLOFOX-SPEC-2026-09 — a 200 can still carry success:false; that's a
    // failure (bad invoice id, etc.), never "not retriable".
    if (body?.success === false) {
      return empty(r.status, body.message_code || 'GLOFOX_SUCCESS_FALSE')
    }
    const retriable = body?.is_retriable === true
    const amount = Number(body?.invoice_amount)
    const link = retriable && typeof body?.invoice_payment_link === 'string' && body.invoice_payment_link.startsWith('https://')
      ? body.invoice_payment_link
      : null
    return {
      ok: true, status: r.status, retriable,
      link,
      amountCents: retriable && Number.isFinite(amount) && amount > 0 ? amount : null,
      currency: retriable && typeof body?.invoice_currency === 'string' ? body.invoice_currency : null,
      summary: retriable && typeof body?.invoice_summary === 'string' ? body.invoice_summary : null,
      invoiceId: typeof body?.invoice_id === 'string' ? body.invoice_id : inv,
      error: null,
    }
  } catch (e) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return empty(0, 'timeout')
    return empty(0, e?.message || 'network error')
  }
}

// ─────────────────────────────────────────────────────────────
// Member overdue invoices (PRESEND.1)
// ─────────────────────────────────────────────────────────────
//
// Live probe 2026-09-13: GET /v3.0/users/{memberId}/overdue-invoices with the
// three integration headers + x-glofox-impersonated-member-id answers
// { data: [{ invoice_id, due_date_utc }] } — the member's overdue SUBSCRIPTION
// invoices, newest first, capped at 20. Same auth shape as the payment-link
// call above, and the same 8s abortable budget: this read sits immediately
// before a dunning send on the runner's tick, so it must never inherit
// glofoxFetch's unbounded wait.
//
// Never throws. The one caller (dunningPresendGate) FAILS OPEN, and it can
// only do that if every failure comes back as ok:false rather than an
// exception — a Glofox blip must never silence a legitimate reminder.
// The endpoint's page size. A response holding exactly this many rows may have
// been truncated, so a caller inferring anything from an ABSENCE (the pre-send
// gate: "this invoice is not listed, so it is settled") must treat a full page
// as inconclusive rather than as proof.
export const GLOFOX_OVERDUE_INVOICES_PAGE_CAP = 20

// ID NAMESPACE, verified live rather than assumed: the invoice ids this returns
// are the SAME ids the INVOICE_UPDATED webhook writes to `glofox_invoices.id`
// and that capturePaymentForRun stores as `metadata.payment.invoice_id` —
// 0f187762-acc8-42d2-860c-43cbe1477df0 was read back from both on 2026-09-13.
// Without that, comparing the two would be a category error that silently never
// matches, and a gate keyed on "not in the list" would exit every live run.
/**
 * @param {{branchId, apiKey, apiToken}} creds
 * @param {{ memberId: string }} [args]
 * @returns {Promise<{ ok:boolean, status:number, invoiceIds:string[], error:string|null }>}
 */
export async function getGlofoxOverdueInvoices(creds, args = {}) {
  const { memberId } = args || {}
  const empty = (status, error) => ({ ok: false, status, invoiceIds: [], error })
  if (!creds?.branchId || !creds?.apiKey || !creds?.apiToken
    || !GLOFOX_OBJECT_ID_RE.test(String(memberId || ''))) {
    return empty(400, 'INVALID_ARGS')
  }
  try {
    const r = await glofoxFetch(creds, `/v3.0/users/${encodeURIComponent(memberId)}/overdue-invoices`, {
      method: 'GET',
      signal: AbortSignal.timeout(GLOFOX_PAYMENT_LINK_TIMEOUT_MS),
      headers: { 'x-glofox-impersonated-member-id': memberId },
    })
    let body
    try { body = await r.json() } catch { body = null }
    if (!r.ok) {
      const code = typeof body?.message_code === 'string' ? body.message_code : (typeof body?.code === 'string' ? body.code : null)
      return empty(r.status, code ? `Glofox HTTP ${r.status} (${code})` : `Glofox HTTP ${r.status}`)
    }
    // GLOFOX-SPEC-2026-09 — a 200 can still carry success:false. Treating that
    // as "nothing overdue" would exit every live dunning run at once, so it is
    // a failure and the gate proceeds.
    if (body?.success === false) {
      return empty(r.status, body.message_code || 'GLOFOX_SUCCESS_FALSE')
    }
    const rows = Array.isArray(body?.data) ? body.data : []
    const invoiceIds = rows
      .map((row) => (typeof row?.invoice_id === 'string' ? row.invoice_id.trim() : ''))
      .filter(Boolean)
    return { ok: true, status: r.status, invoiceIds, error: null }
  } catch (e) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return empty(0, 'timeout')
    return empty(0, e?.message || 'network error')
  }
}
