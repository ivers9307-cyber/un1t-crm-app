// Common Zod building blocks shared across API routes.
//
// Reusing these keeps validation behaviour consistent — e.g. every endpoint
// that accepts a contact phone number applies the same constraints, every
// date field expects YYYY-MM-DD. When a constraint changes, it changes here.

import { z } from 'zod'
import { sanitizePermissionsBlob } from '@shared/permissions'
import { UUID_SHAPE } from './uuid-shape'
import { JOB_POSITION_KEYS } from './job-positions'
import { isFreshSecret } from './integration-secret-merge'
import { PURPOSE_KEYS } from './whatsapp-purpose-templates'
import { CONSENT_COPY_MAX } from './whatsapp-consent-copy'
import { MIA_OFFER_BLURB_MAX, MIA_OFFERS_MAX } from './agent/mia-offer-limits'
import { isUsageFeature } from '@shared/usage-features'
import { SNOOZE_NOTE_MAX } from '@shared/inbox-snooze'

// UUID-shaped string matching what Postgres's uuid type accepts. See
// src/lib/validate.js for the rationale (Zod 4's .uuid() is RFC-strict
// but the seeded location ID isn't RFC-compliant).
export const uuidLike = z.string().regex(
  UUID_SHAPE,
  'Must be a 36-character UUID-shaped string'
)

// Date in ISO-8601 calendar format (no time portion).
export const isoDate = z.string().regex(
  /^\d{4}-\d{2}-\d{2}$/,
  'Use YYYY-MM-DD'
)

/**
 * CHANGELOG.1 — isoDate above checks the SHAPE only: '2026-13-01' and
 * '2026-02-30' pass it, reach Postgres, and come back as a 500. This is the
 * calendar check to pair with it on a route that hands a date to the database.
 * Pure arithmetic on the three numbers: no Date parsing, so no host timezone
 * and no engine leniency (V8 rolls '2026-02-30' over to 2 March).
 */
export function isRealCalendarDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false
  const [y, m, d] = str.split('-').map(Number)
  if (m < 1 || m > 12 || d < 1) return false
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  return d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
}

/**
 * DATECHECK.1 — isoDate AND isRealCalendarDate as one schema. Use it for any
 * date a route hands to the database or does arithmetic on: the shape alone
 * lets 2026-02-30 through, which V8 reads as 2 March and Postgres refuses.
 * A well-shaped impossible date gets one issue (the message below); a bad
 * shape gets 'Use YYYY-MM-DD' as well (Zod runs the refine after a failed
 * regex). For a raw query param, call isRealCalendarDate directly.
 */
export const realIsoDate = isoDate.refine(isRealCalendarDate, 'Use a real date, YYYY-MM-DD')

// Time of day, HH:MM or HH:MM:SS.
export const timeOfDay = z.string().regex(
  /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/,
  'Use HH:MM (24h)'
)

// Hex colour like #RRGGBB.
export const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use #RRGGBB hex')

// Email — same constraint Postmark and Supabase auth apply.
export const email = z.string().email().max(320)

// ADDCONTACTBLANK.1 — a form's optional field arrives as '' when left empty.
// Read a blank (or whitespace) string as "not given" so an optional email or
// phone does not fail its own format check. Wrap the optional schema with it.
export const blankToNull = (schema) => z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  schema,
)

// Permissive phone: free-form, length-bounded. Don't try to enforce E.164
// since trial leads sometimes type local numbers without country codes.
export const phone = z.string().min(3).max(50)

// URL, ANY scheme — Zod 4's `.url()` only checks that `new URL()` parses, so
// `javascript:` / `data:` / `ftp:` all pass. Five routes accept it today for
// values that are never rendered as a src/href (webhook targets, message
// links); each would need its own scheme argument, so this block is left as
// it was. Anything the app renders into `<img src>`, `<link rel=icon>` or an
// `href` takes `httpUrl` below.
export const url = z.string().url().max(2000)

// HYGIENE-PII.1 — URL pinned to http(s). MAILFIX-BRANDGATE.1 (#1586) noted
// `logo_url`/`favicon_url` on the two branding PUTs validated with the
// scheme-agnostic `.url()`, so `javascript:alert(1)` and `data:text/html,…`
// were accepted and stored (own-studio only, low severity), then rendered.
// Input validation only: existing rows are untouched.
export const httpUrl = url.refine((u) => /^https?:\/\//i.test(u), 'Must be an http(s) URL')

// Bare hostname like pay.example.com — no scheme, no port, no path.
// Requires at least one dot (a public tenant domain, not a bare
// label) and normalises to lowercase, matching the tenant_domains
// CHECK constraint (mig 415). Case-insensitive validation THEN the
// lowercase transform so "Pay.Example.COM" is accepted and stored
// canonically.
export const tenantHostname = z.string().trim().min(1).max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i,
    'Must be a bare hostname like pay.example.com (no scheme, port, or path)'
  )
  .transform((s) => s.toLowerCase())

