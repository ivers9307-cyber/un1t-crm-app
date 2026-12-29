#!/usr/bin/env node
// Route-guard presence lint (AUDIT-JUN10 follow-up).
//
// Fails CI when an /api route ships without an auth guard. This is the
// structural fix for the #408 class of bug — routes with ZERO auth
// (whatsapp broadcast send, conversation detail) sailed through review
// because nothing in the pipeline checks that a route guards itself.
// Middleware only proves "some valid session/JWT exists" — and champ-app
// customers hold valid JWTs on the same Supabase project — so every
// non-public route must resolve + authorize the caller itself.
//
// Model (token-presence heuristic, same spirit as check-mobile-parity):
//   /api/public/**    exempt by path — public by design (rate limits are
//                     reviewed per-route, not enforced here).
//   /api/webhooks/**  must call a verify*() signature/secret check.
//   /api/cron/**      must use defineCron or reference CRON_SECRET (Vercel cron bearer).
//   everything else   must call one of SESSION_GUARDS — either a direct
//                     resolver (getCurrentUser/withAuth) or one of the
//                     VERIFIED delegated-auth helpers listed below.
//   EXEMPT            path → mandatory reason, for routes whose lack of a
//                     guard is by design (capability-token URLs etc.).
//
// This is a tripwire, not a prover: it catches "forgot auth entirely"
// (the actual shipped bug class), not "called getCurrentUser but skipped
// the role check". Listing a helper in SESSION_GUARDS asserts you've READ
// it and it both authenticates AND authorizes — don't add names blind.

import fs from 'node:fs'
import path from 'node:path'
import { stripComments } from './lib/strip-comments.mjs'

const API_ROOT = 'src/app/api'

// Direct resolvers + verified delegated-auth helpers. Each delegated
// entry names the file where it was verified to enforce auth:
//   authenticateApiKey   src/lib/api-auth.js (per-org API key surface)
//   requireApiKeyOrManager src/lib/api-auth.js (per-org API key OR
//                        getCurrentUser + MANAGER_ROLES — the dual-auth
//                        integration/operator surface, e.g. /api/stages)
//   loadInvoiceForUser   src/app/api/invoices-inbox/_helpers.js
//                        (getCurrentUser + master/owner-at-location, 401/403/404)
//   loadBookkeeper       src/app/api/invoices-inbox/_bulk-helpers.js
//                        (getCurrentUser + hasPermission('bookkeeper'))
//   verifyBridgeToken    src/lib/bridge-auth.js (sha256 bearer vs ble_bridges)
//   @/lib/studio-session studio-device PIN cookie (heartbeat validates via
//                        refreshStudioSession; signout only clears the cookie)
const SESSION_GUARDS = [
  'getCurrentUser(',
  'withAuth(',
  'authenticateApiKey(',
  'requireApiKeyOrManager(',
  'loadInvoiceForUser(',
  // loadLineForUser authenticates AND authorizes: getCurrentUser →
  // hasPermission('accounting_hub') → active-location scoping → 404-not-403
  // line lookup — verified in src/app/api/accounting/coverage/[id]/_line.js.
  // Used by the four per-line coverage action routes (ignore/unignore/
  // rehunt/upload).
  'loadLineForUser(',
  'loadBookkeeper(',
  'verifyBridgeToken(',
  // verifyFleetDeviceToken resolves a sha256 bearer against
  // fleet_devices.api_token_hash and returns the device it authenticates as;
  // both /api/fleet/commands/* routes 401 on null and scope every read and
  // write to that device_name — verified in src/lib/fleet-device-auth.js.
  // (FLEET-CMD.1)
  'verifyFleetDeviceToken(',
  "@/lib/studio-session",
  // resolveCustomerContact validates the member's Supabase JWT (getUser) AND
  // resolves + scopes to their contacts row — verified in src/lib/customer-auth.js.
  // Used by the customer-authed direct Apple Health endpoints (members, not staff).
  'resolveCustomerContact(',
  // getCurrentHost resolves the Supabase session → host_users → event_hosts and
  // returns null for staff/non-host users; every /api/host route 401s on null
  // and scopes all reads to host.id — verified in src/lib/host-auth.js. (HOST-PORTAL.1)
  'getCurrentHost(',
  // HOSTAPP.1 — getHostSession (src/lib/app-host-auth.js) is getCurrentHost for a
  // cookie session, or the host linked to the active staff member whose Bearer
  // token was sent; null otherwise, and every caller 401s on null. Which routes
  // may use it is held by tests/app-host-reach-guard.test.js.
  'getHostSession(',
  // HOSTCHECKIN.1 — withHostAuth (src/lib/with-host-auth.js) calls getCurrentHost
  // and 401s on null before the handler runs; the route still scopes to host.id.
  'withHostAuth(',
]

