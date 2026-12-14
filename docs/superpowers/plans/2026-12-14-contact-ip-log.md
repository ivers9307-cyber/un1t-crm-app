# Contact IP log (IPLOG.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save the IP address a person used each time they submit a public form or make a payment, and show that history to owners and managers on the contact page.

**Architecture:** One closed table (`contact_ip_log`), one module that writes and reads it (`src/lib/contact-ip-log.js`), a one-line call in each public route where the person is known, a server-rendered card on the contact page, and a daily purge cron. Nothing reads the table from a browser or the phone.

**Tech Stack:** Next.js 16 App Router, Supabase (service-role client), vitest with `createFakeDb`.

**Spec:** `docs/superpowers/specs/2026-12-14-contact-ip-log-design.md`

## Global Constraints

- The address is read only through `getClientIp()` (`src/lib/rate-limit.js`); the value `'unknown'` is never stored.
- A log write never fails or delays the request it rides on beyond one awaited insert: `recordContactIp` swallows every error and logs with ids only.
- `detail` holds operator copy (a product, offer or event name), never anything a customer typed. At most 200 characters.
- Viewers: `user.profileRole === 'master'`, or a role in `ADMIN_ROLES` (`owner`, `manager`) at the row's studio. Nobody else is sent rows.
- Retention: 365 days (`IP_LOG_RETENTION_DAYS`).
- The repository is public: tests use `example.test` addresses and the documentation ranges `203.0.113.0/24` and `198.51.100.0/24`.
- New database code starts with `// @ts-check`.
- Migrations are forward-only. 915 (the table) is applied to project `iyvtbjjxdggiadzwwvdj` before the snapshot is captured. 916 (the heartbeat row) is applied right after the code deploys, as 913 and 905 were.

## Review Focus

- A request with no usable address (`'unknown'`, empty, over 64 characters): the form still succeeds and no row is written. Pinned in Task 2.
- A failed insert (table unreadable): the form still succeeds. Pinned in Task 2.
- A staff member who is not an owner or manager at the row's studio opens the contact: no rows reach the page. Pinned in Task 2 (`ipLogStudiosFor`) and Task 5 (the page reads nothing).
- A contact seen at two studios, viewer a manager at one: only that studio's rows. Pinned in Task 2 (`loadContactIpLog`).
- A purchase row that was never paid: the card says "Started checkout", never "Paid". Pinned in Task 2.

---

### Task 1: The table, live, and the schema snapshot

**Files:**
- Create: `supabase/migrations/915_contact_ip_log.sql`
- Create: `supabase/migrations/916_contact_ip_log_purge_heartbeat.sql`
- Modify: `supabase/schema/snapshot.json`, `supabase/schema/database.d.ts` (generated)

**Interfaces:**
- Produces: table `public.contact_ip_log (id uuid pk default gen_random_uuid(), contact_id uuid not null → contacts(id) on delete cascade, location_id uuid not null → locations(id) on delete cascade, action text not null, detail text, ip_address text not null, user_agent text, source_type text, source_id uuid, created_at timestamptz not null default now())`; checks `char_length(ip_address) <= 64`, `char_length(user_agent) <= 512`, `char_length(detail) <= 200`; indexes `(contact_id, created_at desc)` and `(created_at)`; RLS on, no policy, `REVOKE ALL … FROM anon, authenticated`. Heartbeat row name `purge-contact-ip-log` (86400 s interval, 43200 s grace).