// tenant_domains.brand config (SAAS-8, mig 415) — mirrors the BRANDS
// entry shape in src/lib/brands.js. All keys optional: missing ones
// default to the marketing shape (rewrite "/" + strays to /welcome;
// see DB_BRAND_DEFAULTS in tenant-domains-edge.js). .strict() so a
// typo'd key is a 400 at write time, not a silently-ignored config.
export const tenantDomainBrandConfigSchema = z.object({
  description: z.string().trim().max(200).optional(),
  allowedPaths: z.array(
    z.string().max(200).regex(/^\//, 'Paths must start with /')
  ).max(100).optional(),
  rootHandler: z.enum(['reject', 'rewrite']).optional(),
  rootRewriteTo: z.string().max(200).regex(/^\//, 'Must start with /').optional(),
  fallbackHandler: z.enum(['reject', 'rewrite']).optional(),
  fallbackRewriteTo: z.string().max(200).regex(/^\//, 'Must start with /').optional(),
}).strict()

// Money / hours / leave-day bounds matching the DB schema.
//   annual_salary  NUMERIC(10,2)  → up to 99,999,999.99
//   hourly_rate    NUMERIC(8,2)   → up to 999,999.99
//   contracted_hours_per_week NUMERIC(5,1) → up to 9999.9 (we cap at 168)
//   annual_leave_entitlement  NUMERIC(5,1)
export const money = z.number().finite().min(0).max(10_000_000)
export const hours = z.number().finite().min(0).max(168)
export const days = z.number().finite().min(0).max(366)

// Roles + employment types — keep in sync with profiles.role and the
// employment_type CHECK constraint.
//
// Ordered from most-privileged → least:
//   master       Platform-level super-admin (mig 033). Only role that
//                can create new locations or new owner/master accounts.
//                RLS treats master as a member of every location.
//   owner        Studio-level admin. Full control of locations they
//                belong to, but cannot create new locations or new
//                owner/master accounts.
//   manager      Day-to-day ops admin (schedule, pipeline, settings).
//   head_coach   Senior trainer.
//   staff        Trainer.
//   reception    Front-of-house desk (2026-07) — staff-tier authz;
//                defaults add the WhatsApp inbox + booking desk.
export const roleSchema = z.enum(['master', 'owner', 'manager', 'head_coach', 'staff', 'reception'])
export const employmentTypeSchema = z.enum(['fte', 'contractor', 'casual'])

// Per-location role schema (mig 051). master never appears at the
// per-location level — it's a platform-wide flag on profiles.role.
// The CHECK constraint on profile_locations.role enforces this.
export const locationRoleSchema = z.enum(['owner', 'manager', 'head_coach', 'staff', 'reception'])

// Per-location assignment shape used by the staff API. One row per
// location the user belongs to, each carrying its own role, flags,
// and (mig 058) its own permission overrides.
export const assignmentSchema = z.object({
  location_id: uuidLike,
  role: locationRoleSchema,
  // ONBOARD.2 (mig 935) — the job they do here. null = none; omitted = unchanged.
  position: z.enum(JOB_POSITION_KEYS).nullable().optional(),
  is_default: z.boolean().optional(),
  unifi_door_access: z.boolean().optional(),
  // Optional manual link to an existing UniFi Access user AT THIS
  // LOCATION (mig 120 attendance picker). Normally findOrCreateUnifiUser
  // populates this when the door-access toggle is flipped on; the
  // picker lets the operator override that and link to a specific
  // pre-existing UniFi user instead. `null` clears the link,
  // `undefined` leaves it unchanged, a string sets it. Treated as a
  // hint by the staff PUT — when present and door access is ON, the
  // route uses this id rather than calling findOrCreateUnifiUser.
  unifi_user_id: z.string().nullable().optional(),
  // UNIFI-DOORS-SCOPE (mig 182) — per-location allowlist of UniFi
  // Access door IDs this user can remote-unlock from the iOS Studio
  // Management screen. NULL = legacy fallback (route shows all doors
  // for manager+ roles only). Empty array = no doors visible.
  // Populated = exactly those doors. Strings are UniFi-controller-
  // assigned door IDs; the staff edit UI fetches the door list from
  // /api/locations/[id]/unifi-doors and the operator ticks the ones
  // the member is allowed to see.
  unifi_door_ids: z.array(z.string().min(1).max(200)).nullable().optional(),
  // STUDIO-AC-DEVICES.1 (mig 210) — per-location allowlist of
  // ac_devices.id values this user can control from the Studio
  // Management screen. Same NULL / empty / populated semantics
  // as unifi_door_ids. UUIDs, not arbitrary strings.
  ac_device_ids: z.array(z.string().uuid()).nullable().optional(),
  // GEO-ATT (mig 463) — exclude this staff member from mobile
  // geofence attendance at this location: never permission-gated in
  // the app, never auto-stamped by source=geofence. Omit to leave the
  // stored value unchanged (buildAssignmentRow mirrors the
  // hasOwnProperty optional-key semantics).
  geofence_exempt: z.boolean().optional(),
  // Per-location user permission overrides (mig 058). Empty `{}` =
  // "use the role default at this assignment's role". Top-level
  // keys mirror WEB_PERMISSIONS; nested `mobile` sub-object mirrors
  // MOBILE_PERMISSIONS. Validation is intentionally loose so adding
  // a new permission key isn't a schema change here — same shape as
  // permissionsSchema below.
  permissions: z.record(z.string(), z.unknown()).optional(),
})

// Role groups for authz checks. Reference these instead of inlining
// `['owner', 'manager', 'head_coach']` so a future role addition is a
// one-line change. Master is implicitly in every group via the
// hasPermission() short-circuit + RLS — no explicit listing needed.
export const ADMIN_ROLES = Object.freeze(['master', 'owner', 'manager'])
export const MANAGER_ROLES = Object.freeze(['master', 'owner', 'manager', 'head_coach'])

// Per-location roles a master can grant at any location. Master itself
// is set via the separate `is_master` flag, not as a per-location role.
export const MASTER_ASSIGNABLE_ROLES = Object.freeze(['owner', 'manager', 'head_coach', 'staff', 'reception'])
// Per-location roles an owner-at-X can grant at X. Mig 051 expanded
// this to include 'owner' — owner-at-Hatch can now mint another
// owner-at-Hatch (no longer a platform-level promotion since per-
// location roles are independent).
export const OWNER_ASSIGNABLE_ROLES = Object.freeze(['owner', 'manager', 'head_coach', 'staff', 'reception'])

// Default colour used when a user-created entity (event, shift template)
// doesn't specify one. Branding-aware components should reference this
// instead of hardcoding hex values.
export const DEFAULT_COLOR = '#3B82F6'

// Lead source.
// 'classpass' added in GLOFOX2.1.8 — preserves the 3rd-party origin signal
// for ClassPass-sourced contacts (Glofox surfaces this on member.origin,
// distinct from member.source which is 'UNKNOWN' for ClassPass).
//
// NOTE: leadStatusSchema removed in CLASSIFY.2 (mig 155 follow-up) — the
// contacts.lead_status column is being dropped. Audience classification
// now lives on contacts.pipeline_stage_slug (denormalised from deals).
//
// WAYSIN.5 — lead sources are a per-studio VOCABULARY, not an enum
// (src/lib/lead-source-vocabulary.js): the nine below are the defaults every
// studio offers, an owner adds their own (locations.settings.lead_sources),
// and the public funnels already write values outside the nine ('corp_promo',
// 'hatch_launch', …). A value is trimmed and lowercased, then must be a slug:
// a letter or digit first, then letters, digits, '_' or '-', at most 80. A
// space is refused rather than kept, so 'Clubhouse Partner' is a 400 and
// ' META ' is 'meta'.
export const DEFAULT_LEAD_SOURCES = Object.freeze([
  'booking', 'meta', 'tiktok', 'walkin', 'referral', 'website', 'whatsapp', 'classpass', 'other',
])
export const LEAD_SOURCE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/
export const leadSourceSchema = z.string().trim().toLowerCase().min(1).max(80)
  .regex(LEAD_SOURCE_PATTERN, 'A lead source is letters, digits, _ or - (no spaces), at most 80 characters.')

// Activity / note types are open-ended in the DB; bound length only.
export const activityTypeSchema = z.string().min(1).max(50)

// Time-off types. Full coherent set matching the DB CHECK (mig 283) + the
// shared catalogue in shared/time-off.js. The coach-facing menu is gated by
// employment type in the UI; this enum just bounds what the API will accept.
export const timeOffTypeSchema = z.enum(['holiday', 'sick', 'unpaid', 'other', 'unavailable'])

// Time-off status (used on PUT /api/schedule/time-off/[id])
export const timeOffStatusSchema = z.enum(['pending', 'approved', 'rejected', 'cancelled'])

// Swap request status. 'awaiting_approval' = a coach has claimed/accepted the
// swap and it's waiting for a manager to finalise (CT-P3). Free TEXT in the
// DB (no CHECK constraint) — this enum is the only gate.
export const swapStatusSchema = z.enum(['pending', 'awaiting_approval', 'approved', 'rejected', 'cancelled'])

// SCHEDSTATUS.1 — shift_assignments.status.
//
// The DB set is the CHECK constraint `shift_assignments_status_check`
// (mig 067, widened by mig 337) — anything outside it is rejected by Postgres,
// and the route hands the caller the raw constraint message as a 400. The PUT
// schema on /api/schedule/assignments/[id] used to accept 'declined', which is
// NOT in that set: every such request failed at the database with a message
// naming a constraint, not a field. `tests/shift-assignment-status.test.js`
// pins this list against the migration so the two cannot drift again.
export const SHIFT_ASSIGNMENT_DB_STATUSES = Object.freeze([
  'scheduled', 'confirmed', 'completed', 'cancelled', 'swapped',
])

// What THIS route may set. A strict subset of the DB set, and deliberately so:
//   - 'swapped' is written only by mig 615's approve_* functions, inside the
//     transaction that moves the assignment;
//   - 'cancelled' is the tombstone ROSTER-FIX.1 (D4) removed and mig 603
//     deleted from disk — the roster DELETEs an assignment instead, and a
//     tombstone would make the block look staffed and keep billing the coach.
// Anything a manager legitimately sets by hand is here.
export const assignmentStatusSchema = z.enum(['scheduled', 'confirmed', 'completed'])

// Report frequency / type — match scheduled_reports.frequency and the
// report-generator's switch statement. ROSTER-FIX.5: 'fortnightly' has been
// in the table's CHECK and the UI dropdown since day one but was missing
// here, so every Fortnightly schedule the UI offered was 400'd; 'daily' was
// the mirror image (accepted here, refused by the CHECK until mig 601).
export const reportFrequencySchema = z.enum(['once', 'daily', 'weekly', 'fortnightly', 'monthly'])
export const reportTypeSchema = z.enum([
  'staff_hours', 'staff_cost', 'time_off_summary', 'roster_coverage', 'utilisation',
])

// Permissions — whitelisted to the known keys from shared/permissions.js
// (PERM-AUDIT.1). Unknown keys and non-boolean values are silently
// stripped rather than rejected, so a stored blob carrying a stale
// pre-rename key still round-trips through the editors (and gets
// cleaned in the process).
export const permissionsSchema = z.record(z.string(), z.unknown())
  .transform(sanitizePermissionsBlob)

// ---------------------------------------------------------------------------
// PASSWORDS
// Mirrors the Supabase project's auth-side requirements (set in the
// Dashboard: Auth > Sign In > Password Strength). If we accept a password
// that Supabase will reject, the user gets a confusing error from
// auth.admin.createUser / auth.updateUser. So we validate the same rules
// up-front, before sending to Supabase.
//
// Current org policy:
//   - 8+ characters
//   - at least one lowercase letter
//   - at least one uppercase letter
//   - at least one digit
//   - at least one symbol  (anything not a-zA-Z0-9)
//
// passwordRequirements is exported so client components can render the same
// requirement list / live-validate without duplicating regex.
// ---------------------------------------------------------------------------

export const passwordRequirements = Object.freeze([
  { id: 'length',    label: 'At least 8 characters',  test: v => v.length >= 8 },
  { id: 'lowercase', label: 'A lowercase letter',     test: v => /[a-z]/.test(v) },
  { id: 'uppercase', label: 'An uppercase letter',    test: v => /[A-Z]/.test(v) },
  { id: 'digit',     label: 'A digit',                test: v => /\d/.test(v) },
  { id: 'symbol',    label: 'A symbol',               test: v => /[^a-zA-Z0-9]/.test(v) },
])

/**
 * Returns null when the password meets every requirement, or a short
 * human-readable message naming the first failing rule. Used by the
 * server routes and by client-side form pre-flight.
 */
export function validatePasswordComplexity(password) {
  if (typeof password !== 'string') return 'Password must be a string'
  for (const r of passwordRequirements) {
    if (!r.test(password)) return `Password requires: ${r.label.toLowerCase()}`
  }
  return null
}

// Audience filter: { logic: 'and'|'or', filters: [...] }. The actual
// per-filter validation lives in src/lib/audience-filter.js (because it
// depends on the field/op whitelist), so here we just shape-check.
const audienceFilterRowSchema = z.object({
  field: z.string().max(100),
  op: z.string().max(50),
  value: z.unknown().optional(),
})
// SEGGROUPS.1 — a row may also be ONE level of group with its own logic.
const audienceFilterGroupSchema = z.object({
  group: z.object({
    logic: z.enum(['and', 'or']),
    filters: z.array(audienceFilterRowSchema).max(50),
  }),
})
export const audienceFilterSchema = z.object({
  logic: z.enum(['and', 'or']).optional(),
  filters: z.array(z.union([audienceFilterRowSchema, audienceFilterGroupSchema])).optional(),
}).optional()

// =============================================================
// Contracts (mig 106) — templates + issued instances
// =============================================================

// Single custom-variable definition inside a template's
// variables_schema array. Type is informational (the wizard uses
// it to render the right input control); validation at issue time
// is just "is the field non-empty when required is true".
export const contractVariableDefSchema = z.object({
  key: z.string().regex(/^[a-zA-Z0-9_]+$/, 'Use only letters, digits, underscore').max(60),
  label: z.string().min(1).max(120),
  type: z.enum(['text', 'number', 'date']).default('text'),
  required: z.boolean().default(false),
  // CONTRACTS-VARS.2 — optional per-variable default, pre-filled into
  // the issue wizard's input (prefill from a re-issue and issuer
  // typing both still win over this). Stored as a string regardless
  // of `type` (matches how the wizard's number/date inputs read their
  // value); omitted entirely when the template author leaves it blank
  // — see ContractTemplateForm's payload builder.
  default: z.string().max(500).optional(),
})

export const contractTemplateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(500).nullable().optional(),
  body_markdown: z.string().min(1).max(50_000),
  variables_schema: z.array(contractVariableDefSchema).max(50).default([]),
  employment_type: z.enum(['fte', 'contractor', 'both']).default('both'),
  // ONBOARD.4 (mig 938) — the new starters it is used for without being picked.
  auto_for: z.enum(['salary', 'hourly', 'contractor']).nullable().optional(),
  active: z.boolean().default(true),
})

// Issue-a-contract payload. variables is an open record because
// the keys depend on the template's variables_schema, which is
// dynamic. The route looks up the template and runs
// validateCustomVariables() against the schema.
export const contractIssueSchema = z.object({
  template_id: uuidLike,
  profile_id: uuidLike,
  location_id: uuidLike.nullable().optional(),
  variables: z.record(z.union([z.string(), z.number(), z.null()])).default({}),
  // Issuer's typed name for the countersign block. Recipient sees
  // a fully-employer-signed document on first view.
  issuer_signature: z.string().min(1).max(200),
  // CONTRACTS-EDIT.1 — issuer's hand-edited rendered body from the
  // wizard's step-3 preview. When present it REPLACES the rendered
  // template output entirely (see /api/contracts POST); omitted when
  // the issuer never touched the "Edit text" affordance.
  body_override: z.string().min(1).optional(),
  // CONTRACTS-DRAFT.1 — save without notifying the recipient. When
  // true the route inserts with status='draft' and skips the email
  // + push entirely; the issuer sends it later via
  // /api/contracts/[id]/send or discards it via
  // /api/contracts/[id]/discard.
  save_as_draft: z.boolean().optional(),
})

// Sign payload — typed-name only in the MVP. The route adds IP
// + user agent + timestamp from the request itself (those
// shouldn't come from the client).
export const contractSignSchema = z.object({
  signature_value: z.string().min(1).max(200),
  signature_method: z.enum(['typed', 'drawn']).default('typed'),
})

export const contractDeclineSchema = z.object({
  declined_reason: z.string().min(1).max(500),
})

export const contractRevokeSchema = z.object({
  revoked_reason: z.string().min(1).max(500),
})

// GIVERS-WEB.1 — public enquiry from the giversautos.com coming-soon page.
// email/message accept '' so the form can send its fields verbatim;
// the route normalises '' → null before insert.
export const giversEnquirySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  phone: z.string().trim().min(5, 'Phone is required').max(40),
  email: email.or(z.literal('')).optional(),
  message: z.string().trim().max(2000).optional(),
})