// MAIL-RENAME.1 — a pure re-export shim (`export { POST } from '@/app/api/…'`,
// plus at most segment-config literals) has no guard of its own: it is exactly
// as guarded as the handler it re-exports, so it is classified BY FOLLOWING the
// re-export to that file. Recognised STRUCTURALLY — every statement must be a
// re-export or a segment-config literal — never by the import path text, so an
// unrelated file that happens to import something from the mail tree proves
// nothing. Deleted with the shims in the shim sweep.
const REEXPORT_LINE = /^export\s+(\{[^}]*\}|\*)\s+from\s+'([^']+)'\s*;?$/
const SEGMENT_CONFIG_LINE = /^export const (runtime|dynamic|maxDuration|revalidate|preferredRegion)\s*=\s*['"][^'"]*['"]\s*;?$/
function reExportTarget(src) {
  let target = null
  for (const raw of src.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const m = line.match(REEXPORT_LINE)
    if (m) {
      if (target && target !== m[2]) return null
      target = m[2]
      continue
    }
    if (SEGMENT_CONFIG_LINE.test(line)) continue
    return null
  }
  if (!target || !target.startsWith('@/')) return null
  const file = path.join(process.cwd(), 'src', `${target.slice(2)}.js`)
  return fs.existsSync(file) ? file : null
}

