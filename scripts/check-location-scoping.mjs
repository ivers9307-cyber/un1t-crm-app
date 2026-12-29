#!/usr/bin/env node
// Location-scoping presence lint (SAAS-9, sibling of check-route-guards.mjs).
//
// Fails CI when an /api route — or, since PAGE-SCOPE.1, an app-dir server
// page, or, since PAGE-SCOPE.2, an app-dir layout — queries a
// location_id-bearing table with no detectable tenant scoping. Every route
// runs createServerClient() (service role — RLS bypassed), so an
// authenticated-but-unscoped
// `.from('contacts').select(...)` serves ANY tenant's rows to whoever passes
// the auth guard. That's the exact class SAAS-1..5 kept finding by hand
// (assistant executeTool cross-tenant reads, bare-id template fetches);
// this makes it structural. Server pages are the same surface: TPL-IDOR.1
// (the /email/templates/[id] + /whatsapp/templates/[id] editor IDOR, 2026-08
// comms audit) shipped precisely because only src/app/api was scanned —
// src/app/**/page.js files that call createServerClient() are now classified
// too (pages without it are skipped: client/API-fed pages query through
// guarded routes or the RLS-bound browser client). Layouts are the same
// surface again (PAGE-SCOPE.2): src/app/offers/layout.js selected
// sale_offers across EVERY location in both generateMetadata and the footer
// until W0.4 (#1958) pinned it to the home location, and the gate never saw
// it because only page.js was walked. The app-dir walk now reads page.js,
// page.jsx, layout.js and layout.jsx (APP_SURFACE_FILES) with ONE classifier,
// and the classifier is whole-file, so a query inside generateMetadata (or
// any other export) counts exactly like one inside the default export.
//
// Model (token-presence heuristic, same spirit as check-route-guards):
//   1. The set of tenant tables is DERIVED from supabase/migrations at
//      runtime — any table that gains a location_id column via CREATE TABLE
//      or ALTER TABLE ... ADD COLUMN is in scope, so new tables are covered
//      automatically. TABLE_EXCLUDE removes tables where location_id is
//      genuinely not the tenant boundary (reason mandatory).
//   2. /api/cron/** is exempt by path — cron routes are CRON_SECRET-gated
//      (enforced by check:route-guards) and fan out across ALL tenants by
//      design; a location filter there would be a bug, not a fix.
//   3. Every other route.js that queries a tenant table must show evidence
//      of scoping, either:
//        - in the query chain itself (.eq/.in/.filter on location_id /
//          organization_id, incl. embedded 'block.location_id' forms, or an
//          inline insert/update payload carrying location_id), or
//        - anywhere in the handler file (detached-builder filters like
//          `q = q.eq('location_id', …)`, assertLocationAccess[Or404],
//          assertOrganizationAccess*, org key scoping via assertRowInOrg /
//          orgScopeLocationIds / orgLocationIds, applyAudienceFilter, or a
//          SCOPING_HELPERS call — a helper VERIFIED to take/apply the
//          tenant scope internally).
//   4. EXEMPT maps route → table → mandatory reason for the residue:
//      webhooks that resolve tenant from provider identifiers, master-only
//      admin surfaces, capability-token routes where the token IS the
//      scope, per-user tables where the owner check is the boundary — and
//      'TODO-LEAK:' entries for real findings awaiting their own fix PR.
//
// This is a tripwire, not a prover: it catches "queried a tenant table with
// ZERO tenant scoping anywhere in the handler" (the shipped bug class). It
// does NOT prove that a file which scopes table A also scopes table B, nor
// that the filter uses the RIGHT location id. Listing a helper in
// SCOPING_HELPERS asserts you've READ it and it scopes internally — don't
// add names blind.
//
// Known gap (PAGE-SCOPE.1, checked and empty as of 2026-08-09; layouts
// joined the scan in PAGE-SCOPE.2 and the gap is the same shape for them): a
// page or layout that reads tenant rows ONLY through a src/lib helper which
// makes its own service-role client is skipped, since the file itself never
// names createServerClient. Audited at the time: the only such data-reading
// delegates were tenant-privacy.js (filters organization_id),
// landing-logo.js (public_path — public marketing content) and policies.js
// (filters policies.organization_id via policyOrgIdFor — W0.5, mig 713;
// policy_versions/policy_views hang off policies). @/lib/auth's
// internal client is the auth lookup itself, not a tenant read. If you add
// a lib that fetches tenant rows on its own client, scope it there and add
// it to SCOPING_HELPERS. Still outside the walk by design: loading.js,
// error.js, template.js, default.js and not-found.js (chrome that renders
// no tenant data; add the name to APP_SURFACE_FILES the day one grows a
// service-role query).

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { sqlCode } from './lib/sql-code.mjs'

const API_ROOT = 'src/app/api'
const APP_ROOT = 'src/app'
const MIGRATIONS_ROOT = 'supabase/migrations'

// App-dir files the scan reads (PAGE-SCOPE.1 pages, PAGE-SCOPE.2 layouts).
// Exact basenames, both extensions the repo uses — a *.test.js, a css file or
// an underscore-prefixed helper next to them is never a Next.js segment file.
export const APP_SURFACE_FILES = new Set(['page.js', 'page.jsx', 'layout.js', 'layout.jsx'])
export const isAppSurfaceFile = (name) => APP_SURFACE_FILES.has(name)

// ---------------------------------------------------------------------------
// Tables where a location_id column exists but is NOT the tenant boundary a
// route must filter by. Reason is mandatory. Keep this SHORT — prefer EXEMPT
// (per-route) over excluding a whole table.
// ---------------------------------------------------------------------------
export const TABLE_EXCLUDE = {
  usage_events:
    "AI-usage metering (SAAS4-M1) — rows are written by anthropicMessages() with the caller's location; read surface is the master-only usage dashboard which aggregates cross-tenant by design.",
  usage_rollups_daily:
    'Aggregate of usage_events — same master-only metering surface, cross-tenant by design.',
  tenant_heartbeats:
    'Per-tenant cron-health rows (SAAS4-O1) written by system code paths; read surface is master-only monitoring, cross-tenant by design.',
  password_overrides_audit:
    'Security audit trail — written on master password-override, read only by master-only audit surfaces; location_id is context metadata.',
}