// UN1TSYNC.7 — PUT /api/locations/[id]/un1t-online. The per-studio API token
// from un1t.online (Settings > API tokens). Shape only: whether it is accepted,
// read-only, and a server-side (no browser origins) token is judged by calling
// un1t.online with it. Never echoed in a response or a validation issue.
export const Un1tOnlineConnectSchema = z.object({
  token: z.string().trim().max(512).regex(/^un1t_[A-Za-z0-9_-]{20,}$/, 'That does not look like an un1t.online API token'),
})

// WAORGNUMBER.1 — the organisation's WhatsApp number admin
// (/api/organizations/[id]/whatsapp/*). A number belongs to the ORGANISATION;
// home_location_id is its home studio (where new-enquiry threads and
// coexistence history land), and must be a studio of that organisation (the
// route checks, the database does not).
export const orgWhatsAppNumberCreateSchema = z.object({
  label: z.string().trim().min(1).max(120),
  phone_number_id: z.string().trim().min(1).max(64),
  access_token: z.string().min(20).max(2000),
  business_account_id: z.string().max(64).nullable().optional(),
  app_id: z.string().max(64).nullable().optional(),
  display_phone: z.string().max(32).nullable().optional(),
  source: z.enum(['cloud_api', 'coexistence']).optional().default('cloud_api'),
  home_location_id: uuidLike,
})