// Webhooks authenticate the SENDER (HMAC / shared secret / provider
// signature). Matches verifyMetaSignature, verifySharedSecret,
// verifyPostmarkRequest, verifyWebhookSignature,
// verifyXeroSignature, verifyGlofoxSignature, verifyUnifi*Request, etc.
const WEBHOOK_GUARD = /verify[A-Z][A-Za-z]*\(/

const CRON_GUARD = 'CRON_SECRET'

// Routes that are unguarded BY DESIGN. Reason is mandatory — it tells the
// next reader whether the entry is a real design decision or debt. A stale
// path here (file deleted/moved) fails the lint so the map can't rot.
const EXEMPT = {
  'src/app/api/openapi.json/route.js':
    'Spec read for any logged-in user — the middleware session gate is the auth (no tenant data; champ-app JWTs reading the spec is acceptable).',
  'src/app/api/public/buy/[token]/route.js':
    'Capability-token URL (STAFFPAYLINK.1, mig 841): a staff-sent payment link the customer opens from WhatsApp with no session. The 32-byte token (only its sha256 stored) resolves ONE staff_payment_links row and the route acts only on that link\'s own contact, studio and product; per-IP rate limit; answers a state or un1t.online\'s hosted-checkout URL, never personal data. Also proxy-public under /api/public/.',
  'src/app/api/unsubscribe/[token]/route.js':
    'Capability-token URL (per-contact unsubscribe token) + rate-limited — public by design, RFC 8058 one-click target.',
  'src/app/api/unsubscribe/host/[token]/route.js':
    'Capability-token URL (HMAC per-host, per-contact token, host-unsubscribe.js) + per-IP budget on invalid tokens — public by design, RFC 8058 one-click target for host emails (HOST-CONSENT.1).',
  'src/app/api/preferences/[token]/route.js':
    'Capability-token URL (per-contact preference token) + rate-limited — public by design.',
  'src/app/api/calendar-feed/[file]/route.js':
    'Capability-token URL (ICSFEED.1, mig 632): a calendar app polls it and can hold no session. The rcf_ token (256 random bits, only its sha256 stored) resolves to ONE profile and the route reads only that profile\'s own published shifts; refuses (404) an inactive or deleted profile; per-TOKEN rate limit (never per IP: Google fetches from shared egress). Public via the proxy\'s publicExactPaths only — not on brand or tenant hosts.',
  'src/app/api/preferences/hr-emails/route.js':
    'Capability-token URL (per-contact unsubscribe token, or the legacy contact+session PAIR whose session must belong to the contact) + tiered rate limit and refusal logging — public by design, same guard as the sibling consent endpoints (HRPREF-AUTH.1).',
  'src/app/api/webhooks/sequence/[token]/route.js':
    'URL token (32-hex, unguessable, per-sequence) + optional constant-time X-Webhook-Secret + 100/min rate limit — the token IS the credential.',
  'src/app/api/webhooks/strava/[token]/route.js':
    'Strava does not sign webhook POSTs, so the URL token IS the credential (STRAVA_WEBHOOK_URL_TOKEN, constant-time compare, 404 on POST / 403 on GET when wrong, closed when unset — W0.10) + 120/min per-IP limit on POST; GET handshake additionally verifies STRAVA_WEBHOOK_VERIFY_TOKEN; POST acts only on known owner_ids + fetches with our own token.',
  'src/app/api/whatsapp/flow/route.js':
    "WhatsApp Flow data-exchange endpoint — the caller is Meta, not a session. Meta's X-Hub-Signature-256 over the raw body (WHATSAPP_APP_SECRET, verifyMetaSignature, 432 on a wrong one) is the credential, checked before anything is decrypted or read; the RSA/AES envelope only keeps the exchange private (421 when it cannot be decrypted).",
  'src/app/api/mobile/review-login/route.js':
    'App Store reviewer login gate (REPSET-PUB.3A) — it is called BEFORE the reviewer has a session because minting one IS its job, so no session guard can exist. The credential is the REVIEW_LOGIN_CODE env var (no source fallback: unset ⇒ 404, its default state), compared constant-time against a single hardcoded member-only demo email, behind a DB-backed per-IP limiter (mig 449) consulted BEFORE the credential check and failing closed (503). It provisions nothing — signups stay OFF (mig 404).',
  'src/app/api/sonos/callback/route.js':
    'OAuth callback; authorised by signed state — Sonos redirects the browser here directly (no session to attach), so verifyState (HMAC over CRON_SECRET, imported from ../connect/route) stands in for getCurrentUser. SONOS.12.',
  'src/app/api/mcp/route.js':
    'MCP.1 — authenticates inside withMcpAuth → verifyMcpToken (src/lib/mcp/auth.js): an OAuth-issued Supabase JWT resolved through getCurrentUser; every tool re-checks role, studio and org switch in runTool.',
  // Outside src/app/api, so the walk below never classifies them; listed so
  // the decision is written down, and kept honest by the stale check.
  'src/app/.well-known/oauth-protected-resource/route.js':
    'RFC 9728 protected-resource metadata; public by definition, no data.',
  'src/app/.well-known/oauth-protected-resource/api/mcp/route.js':
    'RFC 9728 protected-resource metadata; public by definition, no data.',
}

// ─── Inbox channel-permission pass (INBOX-PERM.1) ────────────────────
// Session auth alone is NOT enough on the unified-inbox conversation
// surface: every route there runs on the service-role client (no RLS),
// so an assigned staff user with the channel toggled OFF could still
// list/send via direct API calls unless the route checks the channel
// permission itself. Any route under these prefixes must call
// requireInboxPermission( (the shared guard in src/lib/auth.js) or a
// direct hasPermission( check.
const INBOX_ROUTE_PREFIXES = [
  'src/app/api/whatsapp/conversations',
  'src/app/api/instagram/conversations',
  'src/app/api/instagram/media',
  // EMAIL-TICKET.4 — the email routes are the same class: service-role, no
  // RLS, so the `email_inbox` check IS the channel gate (the per-account
  // email_mailbox_access gate sits behind it). MAIL-RENAME.1 moved them from
  // /api/email/tickets to /api/email/mail; RETIRE.2 deleted the old shims and
  // the retired /api/email/conversations stubs.
  'src/app/api/email/mail',
]

// EMAIL-TICKET-CLEANUP.1 — the last two entries are location-scoped forms of
// the same gate, and adding them is a fix, not a loosening:
//
//   hasPermissionForLocation(  resolves `email_inbox` at the location the route
//                              is ABOUT rather than the caller's active one.
//                              The ticket list route has used it since
//                              EMAIL-TICKET.5 and once passed this check only by
//                              accident — the literal `hasPermission(` was
//                              matching PROSE in its header comment explaining
//                              why it no longer calls hasPermission. That hole
//                              is CLOSED (EMAIL-MOPUP.5, 2026-08-08 audit):
//                              every match below runs on stripComments() output
//                              (scripts/lib/strip-comments.mjs, pinned by
//                              tests/strip-comments.test.js), so a token that
//                              survives only in a comment no longer satisfies
//                              this lint.
//   loadTicketForUser(         src/app/api/email/mail/_conversation.js. VERIFIED:
//                              it calls hasPermissionForLocation(user,
//                              ticket.location_id, 'email_inbox') and returns a
//                              404 response when it fails, before any caller
//                              sees a ticket. The five detail routes delegate
//                              to it because the ticket's location is not
//                              knowable until the row is read, so the check
//                              CANNOT sit at the top of the route the way this
//                              list's other entries do.
//
// EMAIL-ATTACH-PREVIEW.1 —
//   loadAttachmentForTicket(   src/app/api/email/mail/_conversation.js.
//                              VERIFIED: its FIRST statement is
//                              `await loadTicketForUser(db, user, ticketId)` and
//                              it returns that helper's refusal response
//                              unchanged before touching the attachment row —
//                              so it is the entry above, one call deeper, plus
//                              the attachment-belongs-to-this-ticket pairing
//                              check. It exists because the download route and
//                              its /preview sibling must be gated IDENTICALLY,
//                              and two copies of that resolution would be two
//                              definitions of who may read `accounts@`.
// EMAIL-MOPUP.5 —
//   loadSendingMailbox(        src/app/api/email/mail/_conversation.js. VERIFIED:
//                              it runs assertLocationAccessOr404, then
//                              hasPermissionForLocation(user, location,
//                              'email_inbox') refusing with 404, then the
//                              per-account visible-set check — the full gate,
//                              one call deeper, for routes gated by the MAILBOX
//                              they send from (compose, upload-sign). Exposed
//                              the moment comment-stripping landed: the compose
//                              route had been satisfying this list via the
//                              PROSE "used to be hasPermission()" in its header
//                              — the exact #1266 failure mode, live again.
const INBOX_PERMISSION_GUARDS = [
  'requireInboxPermission(',
  // INBOXLOC.1 (C37) —
  //   requireWhatsAppInboxAt(  src/lib/auth.js. VERIFIED: 401 with no user,
  //                            403 with no location, otherwise 403 unless
  //                            hasPermissionForLocation OR
  //                            hasMobilePermissionForLocation grants
  //                            `whatsapp` AT the location passed. The
  //                            /api/whatsapp/conversations/[id]* handlers the
  //                            phone calls (all but /add-contact and /agent,
  //                            which use the web-only pair below, as does
  //                            /start) call it with the conversation's
  //                            location after the row is read, and
  //                            requireWhatsAppInboxAnywhere before it.
  'requireWhatsAppInboxAt(',
  // INBOXWEBONLY3.1 (C119) —
  //   requireWebWhatsAppInboxAt(  src/lib/auth.js. VERIFIED: 401 with no
  //                               user, 403 with no location, otherwise 403
  //                               unless hasPermissionForLocation grants the
  //                               WEB `whatsapp` key AT the location passed.
  //                               The web-only thread actions
  //                               (/conversations/[id]/add-contact, /agent,
  //                               /conversations/start) call it after the row
  //                               is read, and requireWebWhatsAppInboxAnywhere
  //                               before it.
  'requireWebWhatsAppInboxAt(',
  'hasPermission(',
  'hasPermissionForLocation(',
  'loadTicketForUser(',
  // MAIL-RENAME.1 — loadTicketForUser was renamed to loadConversationForUser
  // in src/app/api/email/mail/_conversation.js; the old name stays above
  // until the identifier sweep (Task 9) removes every caller of it.
  'loadConversationForUser(',
  'loadAttachmentForTicket(',
  // MAIL-RENAME.1 (Task 9) — loadAttachmentForTicket was renamed to
  // loadAttachmentForConversation in the mail/[id]/attachments _helpers.js;
  // the old name stays above until nothing calls it any more.
  'loadAttachmentForConversation(',
  'loadSendingMailbox(',
]

function checkInboxPermission(file) {
  const rel = file.split(path.sep).join('/')
  if (!INBOX_ROUTE_PREFIXES.some((p) => rel.startsWith(p))) return true
  const src = stripComments(fs.readFileSync(file, 'utf8'))
  const target = reExportTarget(src)
  if (target) return checkInboxPermission(target)
  return INBOX_PERMISSION_GUARDS.some((t) => src.includes(t))
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else if (entry.name === 'route.js') out.push(p)
  }
  return out
}