// ---------------------------------------------------------------------------
// Helpers VERIFIED to apply tenant scoping internally. Each entry names the
// file where it was read. A call to one of these anywhere in the route file
// counts as file-level evidence.
// ---------------------------------------------------------------------------
const SCOPING_HELPERS = [
  // src/lib/contact-studio-link.js (CONTACTEXPORT.1) — contactIdsLinkedToStudio
  // reads the studio's organisation by id, then returns ONLY the ids whose
  // contact's location_id is the studio, or a same-organisation contact with a
  // contact_studios row there (contactsAtStudio). A route that then reads
  // contacts .in('id', linked.ids) reads nothing outside the studio.
  'contactIdsLinkedToStudio(',
  // src/lib/landing-pages.js (PAGES.1) — resolvePublicPageRequest reads the
  // page by organization_id (the host's, publicOrgIdForHost) + slug, then its
  // studio rows by page_id, and answers only a location_id that is one of
  // that page's own studio rows (a one-studio page only its primary); its
  // no-`page` branch (the legacy path / public_path param) reads the studio
  // page at that slug the same way (kind='studio', the host's organisation, a
  // live page, its primary's row), so a path can only ever name one of the
  // organisation's own studios. (studioTermsCopy and
  // copySourceForRequest are NOT listed: each reads by a location_id or page
  // id its caller already resolved, so they scope nothing themselves.)
  'resolvePublicPageRequest(',
  // src/lib/landing-pages.js (PAGES.1, the pages API) — canViewPage compares
  // the page row's organization_id (isOrgAdmin; for scope 'all' the caller's
  // locations' organization_id) and primary_location_id (the caller's
  // location ids); canEditPage compares primary_location_id
  // (hasPermissionForLocation, 'landing_page') or organization_id
  // (isOrgAdmin). listPagesForUser reads landing_pages filtered on the
  // caller's organisation ids (every org for a master), keeps the rows
  // canViewPage admits, and reads landing_page_studios only for those page
  // ids. The /api/landing-pages* routes load a page through
  // loadViewablePage (canViewPage) before any write.
  'canViewPage(',
  'canEditPage(',
  'listPagesForUser(',
  // src/lib/contact-studios.js (ORGCONTACTS.1) — every read of contact_studios
  // through contactsAtStudio filters on the studio it is asked for.
  'contactsAtStudio(',
  // src/lib/contact-edit-gates.js (ORGCONTACTS.4) — decisions on a contact row
  // fetched by pk: canEditContact admits a master, MANAGER_ROLES at the row's
  // location_id, or MANAGER_ROLES + Contacts at one of its contact_studios
  // studios; canDeleteOrRehomeContact admits a master, MANAGER_ROLES at the
  // row's location_id, or an organisation admin of its organization_id.
  // Verified in src/app/api/contacts/[id]/route.js, …/impact/route.js and
  // …/primary-studio/route.js; the page gates (contact-page-gates.js) delegate.
  'canEditContact(',
  'canDeleteOrRehomeContact(',
  'canWriteContact(',
  'canOpenContactEditor(',
  // src/lib/auth.js — 403/404 guards on the caller's allowed location set.
  'assertLocationAccess(',
  'assertLocationAccessOr404(',
  'assertOrganizationAccess(',
  'assertOrganizationAccessOr404(',
  'assertOrganizationAdmin(',
  'guardMasterOrOwner(',
  'getUserLocationIds(',
  // src/lib/api-auth.js — per-org API-key scoping (APIKEYS.3): row/create
  // checks + org→location expansion used to .in('location_id', …).
  'assertRowInOrg(',
  'assertCreateInOrg(',
  'orgScopeLocationIds(',
  'orgLocationIds(',
  // src/app/api/email/mail/_conversation.js (was tickets/_helpers.js) — EMAIL-TICKET.4's two-level gate.
  // loadTicketForUser runs assertLocationAccessOr404 on the ticket's own
  // location AND requires the ticket's mailbox to be in the caller's visible
  // set; loadVisibleMailboxes builds that set with .eq('location_id', …) plus
  // the caller's email_mailbox_access grants, and a NULL-mailbox ticket is
  // elevated-only. Rows derived from the returned ticket — email_inbox_messages
  // by ticket_id, contacts by the ticket's own contact_id — inherit that
  // scoping, which is why the handlers look unscoped in isolation.
  'loadTicketForUser(',
  // MAIL-RENAME.1 — loadTicketForUser was renamed to loadConversationForUser
  // in src/app/api/email/mail/_conversation.js; the old name stays above
  // until the identifier sweep (Task 9) removes every caller of it.
  'loadConversationForUser(',
  'loadVisibleMailboxes(',
  // src/app/api/email/mail/_conversation.js (was tickets/_helpers.js) — the SEND-AS gate (EMAIL-OUTBOUND
  // -ATTACH.1), extracted verbatim from the compose route. Reads the named
  // mailbox row, then runs assertLocationAccessOr404 at THAT mailbox's
  // location, then hasPermissionForLocation('email_inbox') there, then requires
  // the mailbox to come back from loadVisibleMailboxes — and returns THAT row,
  // never the caller's id. The location a caller may write to is the one it
  // hands back, which is why the handlers that use it look unscoped in
  // isolation.
  'loadSendingMailbox(',
  // src/lib/booking-web-writes.js — C134 WEBBOOKINGWRITES.1. Reads the
  // booking by id, resolves its studio (location_id, else its booking type's),
  // runs assertLocationAccessOr404 there and then hasPermissionForLocation
  // ('bookings') there, and returns that row; the routes' write is then by
  // that row's id, which is why the handlers look unscoped in isolation.
  'loadBookingForWebWrite(',
  // src/lib/booking-web-writes.js — BOOKINGOUTCOME.1. The judge
  // loadBookingForWebWrite applies after its read, for a row already in hand:
  // resolves the booking's studio (location_id, else its booking type's),
  // runs assertLocationAccessOr404 there and then hasPermissionForLocation
  // ('bookings') there. POST /api/bookings/outcomes reads up to 200 bookings
  // by id, judges each one with it, and writes only the accepted ids.
  'judgeBookingForWebWrite(',
  // src/lib/activity-web-writes.js — C148 ACTWRITEGATEWEB.1. Reads the task
  // by id (kind='task' only; no studio = 404), runs assertLocationAccessOr404
  // at its location_id and then canWriteActivitiesAt there, and returns that
  // row; POST /api/activities/tasks/[id]/status then writes by that row's id.
  'loadTaskForWebWrite(',
  // src/lib/audience-filter.js — every send audience goes through the
  // whitelist filter, which applies the location scope with the audience.
  'applyAudienceFilter(',
  // src/lib/customer-auth.js — resolves the member's OWN contacts row from
  // their Supabase JWT; everything after is scoped to that contact.
  'resolveCustomerContact(',
  // src/lib/host-auth.js — resolves session → host_users → event_hosts and
  // 401s for non-hosts; reads are scoped to host.id (HOST-PORTAL.1).
  'getCurrentHost(',
  // HOSTAPP.1 — src/lib/app-host-auth.js: getCurrentHost for a cookie session,
  // or the host_users link of the active staff member whose Bearer token was
  // sent; null for anyone else, and reads are scoped to host.id the same way.
  'getHostSession(',
  // src/app/api/invoices-inbox/_helpers.js — getCurrentUser + master/owner-
  // at-location + invoice fetched via its location (401/403/404).
  'loadInvoiceForUser(',
  // Same file: loadInvoiceForCaller is the body of loadInvoiceForUser for a
  // caller withAuth already signed in (ROUTEWRAP.R5) — the same row read, the
  // invoices_inbox and master-or-owner checks at the row's location_id, and a
  // 404 on a missing row or a refusal.
  'loadInvoiceForCaller(',
  // src/lib/campaign-session-access.js (MEMBERWRITESWEEP.1e) — reads the
  // campaign by pk, 404s a campaign with no location_id, then runs
  // assertLocationAccessOr404 at the CAMPAIGN's location_id and
  // hasPermissionForLocation(…, 'email') there; the handlers then write only
  // by that campaign's id (/api/communications/campaigns/[id]*).
  'loadCampaignForUser(',
  // src/lib/tv-admin.js (MEMBERWRITESWEEP.1f) — authoriseTvLocation runs
  // assertLocationAccessOr404 at the given studio, then web OR mobile
  // tv_displays there; loadTvDisplayForUser / loadTvTemplateForUser read the
  // TV / template by pk, 404 a row with no location_id, and run
  // authoriseTvLocation at the ROW's location_id. The handlers then list by
  // that studio or write by that row's id AND location_id
  // (/api/admin/tv-displays*, /api/admin/tv-templates*).
  'authoriseTvLocation(',
  'loadTvDisplayForUser(',
  'loadTvTemplateForUser(',
  // src/app/api/accounting/coverage/[id]/_line.js — permission check +
  // active-location scoping + 404-not-403 line lookup.
  'loadLineForUser(',
  // Same file: loadLineForCaller is the body of loadLineForUser for a caller
  // withAuth already signed in (ROUTEWRAP.R2) — the same line lookup scoped to
  // the active location.
  'loadLineForCaller(',
  // src/app/api/invoices-inbox/_bulk-helpers.js — bookkeeper permission +
  // per-row location checks on the bulk surface.
  'loadBookkeeper(',
  // src/lib/event-visibility.js (W0.3) — builds the race_events .or() string:
  // `location_id.eq.<active>` plus shared events whose location_id is IN the
  // active studio's organisation (orgLocationIdsFor → siblingLocationIds); a
  // lookup error narrows to the active studio alone. Verified in
  // src/app/(members)/events/page.js, src/app/api/events/route.js and
  // src/components/landing-page/StudioEventsPage.jsx.
  'sharedEventsOrFilterFor(',
  // src/lib/permissions.js — permission check evaluated AT a specific
  // location (the fetch-row-then-check-its-location approvals pattern).
  'hasPermissionForLocation(',
  // src/lib/fte-expense-access.js (FINALTIDY.1) — fetch-claim-by-pk-then-judge
  // for /api/expenses/[id]/*: claimant, master, owner AT claim.location_id,
  // else hasPermissionForLocation(user, claim.location_id, …). A caller who
  // fails canSeeExpenseClaim gets the missing-claim 404.
  'canSeeExpenseClaim(',
  'canApproveExpenseClaim(',
  // src/lib/auth.js — org ids the caller OWNS; used for
  // row.organization_id membership compares (contracts revoke/detail).
  'getOwnerOrganizationIds(',
  // src/lib/contract-gates.js (GATES-2) — master, or
  // getOwnerOrganizationIds(user).includes(row.organization_id): the same
  // row-org membership compare, used by contracts revoke/resend/send/discard
  // after their fetch-by-id (404 on a foreign org).
  'canManageContractsInOrg(',
  // src/lib/org-admin.js (C18 ORGROLE.1) — master, or an org_admin grant on
  // the organisation passed. The wallet routes (settings/billing/topup,
  // auto-topup) fetch the location by pk and 404 unless
  // isOrgAdmin(user, location.organization_id): the same row-org compare.
  'isOrgAdmin(',
  // src/lib/hosts.js — loads an event host and returns null unless
  // host.organization_id === orgId (events review surface).
  'loadHostForOrg(',
  // src/lib/bridge-auth.js — sha256 bearer resolved against ble_bridges;
  // the bridge row (its location) IS the tenant scope for /api/bridge/*.
  'verifyBridgeToken(',
  // src/lib/studio-devices.js — device token hash-matched against
  // unrevoked studio_devices; the token IS the credential + scope.
  'findDeviceByToken(',
  // src/lib/ac-devices.js — loads the AC device, then checks the caller's
  // profile_locations row AT device.location_id via authoriseDevice.
  'loadDeviceForUser(',
  // src/lib/member-validation.js — contacts lookup hard-scoped
  // .eq('location_id', locationId) + membership-stage check.
  'validateMemberByEmail(',
  // src/lib/race-contact-linking.js — find-or-create scoped to the given
  // location (public callers pass restrictToLocation so a bare email can
  // never resolve a cross-location contact).
  'findOrCreateRaceContact(',
  // src/app/api/admin/webhook-dead-letter/_helpers.js — the morgue's one
  // visibility model (MAIL-DEADLETTER.1 review fix). canReplayDeadLetter is
  // the fetch-by-pk-then-judge guard: master, else hasRoleAtLocation(user,
  // <row.location_id or the inbound recipient's mailbox location>, ['owner']),
  // 404 on miss. deadLetterOwnerLocationIds returns null for master and the
  // caller's owner-location set otherwise, which the list + bulk-resolve
  // routes bind with .in('location_id', …). webhook_dead_letter used to sit in
  // TABLE_EXCLUDE on the claim that only master-only tooling read it — false:
  // any active-role owner could list and resolve every org's rows.
  'canReplayDeadLetter(',
  'deadLetterOwnerLocationIds(',
]