// WAORGNUMBER.1 (R8, Task 6) — a studio admin switches an organisation number
// on or off at THIS studio (PUT /api/locations/[id]/whatsapp/numbers) and may
// make it the studio default. isDefault is read only with on:true.
export const studioWhatsAppNumberSwitchSchema = z.object({
  numberId: uuidLike,
  on: z.boolean(),
  isDefault: z.boolean().optional(),
})

// WAORGNUMBER.2 (R5): which of the studio's own templates an automatic message
// uses (PUT /api/locations/[id]/whatsapp/purpose-templates). null clears the
// pick, so the sender goes back to its default template name.
export const studioPurposeTemplateSchema = z.object({
  purpose: z.enum(PURPOSE_KEYS),
  templateId: uuidLike.nullable(),
})

// WAORGNUMBER.3 (R6): the studio's STOP / START acknowledgement copy
// (PUT /api/locations/[id]/whatsapp/consent-copy). Blank or null = the default.
// {studio} is replaced with the studio's name at send time.
const consentCopyField = z.string().trim().max(CONSENT_COPY_MAX, `Keep it to ${CONSENT_COPY_MAX} characters or fewer`).nullable()
export const studioConsentCopySchema = z.object({
  stop_ack: consentCopyField,
  start_ack: consentCopyField,
})