function classify(file) {
  const rel = file.split(path.sep).join('/')
  if (rel.includes('/api/public/')) return { ok: true, kind: 'public' }
  if (EXEMPT[rel]) return { ok: true, kind: 'exempt' }
  const src = stripComments(fs.readFileSync(file, 'utf8'))
  const target = reExportTarget(src)
  if (target) return classify(target)
  if (rel.includes('/api/webhooks/')) {
    return { ok: WEBHOOK_GUARD.test(src), kind: 'webhook' }
  }
  if (rel.includes('/api/cron/')) {
    const wrapped = src.includes("from '@/lib/define-cron'") && src.includes('defineCron(')
    return { ok: wrapped || src.includes(CRON_GUARD), kind: 'cron' }
  }
  return { ok: SESSION_GUARDS.some((t) => src.includes(t)), kind: 'session' }
}

const files = walk(API_ROOT)
const failures = []
const counts = { public: 0, exempt: 0, webhook: 0, cron: 0, session: 0 }

const inboxFailures = []

for (const file of files) {
  const res = classify(file)
  counts[res.kind]++
  if (!res.ok) failures.push({ file, kind: res.kind })
  if (!checkInboxPermission(file)) inboxFailures.push(file)
}

// Stale-exemption check — an EXEMPT path whose file is gone means the map
// is rotting (route moved/deleted but the exemption lingered).
const stale = Object.keys(EXEMPT).filter((p) => !fs.existsSync(p))