// Raw filter evidence anywhere in the file — covers the detached-builder
// idiom (`let q = db.from(t).select(); q = q.eq('location_id', loc)`) and
// embedded-resource filters (`.eq('block.location_id', …)`). Also accepts
// organization_id: org-scoped surfaces (orgs sit ABOVE locations) are a
// tenant boundary too.
const RAW_FILTER_EVIDENCE =
  /\.(?:eq|neq|in|is|not|filter|contains|containedBy|overlaps)\(\s*['"`](?:[A-Za-z0-9_]+\.)*(?:location_id|organization_id)['"`]/

// .or('location_id.eq.x,…') / .or(`organization_id.in.(...)`) string forms.
const OR_FILTER_EVIDENCE = /\.or\(\s*['"`][^'"`]*(?:location_id|organization_id)\./

// .match({ location_id: … }) object form.
const MATCH_FILTER_EVIDENCE = /\.match\(\s*\{[^}]*\b(?:location_id|organization_id)\b/

// Inline write payload carrying the tenant column ({ location_id: … } inside
// the chain text — insert/upsert/update with a literal object).
const WRITE_PAYLOAD_EVIDENCE = /\b(?:location_id|organization_id)\s*:/

// Capability-token row resolution — the chain (or file) filters on a column
// ending in `token` (.eq('unsubscribe_token', …), .eq('deposit_token', …),
// .eq('view_token', …), .eq('token', …)). The unguessable token IS the
// tenant scope; follow-up queries key off the token row's FKs.
const TOKEN_LOOKUP_EVIDENCE = /\.eq\(\s*['"][a-z_]*token['"]\s*,/

// Master-only gate — the route 403s everyone but the platform master, so
// operating cross-tenant is its job (admin surfaces, pairing screens).
const MASTER_GATE_EVIDENCE = [
  'requireMaster(',
  /(?:profileRole|user\.role)\s*[!=]==?\s*['"]master['"]/,
  /!user\.isMaster\b/,
]

// Owner-row boundary — per-user tables (contracts, expense claims,
// contractor invoices, mobile prefs) where the row's person-FK is compared
// to (or filtered by) the AUTHENTICATED user's id. Stronger than location.
const OWNER_SCOPE_EVIDENCE = [
  /\.(?:profile_id|submitter_id|contractor_id|user_id)\s*[!=]==?\s*user\.id\b/,
  /\.eq\(\s*['"](?:profile_id|submitter_id|contractor_id|user_id)['"]\s*,\s*user\.id\b/,
]

// Fetch-by-pk-then-compare — the handler reads row.location_id and compares
// it against the caller's location(s):
//   contact.location_id !== locationId
//   userLocIds.includes(row.location_id) / userLocIds.has(row.location_id)
const LOCATION_COMPARE_EVIDENCE = [
  /\.location_id\s*[!=]==?/,
  /\.includes\((?:[\w$]+\.)*location_id\)/,
  /\.has\((?:[\w$]+\.)*location_id\)/,
]

// ---------------------------------------------------------------------------
// EXEMPT — route → { table → reason }. Reason is mandatory; 'TODO-LEAK:'
// prefixes mark REAL unscoped findings that need their own fix PR (kept
// here so the check can land without smuggling fixes in — see SAAS-9).
// Stale entries (file gone, or file no longer querying that table) fail the
// lint so the map can't rot.
// ---------------------------------------------------------------------------
export const EXEMPT = {
  // ——— SAAS-9 triage (2026-07-19). Category (b) = cross-tenant/public by
  // design; TODO-LEAK = real finding, needs its own fix PR. ———

  'src/app/api/unsubscribe/host/[token]/route.js': {
    contacts:
      'HOST-CONSENT.1 — RFC 8058 one-click target for host marketing mail. The contacts row is reached ONLY via the HMAC host-unsubscribe token (src/lib/host-unsubscribe.js) that names exactly one (host, contact) pair; the capability IS the scoping, the same argument as /api/unsubscribe/[token]. The query reads a single email column to push the Postmark suppression on the host\'s own stream and returns nothing about the contact.',
  },
  'src/app/api/public/start-prefill/route.js': {
    contacts:
      'STARTPREFILL.1 — public booking-form prefill. The contacts row is reached ONLY via an HMAC-signed, time-limited capability token that names exactly one contact id (src/lib/start-prefill-token.js); there is no session and therefore no tenant to scope to, so the capability IS the scoping — the same argument as /api/unsubscribe/[token] and hr-emails above. Verified in src/lib/start-prefill-token.test.js: a forged, tampered, expired, expiry-less or wrong-secret token all resolve to null before this query is reached. The response is narrowed to the four fields the booking form has inputs for, and every failure returns an identical 404 so token validity cannot be probed.',
  },
  'src/app/api/preferences/hr-emails/route.js': {
    contacts:
      'Public one-click HR-email unsubscribe. The contacts row is reached ONLY via a resolved per-contact capability (contact_preferences.unsubscribe_token, or the legacy contact+session pair whose session must belong to that contact), which names exactly one contact — the capability IS the scoping, exactly as on /api/unsubscribe/[token] (HRPREF-AUTH.1). Was genuinely unscoped before: it took a bare contact id.',
    contact_preferences:
      'Token lookup that resolves the capability to its one contact. Scoped by the token itself.',
    heart_rate_sessions:
      'Legacy-link second factor: the session must exist AND name the same contact the link claims. Read-only, two columns, no rows returned to the caller.',
  },

  // Public catalog surfaces — the slug/public_path IS the published public
  // identifier; the row is content the tenant chose to publish. Guards
  // are .eq(slug)+active flags, not tenant filters.
  'src/app/api/public/bookings/[slug]/route.js': {
    event_types: 'Public booking page: event_types row resolved by its published slug + active=true — published content by design.',
  },
  'src/app/api/public/bookings/[slug]/availability/route.js': {
    event_types: 'Public booking availability for a published slug (same surface as the booking page).',
  },
  'src/app/api/public/bookings/[slug]/slots/route.js': {
    event_types: 'Public booking slots for a published slug (same surface as the booking page).',
  },
  'src/app/api/public/events/[slug]/route.js': {
    race_events: 'Public event page: race_events row resolved by published slug + active/published flags.',
  },
  'src/app/api/public/events/[slug]/promo-check/route.js': {
    race_events: 'EVENTFORM.1 promo code preview: race_events row resolved by published slug + active/published flags (the same row the public event page serves). The code is then read from promo_codes at that event\'s own location_id only, and nothing is written; one generic refusal for every code that does not apply. Rate-limited per studio and IP.',
  },
  'src/app/api/public/events/[slug]/calendar.ics/route.js': {
    race_events: 'CALENDAR.1 add-to-calendar file: race_events row resolved by published slug + active/published flags (the same row the public event page serves); reads one row, writes nothing, rate-limited per IP.',
  },
  'src/app/api/mobile/host-events/route.js': {
    race_events: 'HOSTAPP.1 — "My events" in the staff app: every row is read with .eq(host_id) on the signed-in host (withHostAuth → getHostSession), never an id from the request; host events sit on a hidden anchor location, so host_id is their tenancy boundary (HOST-PORTAL.1). Reads only.',
  },
  'src/app/api/host/events/[id]/checkin/all/route.js': {
    race_checkins: 'HOSTCHECKIN.1 — a host checks in everyone on one entry of their OWN event. The registration is read by id and refused (404) unless its race_event_id is the URL event AND that event\'s host_id is the signed-in host (withHostAuth → getCurrentHost); host events sit on a hidden anchor location, so host_id is their tenancy boundary (HOST-PORTAL.1). The upsert writes only that registration\'s own team members, with the event\'s own location_id.',
  },
  'src/app/api/host/events/[id]/checkin/route.js': {
    race_checkins: 'DOORMODE.1 — a host undoes one check-in on their OWN event (the check-in itself is written by writeCheckin in src/lib/event-checkin-write.js, with the event\'s own location_id). The registration is read by id (resolveCheckinTarget) and refused (404) unless its race_event_id is the URL event AND that event\'s host_id is the signed-in host (withHostAuth → getCurrentHost); host events sit on a hidden anchor location, so host_id is their tenancy boundary (HOST-PORTAL.1). The delete names that registration id and that member id. An admin viewing as the host is refused before any read.',
  },
  'src/app/api/public/event-rating/[token]/route.js': {
    race_registrations: 'HOSTPAGE.2 — the post-event rating page. The entry is reached ONLY through the HMAC rating token (src/lib/event-ratings.js) that names exactly one (registration, event) pair, signed with the service-role key, 30 days; the capability IS the scoping, the same argument as /api/public/entry/[token]. The read returns the event name/date and the host name; a UN1T event or an inactive one is 404.',
    event_ratings: 'HOSTPAGE.2 — read and written by the token-named registration_id only (UNIQUE), carrying the event\'s own host_id.',
  },
  'src/app/api/public/events/[slug]/view/route.js': {
    race_events: 'HOSTSTATS.1 page-view beacon: race_events row resolved by published slug + active/published (the same row the public event page serves); writes one event_page_views row keyed by that event id and reads nothing else about it.',
  },
  'src/app/api/public/events/[slug]/step/route.js': {
    race_events: 'EVENTFUNNEL.1 funnel-step beacon: race_events row resolved by published slug + active/published (the same row the public event page serves); writes one event_funnel_steps row keyed by that event id (a session id and a step name, nothing a person typed) and reads nothing else about it.',
  },
  'src/app/api/public/events/[slug]/display/route.js': {
    race_events: 'Public race-day display for a published slug (TV screen at the venue).',
  },
  'src/app/api/public/events/[slug]/waitlist/route.js': {
    race_events: 'EVENT-WAITLIST.1 public waitlist join: race_events row resolved by published slug + active/published flags (the same row the public event page serves); the waitlist row is written at that event\'s own location_id by joinWaitlist. Answers only the new row id.',
  },
  'src/app/api/public/events/[slug]/notify-open/route.js': {
    race_events: 'OPENSOON.1 public "tell me when booking opens": race_events row resolved by published slug + active/published flags (the same row the public event page serves); the event_open_notices row is written at that event\'s own race_event_id/location_id by requestOpenNotice and no other tenant\'s rows are read. Rate-limited per slug and IP. Answers only success or a refusal.',
  },
  'src/app/api/public/events/[slug]/donate/route.js': {
    race_events: 'CHARITY.5 public donation start: race_events row resolved by published slug + active/published flags (the same row the public event page serves); the donations row is inserted under that event\'s own race_event_id/location_id and no other tenant\'s rows are read. Rate-limited per slug and IP.',
  },
  'src/app/api/public/events/[slug]/raffle/route.js': {
    race_events: 'RAFFLE.3 public raffle order start: race_events row resolved by published slug + active/published flags (the same row the public event page serves), refused for any host event; the raffle and the raffle_orders row are read and inserted under that event\'s own id/location_id and no other tenant\'s rows are read. Rate-limited per slug and IP.',
  },
  'src/app/api/public/raffle-orders/[id]/route.js': {
    raffle_orders: 'RAFFLE.3 public raffle order status poll: the row is resolved by its own unguessable UUID (the order id handed to the buyer in the order response); the id IS the capability token, not enumerable. Returns only display-safe checkout fields, the public state and ticket numbers, no buyer name or email. Mirrors public/donations/[id].',
  },
  'src/app/api/public/class-booking-payments/[id]/route.js': {
    class_booking_requests: 'Public paid-booking status poll: the row is resolved by its own unguessable UUID (the payment id handed to the payer in the create response) — the id IS the capability token, not enumerable. Returns only display-safe checkout fields (status/provider/token/url/amount/class_name), no contact PII. Mirrors public/event-payments/[id].',
  },
  'src/app/api/public/trial-purchases/[id]/route.js': {
    trial_purchases: 'PAIDTRIAL.1 public paid-trial status poll: the row is resolved by its own unguessable UUID (the purchaseId handed to the payer in the checkout response); the id IS the capability token, not enumerable. Returns only display-safe checkout fields and the public state, no buyer PII. Mirrors public/class-booking-payments/[id].',
  },
  'src/app/api/public/donations/[id]/route.js': {
    donations: 'CHARITY.6 public donation status poll: the row is resolved by its own unguessable UUID (the donationId handed to the donor in the donate response); the id IS the capability token, not enumerable. Returns only display-safe checkout fields and the public state, no donor PII. The race_events row is read by the donation\'s own race_event_id. Mirrors public/trial-purchases/[id].',
    race_events: 'CHARITY.6 public donation status poll: the event row is read by the donation\'s own race_event_id (never by caller input) for the match multiplier and the paid side effects.',
  },
  'src/app/api/public/offer-purchases/[id]/route.js': {
    offer_purchases: 'Public paid-purchase status poll (OFFERS.4): the row is resolved by its own unguessable UUID (the purchaseId handed to the payer in the checkout response) — the id IS the capability token, not enumerable. Returns only { paid, state }, no buyer PII. Mirrors public/class-booking-payments/[id].',
  },

  // Webhooks — sender authenticated by signature/secret (enforced by
  // check:route-guards); the tenant is resolved from the PROVIDER\'s
  // identifier, not a location filter.
  'src/app/api/webhooks/inbody/route.js': {
    inbody_webhook_events: 'Secret-verified raw-capture upsert of the provider payload; location scoping happens later when the bridge fetch matches accounts (audit W2-H/M1).',
  },
  'src/app/api/webhooks/revolut/route.js': {
    cars: 'Signature-verified webhook resolves the car by deposit_revolut_order_id — the provider\'s order id from the verified payload IS the row identity.',
  },
  'src/app/api/webhooks/revolut/donations/route.js': {
    donations: 'CHARITY.7 signature-verified donations webhook: the re-read is by the row\'s own id, taken from resolveDonationByRef on the provider\'s order id from the verified payload — the provider\'s order id IS the row identity.',
    race_events: 'CHARITY.7 signature-verified donations webhook: the event row is read by the donation\'s own race_event_id (never by caller input) for the match multiplier and the paid side effects.',
    raffle_orders: 'RAFFLE.3 signature-verified webhook, raffle order path: the re-read is by the order\'s own id, taken from resolveRaffleOrderByRef on the provider\'s order id from the verified payload — the provider\'s order id IS the row identity.',
  },
  // STRIPERECON.1 — the Stripe webhook's donation reads (the event row and the
  // post-mark re-read) moved to src/lib/stripe-checkout-settle.js, shared with
  // the stripe-reconcile cron; they still read by the donation's own ids.
  // XEROHOOK.1 — the Xero webhook's car / bill lookups moved to
  // src/lib/xero/webhook-events.js (shared with the dead-letter replayer);
  // they still resolve the row by the provider's invoice id, the row identity.

  // The schedule/templates/[id] TODO-LEAK entries were removed once
  // SAAS-11 landed the fix (assertLocationAccessOr404 + .eq('location_id')
  // on every write) — the route now shows scoping evidence and no longer
  // needs an exemption. Future real findings go here as 'TODO-LEAK:' rows.

  // ——— PAGE-SCOPE.1 triage (2026-08-09): app-dir server pages. ———

  // Public marketing/catalog pages — all in proxy.js publicPaths; the row is
  // content the tenant chose to publish, resolved by its public identifier
  // (slug / public_path + active/published flags). Mirrors the
  // /api/public/* exemptions above.
  'src/app/embed/event/[slug]/page.js': {
    race_events:
      'Public iframe-embeddable signup for a published slug — same resolution and surface as /event/[slug].',
  },
  'src/app/h/[slug]/page.js': {
    race_events:
      'HOST-EVENTS-PAGE.1 — public host page: event_hosts row resolved by its published slug (the same public selector as /event/[slug]), then race_events filtered to THAT host_id + active=true + status=published + upcoming. Host events sit on a hidden anchor location, so host_id is their tenancy boundary (HOST-PORTAL.1); published content by design, and the embedded waves/registrations feed only the sold-out boolean — no count or capacity is rendered. Verified in src/app/h/[slug]/page.js loadHostEvents().',
  },
  // PAGES.1 (Task 22): src/app/legal/un1t/[slug]/[doc]/page.js and
  // src/app/welcome/page.js carried landing_page_settings exemptions here
  // (public path as the tenant selector; the chooser's published tiles). Both
  // now read landing_pages only through loadPageBySlug (scoped by the host's
  // organisation id and the slug) and loadFrontPage / publicWelcomePathForLocation
  // (kind='studio' and the organisation, or the location), so neither file
  // queries a tenant table itself and neither needs an entry.

  // The first page scan's four real findings needed NO exemption in the end:
  // both fixes landed before this check did, so the pages carry their own
  // guards. /email/templates/[id] + /whatsapp/templates/[id] → TPL-IDOR.1
  // (#1307); /bookings/event-types/[id] + /edit → EVT-IDOR.1 (#1311, found
  // by this scan — the detail page had no user check in it at all and listed
  // the foreign event's bookings incl. contact PII). Future real findings go
  // here as 'TODO-LEAK:' rows.
}

// ---------------------------------------------------------------------------
// Pure functions (exported for tests)
// ---------------------------------------------------------------------------

/**
 * Blank `-- …` and `/* … *\/` comments so commented-out DDL can't add tables,
 * by the one quote-aware, $tag$-pairing scan (scripts/lib/sql-code.mjs), not a
 * regex: a '--' inside a string ended the old strip early (GUARDSTRIP.1).
 */
const stripSqlComments = (sql) => sqlCode(sql)

/**
 * Derive the tables that gain a location_id column from one migration file's
 * text. Matches:
 *   CREATE TABLE [IF NOT EXISTS] [public.]t ( … location_id … )
 *   ALTER TABLE [IF EXISTS] [ONLY] [public.]t … ADD COLUMN [IF NOT EXISTS] location_id …
 * private.* tables are skipped — PostgREST doesn't expose them to .from().
 */
export function deriveLocationTables(sqlText) {
  const sql = stripSqlComments(sqlText)
  const tables = new Set()

  const createRe =
    /CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+(?:"?(public|private)"?\s*\.\s*)?"?([a-zA-Z_]\w*)"?\s*\(/gi
  for (const m of sql.matchAll(createRe)) {
    if ((m[1] || 'public').toLowerCase() === 'private') continue
    // Walk balanced parens from the CREATE TABLE open paren to isolate the
    // column body (so a later table's location_id can't bleed in).
    const open = m.index + m[0].length - 1
    let depth = 0
    let i = open
    for (; i < sql.length; i++) {
      if (sql[i] === '(') depth++
      else if (sql[i] === ')') { depth--; if (depth === 0) break }
    }
    const body = sql.slice(open, i + 1)
    if (/\blocation_id\b/.test(body)) tables.add(m[2])
  }

  const alterRe =
    /ALTER\s+TABLE(?:\s+IF\s+EXISTS)?(?:\s+ONLY)?\s+(?:"?(public|private)"?\s*\.\s*)?"?([a-zA-Z_]\w*)"?([^;]*)/gi
  for (const m of sql.matchAll(alterRe)) {
    if ((m[1] || 'public').toLowerCase() === 'private') continue
    if (/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?location_id\b/i.test(m[3])) tables.add(m[2])
  }

  return tables
}

/** Union deriveLocationTables over every .sql migration, minus TABLE_EXCLUDE. */
export function collectLocationTables(migrationsDir) {
  const tables = new Set()
  for (const f of fs.readdirSync(migrationsDir).sort()) {
    if (!f.endsWith('.sql')) continue
    const derived = deriveLocationTables(
      fs.readFileSync(path.join(migrationsDir, f), 'utf8')
    )
    for (const t of derived) tables.add(t)
  }
  for (const t of Object.keys(TABLE_EXCLUDE)) tables.delete(t)
  return tables
}

/**
 * Extract every fluent query chain that starts at .from('<table>') in a
 * source file. A chain is the text of `.from(...)` plus every subsequent
 * `.method(args)` call (balanced parens, string-literal aware — `.or()`
 * arguments contain parens).
 */
export function extractQueryChains(src, table) {
  const chains = []
  const needles = [`.from('${table}')`, `.from("${table}")`, `.from(\`${table}\`)`]
  for (const needle of needles) {
    let idx = 0
    while ((idx = src.indexOf(needle, idx)) !== -1) {
      let i = idx + needle.length
      // Consume `.method( … )` links.
      for (;;) {
        let j = i
        while (j < src.length && /\s/.test(src[j])) j++
        if (src[j] !== '.') break
        j++
        while (j < src.length && /\s/.test(src[j])) j++
        let name = ''
        while (j < src.length && /[\w$]/.test(src[j])) { name += src[j]; j++ }
        while (j < src.length && /\s/.test(src[j])) j++
        if (!name || src[j] !== '(') break
        // Balanced-paren walk, skipping string literals.
        let depth = 0
        let quote = null
        for (; j < src.length; j++) {
          const c = src[j]
          if (quote) {
            if (c === '\\') j++
            else if (c === quote) quote = null
            continue
          }
          if (c === "'" || c === '"' || c === '`') quote = c
          else if (c === '(') depth++
          else if (c === ')') { depth--; if (depth === 0) { j++; break } }
        }
        i = j
      }
      chains.push(src.slice(idx, i))
      idx = i
    }
  }
  return chains
}

function matchesAny(text, patterns) {
  return patterns.some((p) => (typeof p === 'string' ? text.includes(p) : p.test(text)))
}

/** Tenant-scoping evidence INSIDE one query chain. */
export function chainHasTenantEvidence(chain) {
  if (RAW_FILTER_EVIDENCE.test(chain)) return true
  if (OR_FILTER_EVIDENCE.test(chain)) return true
  if (MATCH_FILTER_EVIDENCE.test(chain)) return true
  if (TOKEN_LOOKUP_EVIDENCE.test(chain)) return true
  if (/\.(?:insert|upsert|update)\(/.test(chain) && WRITE_PAYLOAD_EVIDENCE.test(chain)) return true
  return false
}

/** Tenant-scoping evidence anywhere in the handler file. */
export function fileHasTenantEvidence(src) {
  if (SCOPING_HELPERS.some((t) => src.includes(t))) return true
  if (RAW_FILTER_EVIDENCE.test(src)) return true
  if (OR_FILTER_EVIDENCE.test(src)) return true
  if (MATCH_FILTER_EVIDENCE.test(src)) return true
  if (TOKEN_LOOKUP_EVIDENCE.test(src)) return true
  if (matchesAny(src, MASTER_GATE_EVIDENCE)) return true
  if (matchesAny(src, OWNER_SCOPE_EVIDENCE)) return true
  if (matchesAny(src, LOCATION_COMPARE_EVIDENCE)) return true
  return false
}

/** Which tables (from the derived set) does this source query at all? */
export function tablesQueried(src, tables) {
  const hit = []
  for (const t of tables) {
    if (
      src.includes(`.from('${t}')`) ||
      src.includes(`.from("${t}")`) ||
      src.includes(`.from(\`${t}\`)`)
    ) hit.push(t)
  }
  return hit
}

/**
 * Classify one route file against the derived table set.
 * Returns { skipped } for path-exempt categories, else
 * { findings: [{ table, exempt }] } — findings with exempt=false fail.
 */
export function classifyRoute(rel, src, tables, exemptMap = EXEMPT) {
  if (rel.includes('/api/cron/')) return { skipped: 'cron' }
  // QStash push workers are the migrated crons (QSTASH program, #926–#941):
  // signature-verified system jobs draining our own queue rows by id,
  // cross-tenant by design — same rationale as /api/cron/.
  if (rel.includes('/api/webhooks/qstash/')) return { skipped: 'qstash' }
  return classifySource(rel, src, tables, exemptMap)
}

/**
 * Classify one app-dir page.js (PAGE-SCOPE.1, the TPL-IDOR.1 class). Server
 * pages run the same service-role client as routes, so an unguarded
 * `.from(t).eq('id', params.id)` in a page serves ANY tenant's row to any
 * logged-in user — invisible to the /api scan. Pages that never call
 * createServerClient() are skipped: client components and API-fed pages
 * query through /api routes (already scanned) or the RLS-bound browser
 * client. No cron/qstash path skips — those are /api system surfaces.
 */
export function classifyPage(rel, src, tables, exemptMap = EXEMPT) {
  return classifyAppFile(rel, src, tables, exemptMap)
}

/**
 * Classify one app-dir layout.js (PAGE-SCOPE.2, the W0.4 /offers class).
 * Identical rules to classifyPage — a layout's generateMetadata and body run
 * the same service-role client, for every page under it, and the
 * whole-file classifier reads both. Kept as its own export so a test can
 * pin that layouts and pages get the same verdict for the same source.
 */
export function classifyLayout(rel, src, tables, exemptMap = EXEMPT) {
  return classifyAppFile(rel, src, tables, exemptMap)
}

/** Shared page/layout classifier: skip without the service-role client. */
function classifyAppFile(rel, src, tables, exemptMap) {
  if (!src.includes('createServerClient(')) return { skipped: 'no-service-role' }
  return classifySource(rel, src, tables, exemptMap)
}

/** Shared findings loop behind classifyRoute/classifyPage. */
function classifySource(rel, src, tables, exemptMap) {
  const findings = []
  for (const table of tablesQueried(src, tables)) {
    const exemptReason = exemptMap[rel]?.[table]
    if (exemptReason) { findings.push({ table, exempt: true }); continue }
    const chains = extractQueryChains(src, table)
    const scoped = chains.some(chainHasTenantEvidence) || fileHasTenantEvidence(src)
    if (!scoped) findings.push({ table, exempt: false })
  }
  return { findings }
}

/** Stale EXEMPT entries: file gone, or file no longer queries the table. */
export function findStaleExemptions(exemptMap, readFile = (p) => {
  try { return fs.readFileSync(p, 'utf8') } catch { return null }
}) {
  const stale = []
  for (const [rel, byTable] of Object.entries(exemptMap)) {
    const src = readFile(rel)
    for (const table of Object.keys(byTable)) {
      if (src === null) { stale.push({ file: rel, table, why: 'file no longer exists' }); continue }
      if (!tablesQueried(src, [table]).length) {
        stale.push({ file: rel, table, why: 'route no longer queries this table' })
      }
    }
  }
  return stale
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function walk(dir, match, out = []) {
  const wanted = typeof match === 'function' ? match : (name) => name === match
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, match, out)
    else if (wanted(entry.name)) out.push(p)
  }
  return out
}

function main() {
  const tables = collectLocationTables(MIGRATIONS_ROOT)
  const files = walk(API_ROOT, 'route.js')
  // PAGE-SCOPE.1 — app-dir server pages are the same service-role surface;
  // PAGE-SCOPE.2 — so are layouts (generateMetadata + body). Neither basename
  // exists under src/app/api, so the two walks don't overlap.
  const appFiles = walk(APP_ROOT, isAppSurfaceFile)
  const pageFiles = appFiles.filter((f) => path.basename(f).startsWith('page.'))
  const layoutFiles = appFiles.filter((f) => path.basename(f).startsWith('layout.'))

  const failures = []
  let exemptCount = 0
  let scopedRoutes = 0
  let queryingRoutes = 0
  let systemSkipped = 0
  let pageExemptCount = 0
  let scopedPages = 0
  let queryingPages = 0
  let pagesSkipped = 0
  let layoutExemptCount = 0
  let scopedLayouts = 0
  let queryingLayouts = 0
  let layoutsSkipped = 0

  for (const file of files) {
    const rel = file.split(path.sep).join('/')
    const src = fs.readFileSync(file, 'utf8')
    const res = classifyRoute(rel, src, tables)
    if (res.skipped) { systemSkipped++; continue }
    const queried = tablesQueried(src, tables)
    if (queried.length) queryingRoutes++
    let failed = false
    let exempted = false
    for (const f of res.findings) {
      if (f.exempt) { exemptCount++; exempted = true; continue }
      failures.push({ file: rel, table: f.table })
      failed = true
    }
    if (queried.length && !failed && !exempted) scopedRoutes++
  }

  for (const file of pageFiles) {
    const rel = file.split(path.sep).join('/')
    const src = fs.readFileSync(file, 'utf8')
    const res = classifyPage(rel, src, tables)
    if (res.skipped) { pagesSkipped++; continue }
    const queried = tablesQueried(src, tables)
    if (queried.length) queryingPages++
    let failed = false
    let exempted = false
    for (const f of res.findings) {
      if (f.exempt) { pageExemptCount++; exempted = true; continue }
      failures.push({ file: rel, table: f.table })
      failed = true
    }
    if (queried.length && !failed && !exempted) scopedPages++
  }

  for (const file of layoutFiles) {
    const rel = file.split(path.sep).join('/')
    const src = fs.readFileSync(file, 'utf8')
    const res = classifyLayout(rel, src, tables)
    if (res.skipped) { layoutsSkipped++; continue }
    const queried = tablesQueried(src, tables)
    if (queried.length) queryingLayouts++
    let failed = false
    let exempted = false
    for (const f of res.findings) {
      if (f.exempt) { layoutExemptCount++; exempted = true; continue }
      failures.push({ file: rel, table: f.table })
      failed = true
    }
    if (queried.length && !failed && !exempted) scopedLayouts++
  }

  const stale = findStaleExemptions(EXEMPT)
  const todoLeaks = Object.entries(EXEMPT).flatMap(([relFile, byTable]) =>
    Object.entries(byTable)
      .filter(([, reason]) => reason.startsWith('TODO-LEAK:'))
      .map(([table]) => `${relFile} [${table}]`)
  )

  if (failures.length === 0 && stale.length === 0) {
    console.log(
      `✓ location scoping: ${tables.size} tenant tables (derived from migrations), ` +
      `${files.length} routes — ${queryingRoutes} query tenant tables ` +
      `(${scopedRoutes} scoped, ${exemptCount} table-exemptions), ${systemSkipped} cron/qstash skipped; ` +
      `${pageFiles.length} pages — ${queryingPages} query tenant tables ` +
      `(${scopedPages} scoped, ${pageExemptCount} table-exemptions), ${pagesSkipped} without service-role client; ` +
      `${layoutFiles.length} layouts — ${queryingLayouts} query tenant tables ` +
      `(${scopedLayouts} scoped, ${layoutExemptCount} table-exemptions), ${layoutsSkipped} without service-role client`
    )
    if (todoLeaks.length) {
      console.log(`  ⚠ ${todoLeaks.length} TODO-LEAK exemption(s) awaiting a fix PR:`)
      for (const t of todoLeaks) console.log(`    - ${t}`)
    }
    process.exit(0)
  }

  for (const f of failures) {
    console.error(`✗ UNSCOPED TENANT QUERY: ${f.file} — .from('${f.table}') with no location/org scoping in the handler`)
  }
  if (failures.length) {
    console.error(`
${failures.length} file/table pair(s) query a location_id-bearing table with no
detectable tenant scoping. Routes, server pages and layouts (generateMetadata
included) all run the service-role client (RLS bypassed), so an unscoped query
serves ANY tenant's rows. Fix by either:
  1. Scoping the query — .eq('location_id', …) / .in('location_id', ids)
     after assertLocationAccess(user, …), or an embedded-resource filter
     ('parent.location_id'), or fetch-by-pk + assertLocationAccessOr404 on
     the row's location_id.
  2. Delegating to a scoping helper — then ADD IT to SCOPING_HELPERS in
     scripts/check-location-scoping.mjs with a comment naming the file you
     verified it in. Only list helpers that actually apply the tenant scope.
  3. If the route is genuinely cross-tenant by design (webhook resolving the
     tenant from provider identifiers, master-only admin surface, capability
     token = the scope), adding an EXEMPT entry with the reason.
  4. If it's a REAL leak you can't fix in this PR, add an EXEMPT entry whose
     reason starts with 'TODO-LEAK:' so it stays loudly visible.
`)
  }
  for (const s of stale) {
    console.error(`✗ STALE EXEMPTION (${s.why}): ${s.file} [${s.table}]`)
  }
  process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