// ORGCONTACTS.0 (WAORGNUMBER R7, spec §3.3): the studio's blast sign-off
// window (PUT /api/locations/[id]/whatsapp/blast-signoff). A plain calendar
// date on the studio's clock ('2026-11-16'); null clears the window. The
// day's existence (no 30 Feb) is judged in the route with strictDayStartMsIn.
export const studioBlastSignoffSchema = z.object({
  until: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-16').nullable(),
})

// N8NECHO.1: the screens are handed SECRET_MASK for a stored token. A mask (or
// a blank) sent back is "no change", so it is dropped BEFORE validation and the
// rest of the save applies; only a fresh token is ever written. min(20) below
// is not the guard: it would refuse the whole save instead.
const dropStaleAccessToken = (raw) => {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'access_token' in raw && !isFreshSecret(raw.access_token)) {
    const { access_token: _dropped, ...rest } = raw
    return rest
  }
  return raw
}

export const orgWhatsAppNumberPatchSchema = z.preprocess(dropStaleAccessToken, z.object({
  label: z.string().trim().min(1).max(120).optional(),
  phone_number_id: z.string().trim().min(1).max(64).optional(),
  access_token: z.string().min(20).max(2000).optional(),
  business_account_id: z.string().max(64).nullable().optional(),
  app_id: z.string().max(64).nullable().optional(),
  display_phone: z.string().max(32).nullable().optional(),
  source: z.enum(['cloud_api', 'coexistence']).optional(),
  is_active: z.boolean().optional(),
  home_location_id: uuidLike.optional(),
}))

// The Embedded Signup dialog's result. Cloud API supplies phone_number_id from
// the session; coexistence resolves it server-side from the WABA. A NEW number
// needs a home studio; reconnecting a number the organisation already holds
// keeps the one it has.
export const orgWhatsAppEmbeddedSignupSchema = z.object({
  mode: z.enum(['cloud_api', 'coexistence']).default('cloud_api'),
  code: z.string().min(1),
  waba_id: z.string().regex(/^\d+$/, 'waba_id must be a numeric Meta id'),
  phone_number_id: z.string().regex(/^\d+$/, 'phone_number_id must be a numeric Meta id').optional(),
  home_location_id: uuidLike.optional(),
})

// MIAHATCH.4 (Task 14) — PUT /api/locations/[id]/mia-offers: the products
// staff let Mia sell at a un1t.online studio, in the order Mia offers them.
// The array order IS the sort order. `un1t_product_row_id` is the
// un1t_products.id (a uuid), not the remote un1t id. A blurb is a one-line
// pitch (mig 752 CHECK: 140 characters); blank saves as none. A product may
// appear once (the table's unique key would refuse the second row anyway).
export const miaOffersPutSchema = z.object({
  offers: z.array(z.object({
    un1t_product_row_id: uuidLike,
    blurb: z.string().trim().max(MIA_OFFER_BLURB_MAX).default(''),
  })).max(MIA_OFFERS_MAX),
}).refine(
  (v) => new Set(v.offers.map((o) => o.un1t_product_row_id)).size === v.offers.length,
  { message: 'A product can be listed once.', path: ['offers'] },
)