if (failures.length === 0 && stale.length === 0 && inboxFailures.length === 0) {
  console.log(
    `✓ route guards: ${files.length} routes — ` +
    `${counts.session} session-guarded, ${counts.cron} cron, ` +
    `${counts.webhook} webhook, ${counts.public} public, ${counts.exempt} exempt`
  )
  process.exit(0)
}

for (const f of failures) {
  console.error(`✗ UNGUARDED ${f.kind.toUpperCase()} ROUTE: ${f.file}`)
}
if (failures.length) {
  console.error(`
${failures.length} route(s) have no detectable auth guard. Fix by either:
  1. Adding a guard — getCurrentUser() + role/location checks (the standard
     route skeleton in CLAUDE.md), withAuth(), or authenticateApiKey() for
     the external API surface; verify*() for webhooks; defineCron or CRON_SECRET for cron.
  2. Delegating to a shared auth helper — then ADD ITS NAME to
     SESSION_GUARDS in scripts/check-route-guards.mjs with a comment naming
     the file you verified it in. Only list helpers that BOTH authenticate
     and authorize.
  3. If the route is genuinely public by design (capability-token URL),
     adding it to EXEMPT with a reason — and a rate limit in the route.
`)
}
for (const p of stale) {
  console.error(`✗ STALE EXEMPTION (file no longer exists): ${p}`)
}
for (const f of inboxFailures) {
  console.error(`✗ INBOX ROUTE WITHOUT CHANNEL PERMISSION: ${f}`)
}
if (inboxFailures.length) {
  console.error(`
${inboxFailures.length} unified-inbox conversation route(s) authenticate but never
check the channel permission. These routes use the service-role client, so
hasPermission is the ONLY channel gate. Fix: after getCurrentUser(), add
  const perm = requireInboxPermission(user, 'wa' | 'ig' | 'em')
  if (perm) return perm
(requireInboxPermission lives in src/lib/auth.js.)
`)
}
process.exit(1)
