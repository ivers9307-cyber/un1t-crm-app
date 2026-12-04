# Venue Hire Fee (HIREFEE.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Charge a host's saved card a per-event venue hire fee on the platform Stripe account two days before each event held in a studio, with hourly retries, a pay link on final failure, and staff waive, retry and refund.

**Architecture:** A pure rules module decides which events carry a fee, when it is due and what a Stripe answer means. A thin Stripe module is the only place that talks to Stripe for this feature (Customer, SetupIntent, off-session PaymentIntent, refund), always on the platform account and always pinned to `card`. An hourly `defineCron` job ensures one `host_hire_fees` row per qualifying event and charges the due ones through a compare-and-set claim, asking Stripe for existing PaymentIntents of that fee before any attempt. Host routes (`withHostAuth`) power a new Billing page; staff routes (`withAuth`) power the host settings screen.

**Tech Stack:** Next.js 16 App Router (JavaScript), Supabase Postgres (service role), `stripe` ^23 and `@stripe/stripe-js` ^10 (Payment Element), vitest with `createFakeDb` and PGlite, Postmark.

**Spec:** `docs/superpowers/specs/2026-12-02-host-venue-hire-fee-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Work only in the worktree `/Users/richardivers/code/un1t-crm-host-hire-fee`, branch `host-hire-fee`. Check the branch before every commit. Never touch `~/code/un1t-crm`.
- Commit messages start `HIREFEE.1 — ` and end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. A subagent must use that exact trailer, not its own model's.
- The repo is public: no host or customer names anywhere (code, tests, docs, PR). Use "a host".
- Read before editing: `docs/rules/data-access.md`, `docs/rules/crons-webhooks.md`, `docs/rules/supabase-traps.md`, `docs/rules/time-routing-forms.md`, `docs/rules/conventions.md`.
- Every Stripe call in this feature is on the platform account (no `stripeAccount` option) and every SetupIntent and PaymentIntent has `payment_method_types: ['card']`.
- Attempts: at most 4 per automatic cycle (1 first attempt + 3 retries), 60 minutes apart. Due time: 09:00 in the venue studio's zone, 2 calendar days before `race_date`.
- An event carries a fee when `host_id` is set, `venue_location_id` is set, `held_offsite` is not true, and the fee resolves above 0 (`race_events.venue_hire_fee_cents` if not null, else `event_hosts.venue_hire_fee_cents`).
- "Live" means `active === true && status === 'published'` (`eventIsPublic`, `src/lib/host-events.js`).
- Zone maths only through `@/lib/location-time`. No zone literal.
- Destructure `error` from every write or use `checkedWrite` (`src/lib/checked-write.js`). API responses are `{ success, data?, error?, issues? }`; never return raw database text.
- New routes: host routes use `withHostAuth`, staff routes use `withAuth`. Detail routes answer 404 for a row that is not the caller's, never 403.
- The three host write routes (consent and card save, pay, pay confirm) answer 403 `{ error: 'view_only' }` when `session.impersonatedBy` is set.
- Every non-submit `<button>` inside a `<form>` has `type="button"`. Host portal UI uses the `host-ui.js` class constants and `bg-host-*`/`text-host-*` tokens only (no raw colours: `tests/host-theme-raw-colours-guard.test.js`). Staff UI uses `@/components/ui`.
- Migration number: 893 when written; re-check `supabase/migrations` after syncing main and renumber if taken. Do not apply it to the live project inside a task: Task 10 does that once, deliberately.
- Run single test files while working (`npx vitest run <file>`). Run the full CI mirror once, in Task 10, and never beside `npm run build` (8 GB machine).

## Review Focus

1. A run crashes after Stripe took the money but before the row was written: the next run must settle the row as charged, not charge again. (Task 4)
2. The host replaces their card while a fee is mid-retry: the in-flight attempt keeps its frozen card; no idempotency error leaves the row stuck. (Task 4)
3. An event is unpublished, deactivated or deleted between the claim and the charge: nothing is charged. (Task 4)
4. Staff press Retry now, or the host presses Pay now, in the same minute the cron is charging the same fee: one charge at most. (Tasks 4, 6, 8)
5. A studio whose zone is not the server's: 09:00 two days before is computed in the venue studio's zone, including across a clock change. (Task 2)

---

### Task 1: Migration 893 and its tests

**Files:**
- Create: `supabase/migrations/893_host_hire_fees.sql`
- Create: `tests/migration-893-host-hire-fees.test.js`
- Modify: `tests/role-access.test.js` (add a server-only block, copying the mig 892 block at "Glofox plan purchases are server-only")

**Interfaces:**
- Produces, on `event_hosts`: `venue_hire_fee_cents int not null default 0 check (between 0 and 1000000)`, `stripe_customer_id text`, `hire_payment_method_id text`, `hire_card_brand text`, `hire_card_last4 text`, `hire_card_exp_month int`, `hire_card_exp_year int`, `hire_consent_at timestamptz`, `hire_consent_version text`, `hire_consent_by uuid` (the host user's auth id).
- Produces, on `race_events`: `venue_hire_fee_cents int null check (null or between 0 and 1000000)`.
- Produces table `public.host_hire_fees`: `id uuid pk`, `race_event_id uuid not null unique references race_events on delete cascade`, `host_id uuid not null references event_hosts on delete cascade`, `organization_id uuid not null`, `venue_location_id uuid references locations on delete set null`, `amount_cents int not null`, `currency text not null default 'EUR'`, `status text not null default 'pending' check in ('pending','charging','retry_scheduled','outstanding','charged','waived','refunded','skipped')`, `charge_due_at timestamptz not null`, `attempts int not null default 0`, `next_attempt_at timestamptz`, `charge_started_at timestamptz`, `charged_at timestamptz`, `payment_method_id text`, `stripe_payment_intent_id text`, `paid_via text check in ('auto','host_paid')`, `failure_code text`, `failure_message text`, `waived_at`, `waived_by uuid`, `waive_reason text`, `refunded_amount_cents int not null default 0`, `refunded_at`, `refunded_by uuid`, `stripe_refund_id text`, `created_at`, `updated_at`. Index on `(status, charge_due_at)` and on `(host_id)`.
- Produces a `cron_heartbeats` row `host-hire-fees` (interval 3600, grace 5400), `ON CONFLICT (name) DO UPDATE SET last_ok_at = now()` so re-applying after deploy re-arms it.

- [ ] **Step 1: Write the failing migration test** (PGlite replay, pattern of `tests/migration-824-event-rating-requests-heartbeat.test.js`). Assert: the table exists with the status CHECK refusing `'bogus'`; `race_event_id` is unique (second insert for the same event fails); `event_hosts.venue_hire_fee_cents` defaults to 0 and refuses -1; `race_events.venue_hire_fee_cents` accepts null and 0; the heartbeat row exists with `expected_interval_seconds = 3600`; the file re-applies cleanly.
- [ ] **Step 2: Add the role-access block.** Every session (`master`, `ownerA`, `managerA`, `staffA`, `member`, anon) is refused select, insert, update and delete on `host_hire_fees`; replay the migration file when the snapshot lacks the table, as the 892 block does.
- [ ] **Step 3: Run both; expect FAIL** (`npx vitest run tests/migration-893-host-hire-fees.test.js tests/role-access.test.js`): migration file missing.
- [ ] **Step 4: Write the migration.** One transaction, `SET LOCAL lock_timeout = '5s'`. Header comment in the house style (WHY, WHAT, GRANTS, ORDER: apply before the code deploys). `ALTER TABLE … ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.host_hire_fees FROM anon, authenticated;` no policy. An `updated_at` trigger reusing the function `event_hosts` already uses. State the column-grant decision for the new `event_hosts` and `race_events` columns in the header (check `supabase/schema/access.json` for whether those tables are column-granted; if a client role can read them, the new columns must not be granted).
- [ ] **Step 5: Run both tests; expect PASS.** Also run `npx vitest run tests/table-default-acl-guard.test.js tests/function-execute-guard.test.js`.
- [ ] **Step 6: Commit.**

### Task 2: Pure rules module

**Files:**
- Create: `src/lib/host-hire-fee.js`
- Test: `src/lib/host-hire-fee.test.js`

**Interfaces (Produces):**
- `HIRE_FEE_STATUSES`, `MAX_AUTO_ATTEMPTS = 4`, `RETRY_GAP_MS = 60 * 60_000`, `DUE_DAYS_BEFORE = 2`, `DUE_LOCAL_TIME = '09:00'`, `STUCK_CHARGING_MS = 15 * 60_000`, `HIRE_CONSENT_VERSION = '2026-12-v1'`, `WAIVABLE = ['pending','retry_scheduled','outstanding']`, `RETRYABLE = ['outstanding']`.
- `resolveHireFeeCents(event, host): number` — event override if not null, else host default; never negative.
- `eventCarriesHireFee(event, host): boolean` — the Global Constraints rule.
- `hireFeeDueAtMs(raceDate: 'YYYY-MM-DD', zone: string): number|null` — `zonedWallClockToInstant(addDaysISO(raceDate, -2), '09:00', zone)`.
- `classifyDecline(error): 'retry' | 'needs_action' | 'hard'` — from a Stripe error's `code`/`decline_code`: `authentication_required` → `needs_action`; `lost_card`, `stolen_card`, `expired_card`, `pickup_card`, `restricted_card`, `do_not_try_again`, `revocation_of_authorization`, `revocation_of_all_authorizations`, `invalid_account`, `card_not_supported` → `hard`; anything else → `retry`.
- `patchAfterAttempt({ fee, outcome, nowMs }): object` — `outcome` is `{ kind: 'succeeded', paymentIntentId }`, `{ kind: 'declined', class, code, message, paymentIntentId? }` or `{ kind: 'processing', paymentIntentId }`. Succeeded → `status 'charged'`, `charged_at`, `paid_via 'auto'`, clears failure and `charge_started_at`. Declined with class `retry` and `fee.attempts + 1 < 4` → `retry_scheduled`, `attempts + 1`, `next_attempt_at = now + 1h`; otherwise → `outstanding`, `attempts + 1`. Processing → leaves `charging` and keeps `charge_started_at`.
- `studioIsLockedForHost(event, feeRowExists: boolean): boolean` — true when a fee row exists for the event.
- `feeStateLabel(fee, zone): string` — "Due Thu 10 Dec", "Paid 26 Nov", "Could not be taken", "Waived", "Refunded", "Not charged".

- [ ] **Step 1: Write the failing tests.** Include, with exact values: `resolveHireFeeCents({ venue_hire_fee_cents: null }, { venue_hire_fee_cents: 15000 }) === 15000`; override `0` → `0` and `eventCarriesHireFee` false; `held_offsite: true` → false; no `venue_location_id` → false. `hireFeeDueAtMs('2026-12-12', zone)` equals `zonedWallClockToInstant('2026-12-10', '09:00', zone)` for the test zone taken from `PLATFORM_TZ`, and for an event on the Tuesday after a spring clock change the result is still 09:00 local (Review Focus 5; build the expected value with `formatInZone`). `classifyDecline({ code: 'authentication_required' }) === 'needs_action'`; `{ decline_code: 'insufficient_funds' }` → `'retry'`; `{ decline_code: 'stolen_card' }` → `'hard'`. `patchAfterAttempt` over attempts 0..3 with class `retry`: statuses `retry_scheduled, retry_scheduled, retry_scheduled, outstanding`, and `next_attempt_at` exactly 3 600 000 ms after `nowMs`; class `hard` at attempt 0 → `outstanding`; succeeded → `charged`.
- [ ] **Step 2: Run; expect FAIL** (module missing).
- [ ] **Step 3: Implement** in `src/lib/host-hire-fee.js`, importing zone helpers from `@/lib/location-time` only.
- [ ] **Step 4: Run; expect PASS.** `npm run check:guardrails` (the zone-literal guard).
- [ ] **Step 5: Commit.**

### Task 3: Stripe module

**Files:**
- Create: `src/lib/host-hire-stripe.js`
- Test: `src/lib/host-hire-stripe.test.js` (mock `@/lib/stripe` `getStripe`)

**Interfaces (Produces):**
- `ensureHostCustomer(db, host): Promise<string>` — returns `host.stripe_customer_id` or creates a Customer (`name`, `email`, `metadata: { un1t_host_id }`, idempotency key `hire-customer:<host.id>`) and stores it with a write guarded on `stripe_customer_id IS NULL`; on a zero-row write re-reads and returns the stored id.
- `createCardSetupIntent(customerId): Promise<{ clientSecret: string }>` — `usage: 'off_session'`, `payment_method_types: ['card']`.
- `readSetupIntentCard(setupIntentId, customerId): Promise<{ paymentMethodId, brand, last4, expMonth, expYear } | null>` — null unless `status === 'succeeded'`, the customer matches and the payment method is a card.
- `findFeePaymentIntents(customerId, feeId): Promise<Array<{ id, status, amount }>>` — lists the customer's PaymentIntents (paginate; limit 100 per page) and filters on `metadata.hire_fee_id === feeId`.
- `chargeSavedCard({ fee, customerId, description }): Promise<outcome>` — one `paymentIntents.create` with `amount: fee.amount_cents`, `currency`, `customer`, `payment_method: fee.payment_method_id`, `off_session: true`, `confirm: true`, `payment_method_types: ['card']`, `metadata: { hire_fee_id, race_event_id, host_id, attempt }`, idempotency key `hire-fee:<fee.id>:<fee.attempts>`. Returns the `outcome` shape Task 2 defines. A thrown `StripeCardError` becomes `{ kind: 'declined', class: classifyDecline(err), code, message, paymentIntentId: err.payment_intent?.id }`. Any other throw (network, 5xx, idempotency error) propagates.
- `createPayNowIntent({ fee, customerId }): Promise<{ clientSecret, paymentIntentId }>` — on-session PaymentIntent, `setup_future_usage` unset, same metadata plus `paid_via: 'host_paid'`.
- `retrievePaymentIntent(id): Promise<{ id, status, amount, customer, metadata }>`.
- `refundHireFee({ paymentIntentId, amountCents, idempotencyKey }): Promise<{ refundId }>`.

- [ ] **Step 1: Write the failing tests.** Assert the exact parameters above reach the mocked SDK (notably `payment_method_types: ['card']`, no `stripeAccount` option anywhere, and the idempotency keys); a `StripeCardError` with `code: 'authentication_required'` returns class `needs_action`; a generic `Error('socket hang up')` is rethrown; `readSetupIntentCard` returns null for a SetupIntent whose customer differs; `findFeePaymentIntents` ignores an intent with another fee id.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit.**

### Task 4: The charge run and the cron

**Files:**
- Create: `src/lib/host-hire-fee-run.js`
- Create: `src/app/api/cron/host-hire-fees/route.js`
- Modify: `vercel.json` (add `{ "path": "/api/cron/host-hire-fees", "schedule": "20 * * * *" }`)
- Test: `src/lib/host-hire-fee-run.test.js` (`createFakeDb`; mock `./host-hire-stripe`, `./host-hire-fee-notify`)

**Interfaces:**
- Consumes: Task 2 and Task 3 exports; `notifyHireFeeCharged`, `notifyHireFeeOutstanding` from Task 5 (mocked here; create the module with those two names as part of this task if Task 5 has not landed, and Task 5 fills them in).
- Produces: `ensureHireFeeRows(db, { nowMs }): Promise<{ inserted, retimed, removed }>`; `claimFee(db, feeId, fromStatuses, nowMs): Promise<fee|null>` (compare-and-set to `charging`, stamping `charge_started_at`, and freezing `amount_cents` and `payment_method_id` when `attempts === 0`); `chargeOneFee(db, fee, { nowMs, manual? }): Promise<{ result: 'charged'|'retry_scheduled'|'outstanding'|'skipped'|'unpublished'|'in_doubt' }>`; `chargeDueHireFees(db, { nowMs, budgetMs }): Promise<counts>`.

`chargeOneFee` order, which the tests pin: (1) re-read the event and host; not live → row back to `pending`, result `unpublished`; `race_date` before today in the venue zone → `skipped`; fee resolves to 0 → `skipped`. (2) `findFeePaymentIntents`: any `succeeded` → settle as charged with that intent, no new attempt; any `processing` or `requires_capture` → leave `charging`, result `in_doubt`. (3) no `hire_payment_method_id` or no `hire_consent_at` → `outstanding` with `failure_code 'no_card'`, notify. (4) `chargeSavedCard`; apply `patchAfterAttempt`; on a rethrown error leave the row `charging` (result `in_doubt`) so the next run reconciles through step 2. (5) notifications on `charged` and on reaching `outstanding`.

`chargeDueHireFees` selects rows with status `pending` or `retry_scheduled` whose due or next-attempt time has passed, plus `charging` rows older than `STUCK_CHARGING_MS`, plus `outstanding` rows that hold a `stripe_payment_intent_id` not yet settled (the Pay now backstop).

- [ ] **Step 1: Write the failing tests.** One test per numbered branch above, plus: Review Focus 1 (row `charging`, Stripe lists a succeeded intent for the fee → row `charged`, `chargeSavedCard` not called); Review Focus 2 (card replaced on the host after attempt 0 was claimed: the attempt uses the frozen `payment_method_id`; after a recorded decline, the next claim refreshes it from the host); Review Focus 3 (event `active: false` at charge time → `chargeSavedCard` not called); Review Focus 4 (two `claimFee` calls for the same row: the second returns null); four declines in a row end `outstanding` with `attempts === 4` and exactly one outstanding notification; `ensureHireFeeRows` inserts one row for a qualifying published event, none for a draft, re-times a `pending` row when `race_date` moves, never touches a `charged` row, and is a no-op on a second call.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement the run module**, then the cron route as `export const GET = defineCron({ heartbeat: 'host-hire-fees' }, …)` with `export const maxDuration = 300` and a 240 s budget; return counts only (no names or amounts) as the outcome; `ok: false` only when the first read fails.
- [ ] **Step 4: Run; expect PASS.** Also `npx vitest run tests/cron-define-guard.test.js tests/vercel-crons.test.js tests/cron-heartbeat-schedule-pins.test.js` and `npm run check:route-guards`.
- [ ] **Step 5: Commit.**

### Task 5: Emails and alerts

**Files:**
- Create: `src/lib/host-hire-fee-email.js` (pure `render*` and `*Subject` builders, pattern of `src/lib/host-onboarding-email.js`)
- Create or fill: `src/lib/host-hire-fee-notify.js`
- Test: `src/lib/host-hire-fee-email.test.js`, `src/lib/host-hire-fee-notify.test.js`

**Interfaces (Produces):**
- `notifyHireFeeCharged(db, { fee, event, host }): Promise<void>` — receipt email to `assembleHostRecipients` (see `src/lib/host-notifications.js`), then `notifyNewSale(db, { source: 'venue_hire', saleId: fee.id, locationId: fee.venue_location_id, itemName: 'Venue hire: <event name>', amountCents: fee.amount_cents })`.
- `notifyHireFeeOutstanding(db, { fee, event, host, reason }): Promise<void>` — email to the host with a link to `<customer base url>/host/billing` (`resolveCustomerBaseUrl(db, host.anchor_location_id)`); copy differs for `reason: 'no_card'` ("add a card") and a decline ("could not be taken"). Then `sendOpsAlert({ organizationId, locationId: fee.venue_location_id, subject, htmlBody, pushBody })`.
- Both never throw: each side effect in its own try/catch, failures logged with `logWarn`.

- [ ] **Step 1: Write the failing tests.** Email builders: escape a `<script>` event name; include the amount as `€150.00`, the event name, the event date and the Billing link; the organisation brand from `resolveHostOrgBrand` appears and no literal gym name does. Notify: a throwing email sender still reaches `sendOpsAlert`; `notifyNewSale` is called with `source: 'venue_hire'` and the venue studio id, never the anchor location.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Check whether `notifyNewSale` sources or `sendPush` categories are enumerated anywhere (`src/lib/sale-alert-sources.js`, mobile parity); register `venue_hire` wherever the existing sources are listed.
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit.**

### Task 6: Host billing API

**Files:**
- Create: `src/lib/host-billing.js` (`loadHostBilling(db, hostId)`: fee setting, card display fields, consent date, fees joined to event name and date, newest first; named columns only)
- Create: `src/app/api/host/billing/route.js` (GET)
- Create: `src/app/api/host/billing/setup-intent/route.js` (POST → `{ clientSecret }`)
- Create: `src/app/api/host/billing/card/route.js` (POST `{ setup_intent_id, consent: true }`)
- Create: `src/app/api/host/billing/fees/[id]/pay/route.js` (POST → `{ clientSecret }`)
- Create: `src/app/api/host/billing/fees/[id]/pay/confirm/route.js` (POST)
- Modify: `src/lib/schemas.js` (Zod bodies; ids with `uuidLike`)
- Test: one `route.test.js` beside each route

**Interfaces:**
- Consumes: Task 3 and Task 4 exports.
- Produces: `GET /api/host/billing` → `{ success, data: { fee_cents, currency, card: { brand, last4, exp_month, exp_year } | null, consent_at, publishable_key_present, fees: [{ id, event_id, event_name, race_date, amount_cents, status, charge_due_at, charged_at, state_label }] } }`.

Rules the tests pin: all five use `withHostAuth`; a fee id that belongs to another host is 404; the three write routes answer 403 `view_only` under impersonation; `card` refuses without `consent === true` (400) and when `readSetupIntentCard` returns null (409), and on success writes the card fields plus `hire_consent_at`, `hire_consent_version = HIRE_CONSENT_VERSION`, `hire_consent_by = session.authUserId`; `pay` is allowed only for `outstanding` fees, first runs the `findFeePaymentIntents` check (a succeeded intent settles the fee and answers `{ already_paid: true }`), stores the new intent id on the row; `pay/confirm` retrieves the intent from Stripe, requires `status === 'succeeded'`, the host's customer and matching `metadata.hire_fee_id`, then moves `outstanding → charged` with `paid_via 'host_paid'` under a status-guarded update and calls `notifyHireFeeCharged`.

- [ ] **Step 1: Write the failing route tests** for each rule above.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** `withHostAuth(` is not a recognised scoping helper for `check:location-scoping`; if the check flags a route, follow the existing precedent (`scripts/check-location-scoping.mjs`, the `host/events/[id]/checkin/all` entry) and explain the host fence in the entry's comment.
- [ ] **Step 4: Run; expect PASS.** `npx vitest run tests/route-wrapper-guard.test.js`; `npm run check:route-guards && npm run check:location-scoping && npm run check:select-columns`.
- [ ] **Step 5: Commit.**

### Task 7: Host Billing page

**Files:**
- Create: `src/app/host/(portal)/billing/page.js` (server component: `getCurrentHost`, `loadHostBilling`)
- Create: `src/components/host/HostBillingCard.jsx` (client: saved card, Add or Replace with the Payment Element and the consent tick box)
- Create: `src/components/host/HostHireFeeList.jsx` (client: fee rows, Pay now)
- Modify: `src/components/host/HostNav.jsx` (`LINKS`: add `{ href: '/host/billing', label: 'Billing', exact: false }` after Earnings)
- Modify: `src/app/host/(portal)/page.js` (two attention items: an outstanding fee; an upcoming fee-bearing event with no card)
- Test: `src/app/host/(portal)/billing/page.test.js`, component tests beside each component, and extend `src/app/host/(portal)/page.test.js`

**Interfaces:**
- Consumes: Task 6 routes. Stripe.js via `loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)` with no connected account; `stripe.elements({ clientSecret })`, a `payment` element, `stripe.confirmSetup({ elements, redirect: 'if_required' })` and, for Pay now, `stripe.confirmPayment({ elements, redirect: 'if_required' })`.

Behaviour: the page is hidden behind nothing (always in the nav) but shows "No venue hire fee applies to your events" when `fee_cents === 0` and there are no fee rows. The consent box is unticked by default and Save is disabled until it is ticked. Under view-as, the write controls render disabled with "Viewing as host: billing is read-only". Layout follows the sketch in the spec. No function props cross from the server page to a client component (plain data only).

- [ ] **Step 1: Write the failing tests** (jsdom, mock `@stripe/stripe-js`): the fee line reads `€150.00 per event, charged two days before`; the consent box gates Save; a successful `confirmSetup` posts `{ setup_intent_id, consent: true }` to `/api/host/billing/card`; an outstanding row shows Pay now and a charged row does not; view-as disables the controls; the nav has Billing; the Overview shows each attention item only in its condition.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.** `npx vitest run tests/host-theme-raw-colours-guard.test.js tests/host-theme-contrast.test.js`.
- [ ] **Step 5: Commit.**

### Task 8: Staff controls

**Files:**
- Modify: `src/app/api/hosts/[id]/route.js` (PATCH schema: `venue_hire_fee_cents: z.number().int().min(0).max(1000000).optional()`)
- Modify: `src/lib/hosts.js` (`HOST_COLS`: add `venue_hire_fee_cents` and the card display and consent columns; never `stripe_customer_id` or `hire_payment_method_id` to a client)
- Create: `src/app/api/hosts/[id]/hire-fees/route.js` (GET list)
- Create: `src/app/api/hosts/[id]/hire-fees/[feeId]/waive/route.js`, `…/retry/route.js`, `…/refund/route.js` (POST)
- Create: `src/app/api/hosts/[id]/hire-card/route.js` (DELETE: clears the card and consent fields)
- Modify: `src/app/api/events/[id]/route.js` and the staff event form (the per-event override; `ADMIN_ROLES` only, host events only)
- Modify: `src/components/settings/HostDetail.jsx` (fee field beside "Booking fee per ticket"; a "Venue hire" card with card status, consent date and the fee list with the three actions)
- Test: a `route.test.js` beside each new route; extend the existing tests for the two modified routes

**Interfaces:**
- Consumes: Task 3 `refundHireFee`, Task 4 `claimFee` and `chargeOneFee`.

Rules the tests pin: every route uses `withAuth` with roles `['master','owner','manager']` and loads the host through `loadHostForOrg` (a host of another organisation is 404, and so is a fee id that is not that host's); **waive** requires a `reason`, only from `WAIVABLE` statuses, status-guarded; **retry** only from `outstanding`, goes through `claimFee` then `chargeOneFee(…, { manual: true })` (one attempt, not a new cycle of four; a decline returns the row to `outstanding`); **refund** is `master` and `owner` only (a manager is 403), only for `charged` or part-refunded fees, body `{ amount_cents?, reason, request_id }`, amount capped at `amount_cents - refunded_amount_cents`, idempotency key `hire-refund:<fee.id>:<request_id>`, full refund sets `refunded`, partial keeps `charged` and adds to `refunded_amount_cents`. A refund never changes the event.

- [ ] **Step 1: Write the failing tests.**
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.** `npm run check:route-guards && npm run check:location-scoping && npm run check:select-columns && npm run check:mobile-parity`.
- [ ] **Step 5: Commit.**

### Task 9: Lock the studio after publishing

**Files:**
- Modify: `src/app/api/host/events/[id]/route.js` (PUT)
- Modify: `src/components/host/HostEventForm.jsx` and the edit page that feeds it (`src/app/host/(portal)/events/[id]/edit/`)
- Test: extend the PUT route's test file; a form test

**Interfaces:**
- Consumes: Task 2 `studioIsLockedForHost`.

Behaviour: when a `host_hire_fees` row exists for the event, a PUT whose `venue_location_id` differs from the stored one answers 409 `{ error: 'studio_locked', message: 'The studio for this event is fixed. Ask the studio to change it.' }`; a PUT that omits the field or repeats the stored value succeeds, and every other field still saves. The form shows the studio as read-only text with that line and does not send the field. Staff routes are unchanged. A failed read of the fee row refuses the studio change (fail closed) but lets other fields save.

- [ ] **Step 1: Write the failing tests**: locked change → 409 and no write; locked, same value → 200; locked, other fields changed → 200 and written; no fee row → studio change allowed as today; form renders read-only when `studioLocked` is true.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Keep `tests/host-event-columns-guard.test.js` and `tests/host-event-edit-roundtrip-guard.test.js` passing.
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit.**

### Task 10: Rules, changelog, migration, checks, PR

**Files:**
- Modify: `CLAUDE.md` (one line under "Glofox, Xero and un1t.online" or "Conventions that bite") and `docs/rules/integrations.md` (the full rule: hire fee charges live only in `host-hire-stripe.js`, platform account, card only, and every attempt first asks Stripe for the fee's PaymentIntents)
- Modify: `docs/architecture/INTEGRATIONS.md` (Stripe section: saved cards on the platform account; no new env var, no new webhook)
- Create: `docs/changelog/entries/<PR>.md`
- Modify: `supabase/schema/snapshot.json`, `supabase/schema/access.json`, the generated types

- [ ] **Step 1: Sync main** (`git fetch origin main && git merge origin/main`); renumber the migration if 893 was taken and update its tests.
- [ ] **Step 2: Apply the migration** with Supabase MCP to project `iyvtbjjxdggiadzwwvdj`, then run the security advisor and fix anything it reports about the new objects. Confirm with a query that `host_hire_fees` exists and every host's `venue_hire_fee_cents` is 0.
- [ ] **Step 3: Refresh the schema snapshot, `access.json` and types** (see `docs/rules/build-and-ship.md` for the commands) and commit.
- [ ] **Step 4: Run the CI mirror** from `CLAUDE.md` once, with `nohup`, then `npm run build` on its own afterwards. Expected: all green. Fix and re-run only the failing check.
- [ ] **Step 5: Push and open the PR** (`git push -u origin host-hire-fee:host-hire-fee`, `gh pr create --base main`). The body states: nothing changes until staff set a fee on a host; the heartbeat row is re-applied after deploy; no live charge has been made; what was not tried in a browser. Add the changelog entry named for the PR number and push it. Do not merge and do not enable auto-merge.