// USAGE.1 — POST /api/usage/events: one session's batch from the phone or
// web tracker (shared/usage-tracker.js). Times are the device's clock; the
// route clamps them (src/lib/app-usage/ingest.js). Only feature keys from the
// shared registry are accepted: a path or record id never reaches the table.
export const USAGE_BATCH_MAX_VISITS = 200
const usageInstant = z.string().datetime({ offset: true })
export const usageEventsSchema = z.object({
  session: z.object({
    id: uuidLike,
    platform: z.enum(['phone', 'web']),
    app_version: z.string().trim().max(40).nullable().optional(),
    started_at: usageInstant,
    ended_at: usageInstant,
  }),
  visits: z.array(z.object({
    id: uuidLike,
    feature: z.string().refine(isUsageFeature, 'Unknown feature'),
    started_at: usageInstant,
    ended_at: usageInstant,
  })).max(USAGE_BATCH_MAX_VISITS),
  // The device clock when the batch was sent (the route corrects skew by it).
  sent_at: usageInstant.optional(),
})

// PIPEBUILD.5d — the board builder's bodies. `config` is shape-checked here
// only: parseOfferConfig (shared/pipelines/offer-config.js) is the real
// validator, and every stage slug is overwritten server-side from the key.
export const BOARD_NAME_MAX = 80
const boardName = z.string().trim().min(1, 'Give the board a name').max(BOARD_NAME_MAX)
const boardPriority = z.number().int().min(1).max(1000)
const boardConfig = z.record(z.string(), z.unknown())
export const boardCreateSchema = z.object({
  name: boardName,
  recipe_key: z.string().trim().min(1).max(60),
  config: boardConfig,
  priority: boardPriority.optional(),
})
export const boardPatchSchema = z.object({
  name: boardName.optional(),
  priority: boardPriority.optional(),
  config: boardConfig.optional(),
}).refine((v) => v.name !== undefined || v.priority !== undefined || v.config !== undefined, {
  message: 'Nothing to change',
})
// WAYSIN.4 — POST/PATCH /api/locations/[id]/corp-promos[/promoId] (mig 816).
// key mirrors the table CHECK and is immutable after create (the patch schema
// is strict, so a `key` in a PATCH is a 400). The tag allows a hyphen as well
// as the brief's `[a-z0-9_]`: both seeded promos carry hyphenated tags
// ('hatch-corp-promo', 'stillorgan-newstart'). Tag and lead source are stored
// trimmed and lowercased. The Glofox fields are required iff the studio's
// membership_source is glofox: the schema cannot know the studio, so the route
// judges that (glofox_plan_missing).
const corpPromoName = z.string().trim().min(1).max(80)
const corpPromoCredits = z.number().int().min(1).max(50)
const corpPromoExpires = z.number().int().min(1).max(365)
const corpPromoTag = z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,40}$/, 'Tag: 2-40 lowercase letters, digits, - or _')
// WAYSIN.7 — the same slug rule as every other lead source: written onto
// contacts, so a value with a space would 400 on the ContactForm later.
const corpPromoLeadSource = leadSourceSchema
const corpPromoGlofoxText = z.string().trim().max(200)
export const CORP_PROMO_KEY_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
export const corpPromoCreateSchema = z.object({
  key: z.string().trim().toLowerCase().regex(CORP_PROMO_KEY_RE, 'Key: 3-40 lowercase letters, digits and hyphens, starting and ending with a letter or digit'),
  name: corpPromoName,
  credits: corpPromoCredits,
  expires_in_days: corpPromoExpires,
  live: z.boolean().optional(),
  tag: corpPromoTag,
  lead_source: corpPromoLeadSource.optional(),
  glofox_membership_id: corpPromoGlofoxText.optional().nullable(),
  glofox_plan_code: corpPromoGlofoxText.optional().nullable(),
  glofox_plan_name: corpPromoGlofoxText.optional().nullable(),
}).strict()
export const corpPromoPatchSchema = z.object({
  name: corpPromoName.optional(),
  credits: corpPromoCredits.optional(),
  expires_in_days: corpPromoExpires.optional(),
  live: z.boolean().optional(),
  tag: corpPromoTag.optional(),
  lead_source: corpPromoLeadSource.optional(),
  glofox_membership_id: corpPromoGlofoxText.optional().nullable(),
  glofox_plan_code: corpPromoGlofoxText.optional().nullable(),
  glofox_plan_name: corpPromoGlofoxText.optional().nullable(),
  // Accepted by the shape only so the refusal can name it: a promo's key is its claim link.
  key: z.unknown().optional(),
}).strict()
  .refine((v) => v.key === undefined, { message: 'The key cannot be changed after a promo is created', path: ['key'] })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' })
// PIPEBUILD.5f — PUT /api/pipelines/[id]/followups/[stageId]. `bodies` is the
// operator's wording per message ref; renderPack (shared/pipelines/recipes.js)
// is the real validator ({{1}} only, the fill-in tokens, 1024 characters
// rendered), so this only bounds the shape.
export const followupActionSchema = z.object({
  action: z.enum(['install', 'replace', 'off']),
  pack_key: z.string().trim().min(1).max(60),
  bodies: z.record(z.string().min(1).max(40), z.string().max(2000)).optional(),
})
// GET /api/locations/[id]/pipeline-entry-options query (the type list itself
// is ENTRY_TYPES in shared/pipelines/offer-config.js; an unknown one is a 400).
export const entryOptionsQuerySchema = z.object({
  type: z.string().trim().min(1).max(40),
  match: z.string().trim().min(1).max(40).optional(),
})

// INBOXFOLLOW.2 — POST /api/{whatsapp,instagram}/conversations/[id]/snooze.
// `until: null` unsnoozes (and ignores `note`). The shape is checked here; that
// the instant is in the future and at most SNOOZE_MAX_DAYS ahead is judged in
// the route against the server's clock (snoozeUntilProblem, shared/inbox-snooze).
export const SnoozeSchema = z.object({
  until: z.iso.datetime({ offset: true }).nullable(),
  note: z.string().trim().max(SNOOZE_NOTE_MAX).nullish().transform((v) => v || null),
  // The last_message_at the coach had on screen when they clicked Snooze: the
  // route refuses (409) when a customer message landed after it.
  seen_last_message_at: z.iso.datetime({ offset: true }).nullish(),
})