- [ ] **Step 1:** Write 915 in the house header style (WHY / WHAT / client decision / merge_contacts note: a plain foreign key with no freeze trigger, so no fold / rollback). `create table if not exists`, idempotent.
- [ ] **Step 2:** Write 916 as 913 is written (`INSERT … ON CONFLICT (name) DO UPDATE`), header saying it is applied right after deploy.
- [ ] **Step 3:** Confirm the project with Supabase `list_projects`, check `list_migrations` shows nothing past 914 that this would collide with, apply 915 with `apply_migration`, run `get_advisors` (security).
- [ ] **Step 4:** Capture the snapshot: run both queries in `supabase/schema/snapshot-queries.sql` with `execute_sql`, save each cell to the scratchpad, run `node scripts/schema-snapshot-build.mjs --columns <a> --rest <b> --through 915`.
- [ ] **Step 5:** Run `npm run check:schema-snapshot` and `npx vitest run tests/table-default-acl-guard.test.js`. Expected: pass (916 reported as newer, not failed).
- [ ] **Step 6:** Commit: `IPLOG.1 — the contact IP log table` then `IPLOG.1 — schema capture through migration 915`.

### Task 2: The module

**Files:**
- Create: `src/lib/contact-ip-log.js`
- Test: `src/lib/contact-ip-log.test.js`