// HIREFEE.1 — the host Billing routes (/api/host/billing/*). A fee id in the
// URL is a uuidLike (anything else is a 404 in the route); the Stripe ids are
// checked for shape only, the route asks Stripe whether they are this host's.
export const hostHireFeeIdSchema = uuidLike
export const hostHireCardSchema = z.object({
  setup_intent_id: z.string().trim().max(255).regex(/^seti_[A-Za-z0-9_]+$/, 'Must be a Stripe SetupIntent id'),
  // The standing consent to be charged; anything but `true` is refused.
  consent: z.literal(true, { message: 'Tick the box to agree to the charge.' }),
})
// HIREFEE.2 — Pay now's body (optional: none is a new card, not kept). The
// saved card is the host's own, read on the server; the browser only says
// which way it pays. Both at once is refused.
export const hostHirePayStartSchema = z.strictObject({
  use_saved_card: z.boolean().optional(),
  save_card: z.boolean().optional(),
}).refine((b) => !(b.use_saved_card && b.save_card), { message: 'Pay with the saved card or a new one, not both.' })
export const hostHirePayConfirmSchema = z.object({
  payment_intent_id: z.string().trim().max(255).regex(/^pi_[A-Za-z0-9_]+$/, 'Must be a Stripe PaymentIntent id'),
})
// HIREFEE.1 — the staff venue hire fee actions (/api/hosts/[id]/hire-fees/[feeId]/*).
// A reason is required for a waive and a refund. Stripe keeps a refund's
// metadata values to 500 characters, so the reason is capped there.
const hireFeeReason = z.string().trim().min(1, 'Give a reason.').max(500)
export const staffHireFeeWaiveSchema = z.object({ reason: hireFeeReason })
export const staffHireFeeRefundSchema = z.object({
  // Omitted = everything not yet refunded. Capped at that in the route.
  amount_cents: z.number().int().positive().max(1000000).optional(),
  reason: hireFeeReason,
  // Minted once per refund dialog by the page: the same request repeated is
  // the same Stripe refund (idempotency key hire-refund:<fee id>:<request_id>).
  request_id: uuidLike,
})

// INCPLAN.1 — the terms of a staff incentive plan (incentive_plan_versions.terms)
// and the create body. The scoring that reads them is shared/incentive-scoring.js.
export const INCENTIVE_KPI_KEYS = [
  'churn', 'trial_conversion', 'attendance', 'arrears', 'events',
  'cost_control', 'communication', 'cleanliness', 'coaching',
]
const incentiveMoney = z.number().finite().min(0).max(10000000)
const incentiveKpiSchema = z.strictObject({
  key: z.enum(INCENTIVE_KPI_KEYS),
  weight: z.number().min(0).max(1),
  scope: z.enum(['per_studio_half', 'combined']),
  direction: z.enum(['lower_better', 'higher_better', 'pass_fail']),
  threshold: z.number().finite().optional(),
  target: z.number().finite().optional(),
  stretch: z.number().finite().optional(),
}).superRefine((k, ctx) => {
  if (k.direction === 'pass_fail') return
  if (k.target === undefined) {
    ctx.addIssue({ code: 'custom', path: ['target'], message: 'A target is required.' })
    return
  }
  const lower = k.direction === 'lower_better'
  const ordered = [k.threshold, k.target, k.stretch].filter((v) => v !== undefined)
  for (let i = 1; i < ordered.length; i++) {
    const ok = lower ? ordered[i] <= ordered[i - 1] : ordered[i] >= ordered[i - 1]
    if (!ok) ctx.addIssue({ code: 'custom', path: ['target'], message: 'Threshold, target and stretch are out of order.' })
  }
})
export const incentivePlanTermsSchema = z.strictObject({
  base: incentiveMoney,
  base_rise: z.strictObject({ amount: incentiveMoney, condition: z.string().trim().min(1).max(500) }).optional(),
  tiers: z.array(z.strictObject({
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    supplement: incentiveMoney,
    thresholds: z.record(uuidLike, z.number().int().min(0)),
  })).min(1).max(3),
  kpi_max: incentiveMoney,
  kpis: z.array(incentiveKpiSchema).min(1).max(20),
  debt: z.strictObject({
    per_milestone: incentiveMoney,
    milestones: z.number().int().min(1).max(100),
  }).optional(),
}).superRefine((t, ctx) => {
  const sum = t.kpis.reduce((a, k) => a + k.weight, 0)
  if (Math.abs(sum - 1) > 0.001 + 1e-9) {
    ctx.addIssue({ code: 'custom', path: ['kpis'], message: 'KPI weights must add up to 1.' })
  }
  if (new Set(t.kpis.map((k) => k.key)).size !== t.kpis.length) {
    ctx.addIssue({ code: 'custom', path: ['kpis'], message: 'A KPI appears twice.' })
  }
  if (new Set(t.tiers.map((x) => x.tier)).size !== t.tiers.length) {
    ctx.addIssue({ code: 'custom', path: ['tiers'], message: 'A tier appears twice.' })
  }
  const covered = new Set(t.tiers.flatMap((x) => Object.keys(x.thresholds)))
  t.tiers.forEach((x, i) => {
    for (const loc of covered) {
      if (x.thresholds[loc] === undefined) {
        ctx.addIssue({ code: 'custom', path: ['tiers', i, 'thresholds'], message: 'Every tier needs a threshold for every covered studio.' })
        return
      }
    }
  })
})
/**
 * The studios named in a plan's tier thresholds must be exactly the studios the plan covers, or a
 * covered studio's members would never count towards a tier. Returns a message, or null when equal.
 */
export function incentiveTermsStudioProblem(terms, locationIds) {
  const named = new Set(terms.tiers.flatMap((x) => Object.keys(x.thresholds)))
  const covered = new Set(locationIds)
  for (const loc of named) {
    if (!covered.has(loc)) return `A tier names a studio the plan does not cover (${loc}).`
  }
  for (const loc of covered) {
    if (!named.has(loc)) return `Studio ${loc} has no tier thresholds.`
  }
  return null
}
export const incentivePlanCreateSchema = z.strictObject({
  profile_id: uuidLike,
  location_ids: z.array(uuidLike).min(1).max(10),
  role_label: z.string().trim().min(1).max(100),
  starts_on: isoDate,
  ends_on: isoDate.optional(),
  terms: incentivePlanTermsSchema,
}).superRefine((b, ctx) => {
  if (new Set(b.location_ids).size !== b.location_ids.length) {
    ctx.addIssue({ code: 'custom', path: ['location_ids'], message: 'A studio is listed twice.' })
  }
  if (b.ends_on !== undefined && b.ends_on < b.starts_on) {
    ctx.addIssue({ code: 'custom', path: ['ends_on'], message: 'A plan cannot end before it starts.' })
  }
  const message = incentiveTermsStudioProblem(b.terms, b.location_ids)
  if (message) ctx.addIssue({ code: 'custom', path: ['terms', 'tiers'], message })
})

// INCPLAN.1 — a new terms version for a plan: the terms in force from a date.
export const incentivePlanVersionSchema = z.strictObject({
  effective_from: isoDate,
  terms: incentivePlanTermsSchema,
})

// INCPLAN.1 — ending a plan; the day defaults to the studio's today.
export const incentivePlanEndSchema = z.strictObject({
  ends_on: isoDate.optional(),
})

// INCPLAN.2 — a hand-entered incentive figure (incentive_inputs). Each kind has its own period
// shape and exact value; the rules that need the plan are in src/lib/incentive-inputs.js.
const incentiveFigure = z.number().finite().min(0).max(1000000000)
const incentivePct = z.number().finite().min(0).max(100)
const quarterPeriod = z.string().regex(/^\d{4}-Q[1-4]$/, 'Use YYYY-Qn')
const monthPeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM')
// INCPLAN.3 — lock or reopen a month or a quarter for every plan of an organisation.
export const incentiveLockSchema = z.strictObject({
  organization_id: uuidLike,
  kind: z.enum(['month', 'quarter']),
  period: z.string(),
  action: z.enum(['lock', 'reopen']),
  reason: z.string().trim().max(500).optional(),
}).superRefine((b, ctx) => {
  const ok = b.kind === 'month' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(b.period) : /^\d{4}-Q[1-4]$/.test(b.period)
  if (!ok) ctx.addIssue({ code: 'custom', path: ['period'], message: b.kind === 'month' ? 'Use YYYY-MM' : 'Use YYYY-Qn' })
})

const incentiveInputBase = {
  location_id: uuidLike.nullable().optional(),
  reason: z.string().trim().min(1).max(500).optional(),
}
const incentiveInputKind = (kind, period, value, { withdrawable = false } = {}) => z.strictObject({
  kind: z.literal(kind),
  period,
  // INCPLAN.3 — a base rise or a debt milestone entered by mistake is withdrawn by `{ withdrawn: true }`
  // (writeInput requires a reason).
  value: withdrawable ? z.union([z.strictObject(value), z.strictObject({ withdrawn: z.literal(true) })]) : z.strictObject(value),
  ...incentiveInputBase,
})
export const incentiveInputSchema = z.discriminatedUnion('kind', [
  incentiveInputKind('coaching', quarterPeriod, { passed: z.boolean() }),
  incentiveInputKind('communication', monthPeriod, { passed: z.boolean() }),
  incentiveInputKind('cleanliness', monthPeriod, { score: incentivePct }),
  incentiveInputKind('cost_control', quarterPeriod, {
    on_time_pct: incentivePct, late_flagged: z.boolean(), staff_costs_within_plan: z.boolean(),
  }),
  incentiveInputKind('event_cost', z.string().regex(/^event:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'Use event:<id>'), { cost: incentiveFigure }),
  // A loss is a negative result; the minimum is never below 0.
  incentiveInputKind('profit_gate', quarterPeriod, { minimum: incentiveFigure, result: z.number().finite().min(-1000000000).max(1000000000) }),
  incentiveInputKind('debt_opening', z.literal('plan'), { amount: incentiveFigure }),
  incentiveInputKind('debt_balance', realIsoDate, { amount: incentiveFigure }),
  incentiveInputKind('debt_milestone', z.string().regex(/^m[1-9]\d{0,2}$/, 'Use m<n>'), {
    accountant_confirmed: z.literal(true), no_new_borrowing: z.literal(true), cash_reserve_kept: z.literal(true),
  }, { withdrawable: true }),
  incentiveInputKind('base_rise', z.literal('plan'), { delivered_on: realIsoDate }, { withdrawable: true }),
  // INCPLAN.3 — a raw month-end count the member record could not give, entered by hand (a reason is
  // always required: writeInput). Counts, never rates: the snapshot works churn and arrears out of them,
  // so a combined KPI can still pool them across studios.
  incentiveInputKind('month_figure', monthPeriod, {
    measure: z.enum(['qualifying', 'active', 'behind', 'cancellations', 'start_active']), value: incentiveFigure.int(),
  }),
])