**Interfaces:**
- Produces:
  - `IP_LOG_ACTIONS`: frozen `{ lead_form: 'Submitted a lead form', booking: 'Made a booking', class_booking: 'Booked a class', event_entry: 'Entered an event', host_list_signup: 'Joined a mailing list', promo_claim: 'Claimed a promo', trial_help: 'Asked for help with a trial', preferences: 'Changed their preferences', unsubscribe: 'Unsubscribed', purchase: 'Started checkout', donation: 'Made a donation' }`
  - `IP_LOG_RETENTION_DAYS = 365`, `IP_LOG_CARD_ROWS = 50`
  - `requestAddress(request) → { ip: string, userAgent: string|null }`
  - `ipLogRow({ contactId, locationId, action, ip, userAgent?, detail?, sourceType?, sourceId? }) → object|null` (pure; null when the contact, studio or address is missing, the address is `'unknown'` or over 64 characters, or the action is not in the list; trims `user_agent` to 512 and `detail` to 200)
  - `recordContactIp(db, args) → Promise<boolean>` (true when a row was written; never throws)
  - `ipLogStudiosFor(user) → null | string[]` (null means every studio, for a master; otherwise the studios where the user's role is in `ADMIN_ROLES`)
  - `loadContactIpLog(db, { contactId, studioIds }) → Promise<{ rows: Array<{ id, created_at, action, detail, ip_address, location_id, paid: boolean|null }>, error: boolean }>` (newest first, `IP_LOG_CARD_ROWS` rows; `studioIds` null reads every studio, an empty array reads nothing; `paid` is resolved for `source_type` `trial_purchase` / `offer_purchase` from that table's `paid_at`, null for every other row)
  - `ipLogLabel(row) → string` (`'Paid'` in place of `'Started checkout'` when `row.paid === true`; `": <detail>"` appended when there is one)

- [ ] **Step 1: Write the failing tests** with `createFakeDb`:
  - `ipLogRow` returns null for `ip: 'unknown'`, `ip: ''`, a 65-character address, a missing contact, a missing studio, `action: 'nope'`; trims a 600-character user agent to 512.
  - `recordContactIp` writes one row with the given fields and resolves true.
  - `recordContactIp` resolves false and does not throw when the insert errors (`errors: { contact_ip_log: { insert: { message: 'boom' } } }`) and when `db.from` throws.
  - `ipLogStudiosFor` is null for a master, `['s1']` for `rolesByLocation: { s1: 'manager', s2: 'staff', s3: 'head_coach' }`, `[]` for staff everywhere.
  - `loadContactIpLog` returns only the studio's rows for `studioIds: ['s1']`, reads nothing for `[]`, returns newest first, and marks a `trial_purchase` row `paid: true` only when its `trial_purchases.paid_at` is set.
  - `ipLogLabel` gives `'Paid: 14 day trial'` for a paid purchase row and `'Started checkout: 14 day trial'` for an unpaid one.
- [ ] **Step 2:** Run `npx vitest run src/lib/contact-ip-log.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement the module.
- [ ] **Step 4:** Run the test. Expected: PASS. Run `npm run check:types`.
- [ ] **Step 5:** Commit: `IPLOG.1 — the IP log module`.

### Task 3: Record on forms

**Files (each gains one `await recordContactIp(db, { … })` right after its contact id is known and its main write has succeeded):**
- Modify: `src/app/api/public/leads/route.js` (`lead_form`)
- Modify: `src/app/api/public/book/route.js` (`booking`, from the booking row's `contact_id`)
- Modify: `src/app/api/public/class-booking/route.js` (`class_booking`)
- Modify: `src/app/api/public/events/[slug]/register/route.js` (`event_entry`: the entrant and the team captain, never a roster member someone else typed in)
- Modify: `src/app/api/public/host-list/[slug]/subscribe/route.js` (`host_list_signup`)
- Modify: `src/app/api/public/corp-claims/route.js` (`promo_claim`)
- Modify: `src/app/api/public/trial-purchases/help/route.js` (`trial_help`)
- Modify: `src/app/api/preferences/[token]/route.js` (`preferences`)
- Modify: `src/app/api/unsubscribe/[token]/route.js` (`unsubscribe`)
- Test: `tests/contact-ip-log-wiring-guard.test.js`, plus one behaviour case in `src/app/api/public/leads/route.test.js`

**Interfaces:**
- Consumes: `recordContactIp`, `requestAddress` from Task 2.

- [ ] **Step 1: Write the failing guard.** `tests/contact-ip-log-wiring-guard.test.js` holds a table of `[file, action]` for every file in Tasks 3 and 4 and asserts each file imports `recordContactIp` from `@/lib/contact-ip-log` and calls it with `action: '<action>'`; it also asserts every action in the table is a key of `IP_LOG_ACTIONS`, and that no file under `src/lib/agent-tools/`, `mobile/` or `shared/` names `contact_ip_log`.
- [ ] **Step 2: Write the failing behaviour case** in the leads route test: a successful submission calls `recordContactIp` with `{ contactId, locationId, action: 'lead_form', ip: '203.0.113.7' }`; a submission the route refuses (rate limit) does not.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4:** Add the calls. Each existing route test that mocks its imports gets `vi.mock('@/lib/contact-ip-log', …)` only where it would otherwise hit an unmocked database.
- [ ] **Step 5:** Run the guard, the leads test and the test files beside each changed route. Expected: PASS.
- [ ] **Step 6:** Commit: `IPLOG.1 — forms record the address`.

### Task 4: Record on payments

**Files:**
- Modify: `src/app/api/public/trial-purchases/route.js` (`purchase`, `detail` the product name, `sourceType: 'trial_purchase'`, `sourceId` the new row's id, after the row is inserted)
- Modify: `src/lib/offer-checkout.js` (un1t.online rail, where the contact is known at checkout: `purchase`, `sourceType: 'offer_purchase'`)
- Modify: `src/lib/offer-purchase-paid.js` (Revolut rail, where the buyer is linked only once paid: read the held address from `offer_purchases.attribution` BEFORE `sendOfferPurchaseConversion` strips it, record after the contact is linked)
- Modify: `src/lib/trial-purchase-conversion.js` (export `heldClientData(attribution) → { ip, userAgent } | null`)
- Modify: `src/lib/donation-payments.js` (`donation`, in `linkDonorContact`, only for the observer that won the stamp and only when it was handed an address)
- Test: `src/lib/offer-purchase-paid.test.js` (new or existing), `src/lib/trial-purchase-conversion.test.js`, the wiring guard from Task 3

**Interfaces:**
- Consumes: `recordContactIp` (Task 2).
- Produces: `heldClientData(attribution)`.

- [ ] **Step 1: Write the failing tests:** `heldClientData` returns `{ ip: '203.0.113.7', userAgent: 'UA' }` from `{ client_ip, client_user_agent }` and null when there is no `client_ip`; `runOfferPaidSideEffects` records `{ action: 'purchase', sourceType: 'offer_purchase', sourceId: purchase.id, ip: '203.0.113.7' }` for the linked contact, records nothing when the row held no address, and still sends the receipt when the record fails.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The attribution's address still leaves the row in the same write as before; nothing about that write changes.
- [ ] **Step 4:** Run the tests beside each changed file and the wiring guard. Expected: PASS.
- [ ] **Step 5:** Commit: `IPLOG.1 — payments record the address`.

### Task 5: The card on the contact page

**Files:**
- Create: `src/components/contact/ContactIpLogCard.jsx`
- Test: `src/components/contact/ContactIpLogCard.test.jsx`
- Modify: `src/app/(sales)/contacts/[id]/page.js` (read with `loadContactIpLog` only when `ipLogStudiosFor(user)` is null or non-empty; render the card under the consent history)

**Interfaces:**
- Consumes: `loadContactIpLog`, `ipLogStudiosFor`, `ipLogLabel` (Task 2).
- Produces: `<ContactIpLogCard rows studioNames zones timezone />`, a server-safe component with no client state.

- [ ] **Step 1: Write the failing test:** with two rows it shows "IP addresses", "Latest: 203.0.113.7", each row's label and address, newest first; with no rows it shows "No addresses recorded yet."; times are rendered in the studio zone passed in (same helper the page's other server-rendered cards use).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement the card with `@/components/ui` primitives and `un1t-*` tokens, then wire the page.
- [ ] **Step 4:** Run the card test, `npx vitest run src/components/contact`, `npm run check:location-scoping`. Expected: PASS.
- [ ] **Step 5:** Commit: `IPLOG.1 — the IP addresses card`.

### Task 6: The 12-month purge

**Files:**
- Create: `src/app/api/cron/purge-contact-ip-log/route.js`
- Test: `src/app/api/cron/purge-contact-ip-log/route.test.js`
- Modify: `vercel.json` (one entry, a free minute between 04:00 and 05:30 UTC)
- Modify: `src/lib/stamped-heartbeats.js` (`'purge-contact-ip-log'`, in alphabetical place)

**Interfaces:**
- Consumes: `IP_LOG_RETENTION_DAYS` (Task 2).

- [ ] **Step 1: Write the failing test**, the same four properties `purge-agent-decisions/route.test.js` pins: 401 without `CRON_SECRET`; rows older than 365 days go and younger rows stay; a clean or idle run stamps; a failed scan or delete answers 500 and does not stamp.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement with `defineCron({ heartbeat: 'purge-contact-ip-log' }, …)`, the delete-as-you-go paging of `purge-agent-decisions`, `maxDuration = 120`.
- [ ] **Step 4:** Run the test, `npx vitest run tests/stamped-heartbeats.test.js`, `npm run check:route-guards`. Expected: PASS.
- [ ] **Step 5:** Commit: `IPLOG.1 — rows leave after 12 months`.

### Task 7: The rules, and the whole mirror

**Files:**
- Modify: `docs/rules/conventions.md` (the HATCHTRACK.1 line: the IP log is the second reader of the held address; a new IPLOG.1 rule: one writer, who may read, what `detail` may hold, 365 days, a new public form adds one call and a line in the wiring guard)
- Modify: `CLAUDE.md` and `AGENTS.md` (identical files: one line under "Conventions that bite")
- Modify: `docs/architecture/REFERENCE.md` only if it lists tables or crons by name

- [ ] **Step 1:** Write the rule and the one-liners.
- [ ] **Step 2:** Run the CI mirror from `CLAUDE.md` and `npm run build`. Expected: all pass.
- [ ] **Step 3:** Commit: `IPLOG.1 — the rule`. The changelog entry (`docs/changelog/entries/<PR>.md`) is added when the pull request has its number.
