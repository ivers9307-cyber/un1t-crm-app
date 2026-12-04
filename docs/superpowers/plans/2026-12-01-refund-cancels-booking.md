# Refund Cancels the Booking (REFUNDCANCEL.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A refund issued in the CRM or the host portal cancels the upcoming event entry it paid for (always on a full refund, by choice on a partial), and hosts can refund their own events.

**Architecture:** The cancel choice is saved on the `order_refunds` row when the refund is claimed. The one cascade (`applyRefundToSource`) reads it after the money is recorded and cancels the entry through `cancelRaceRegistration`. The staff route's body moves into a shared core that the staff route, the new host route, the Revolut reconcile cron and the Stripe `charge.refunded` webhook all reach, so no path can forget the choice.

**Tech Stack:** Next.js 16 App Router, Supabase (Postgres functions, service-role client), Zod, Vitest, React client components.

**Spec:** `docs/superpowers/specs/2026-12-01-refund-cancels-booking-design.md`. Read it first. This plan covers its phases 1 and 2 only. Phase 3 (paid class bookings) is not planned.

## Global Constraints

- Money first: a refund never fails, waits or is reversed because a cancel failed. Every cancel failure is `logError`'d and returned as an outcome, never thrown.
- The link runs one way: no cancel or move path may import the refund core.
- A `move_gap` payment's refund never cancels and never offers the choice.
- A refund from the Stripe dashboard (no held `order_refunds` row) cancels nothing.
- Staff refund permission is unchanged: owners and masters (`REFUND_ROLES`).
- Host routes use `withHostAuth`; another host's order, a non-entry order and a non-`stripe_connect` order all answer 404.
- Every `/api` query is scoped in code; destructure `error` from every write; name columns in every `.select()` (`check:select-columns`); `uuidLike`, never `z.string().uuid()`.
- "Upcoming" = the event's day has not passed in the event's zone: `eventToday(event)` from `src/lib/event-day.js` compared with the event's date. The event's own day counts as upcoming. No `'Europe/Dublin'` literal.
- Migration number 884 (re-check after `git fetch origin main`; renumber if taken). Forward-only, `service_role`-only functions, applied through Supabase MCP to project `iyvtbjjxdggiadzwwvdj` BEFORE the code deploys, then run the security advisor and refresh the schema snapshot (`npm run check:schema-snapshot` says how).
- Every non-submit `<button>` has `type="button"`. Host UI uses the `host-*` tokens only (guard: `tests/host-theme-raw-colours-guard.test.js`).
- Commits are `REFUNDCANCEL.1 — summary` (PR 1) and `REFUNDCANCEL.2 — summary` (PR 2), ending with the `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` line. No customer names in commits or PR bodies.
- PR 1 and PR 2 are separate branches, each off a fresh `origin/main`; PR 2 starts after PR 1 merges. Each adds `docs/changelog/entries/<PR>.md`.

Shared vocabulary, used by every task:

- **Booking state** of an order: `'upcoming' | 'past' | 'team_blocked' | 'gap' | null`. `null` = the order is not for an event entry.
- **Booking outcome** of a refund: `'cancelled' | 'already_cancelled' | 'kept' | 'not_upcoming' | 'team_blocked' | 'not_applicable' | 'failed'`.

## Review Focus

1. The Stripe webhook and the refund route both finish the same refund within seconds of each other. Expected: the entry is cancelled once and the saved outcome is the first one written, never overwritten by `already_cancelled`. (Task 2 test.)
2. A held refund is retried with the opposite choice. Expected: the first saved choice applies and the answer says which. (Task 1 SQL test, Task 3 test.)
3. The entry was already cancelled by hand before the refund. Expected: refund succeeds, outcome `already_cancelled`, no error shown. (Task 2 test.)
4. The booking read fails (database error) after the money went back. Expected: 200 with outcome `failed` and "cancel it by hand", and a `logError`. (Task 2 test.)
5. A host under admin view-as refunds. Expected: allowed, recorded as `host` with the "admin as host" label. (Task 7 test.)

---

# PR 1 — REFUNDCANCEL.1: events, staff side

## Task 1: Migration 884

**Files:**
- Create: `supabase/migrations/884_refund_cancels_booking.sql`
- Test: `tests/migration-884-refund-cancels-booking.test.js` (model it on `tests/migration-853-order-refunds.test.js`)

**Interfaces:**
- Produces: `order_refunds.cancel_booking boolean NULL`, `booking_outcome text NULL` (CHECK in the seven outcomes), `booking_error text NULL`, `actor_type text NOT NULL DEFAULT 'staff'` (CHECK `staff|host`), `actor_label text NULL`.
- Produces: `claim_order_refund(p_order_id uuid, p_amount_cents integer, p_reason text, p_actor_id uuid, p_cancel_booking boolean DEFAULT NULL, p_actor_type text DEFAULT 'staff', p_actor_label text DEFAULT NULL) RETURNS jsonb`. Every `ok: true` answer also carries `cancel_booking` (the SAVED value; on `resumed: true` it is the open row's value, never the argument).

- [ ] **Step 1: Write the failing test.** Assert on the migration's text: it `DROP FUNCTION public.claim_order_refund(uuid, integer, text, uuid)` before creating the seven-argument one (two overloads would make the old four-argument call ambiguous); it revokes EXECUTE from `PUBLIC, anon, authenticated` and grants `service_role` on the new signature; the resumed branch returns `open_row.cancel_booking`; the INSERT writes `p_cancel_booking, p_actor_type, p_actor_label`; the outcome CHECK lists exactly the seven outcomes.
- [ ] **Step 2: Run** `npx vitest run tests/migration-884-refund-cancels-booking.test.js`. Expected: FAIL, file not found.
- [ ] **Step 3: Write the migration.** `BEGIN; SET LOCAL lock_timeout = '5s';` … `COMMIT;`. Copy `claim_order_refund`'s body from mig 853 unchanged apart from the three new parameters, the INSERT columns and `cancel_booking` in the two `ok: true` answers. `finish_order_refund` is not touched. Update the table COMMENT to say `booking_outcome`/`booking_error` are written by `src/lib/order-refund-cascade.js`.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Apply** with Supabase MCP `apply_migration`, then `get_advisors` (security). Verify with `execute_sql`: `SELECT pg_get_function_identity_arguments(oid) FROM pg_proc WHERE proname = 'claim_order_refund'` returns exactly one row, seven arguments. The live four-argument call from production keeps working through the defaults.
- [ ] **Step 6: Refresh the schema snapshot and `supabase/schema/access.json`**, run `npm run check:schema-snapshot && npm run check:rpc-names`. Expected: both pass.
- [ ] **Step 7: Commit.**

## Task 2: Booking state and the cascade

**Files:**
- Create: `src/lib/refund-booking.js`, `src/lib/refund-booking.test.js`
- Modify: `src/lib/order-refund-cascade.js`, `src/lib/order-refund-cascade.test.js`

**Interfaces:**
- Consumes: `cancelRaceRegistration(db, registrationId)`, `countPlacedInto` (`src/lib/race-cancel.js`); `eventToday(event, nowMs)` (`src/lib/event-day.js`); `GAP_PAYMENT_KIND` (`src/lib/registration-entry.js`).
- Produces, in `refund-booking.js`:
  - `judgeBookingState({ sourceType, paymentKind, registrationStatus, placedIntoCount, eventDate, today }) → booking state` (pure). Order of rules: not `race_registration` → `null`; kind `move_gap` → `'gap'`; status `placed` or `placedIntoCount > 0` → `'team_blocked'`; `eventDate < today` → `'past'`; else `'upcoming'`. A `cancelled` registration on an upcoming event is still `'upcoming'` (the cancel is idempotent).
  - `readBookingStates(db, orders, nowMs?) → Promise<Map<orderId, bookingState>>`. Grouped reads only (payments by id, registrations with their event, one placed-into read), chunked under the 1,000-row cap. Throws on a failed read.
  - `bookingOutcomeFor({ cancelBooking, state }) → outcome | 'cancel'` (pure): state `null`/`'gap'` → `not_applicable`; `cancelBooking !== true` → `kept`; `'past'` → `not_upcoming`; `'team_blocked'` → `team_blocked`; `'upcoming'` → `'cancel'`.
- Produces, in `order-refund-cascade.js`: `applyRefundToSource(db, order, { isFull, refundedTotal, actorId, nowIso, refund })` where `refund = { id, cancel_booking } | undefined`. Returns `{ sourceKind, bookingOutcome, bookingError }`. With no `refund` it behaves exactly as today and returns `bookingOutcome: null`.

- [ ] **Step 1: Write failing tests** in `refund-booking.test.js`: one case per rule of `judgeBookingState` (including the event's own day → `'upcoming'`, the day after → `'past'`) and per row of `bookingOutcomeFor`.
- [ ] **Step 2: Write failing tests** in `order-refund-cascade.test.js`:
  - full refund, upcoming entry → `cancelRaceRegistration` called with the payment's `race_registration_id`; outcome `cancelled`; `order_refunds` updated with `{ booking_outcome: 'cancelled' }` filtered by `id` AND `booking_outcome IS NULL` (first write wins: Review Focus 1).
  - `cancelRaceRegistration` answers `alreadyCancelled` → `already_cancelled` (Review Focus 3).
  - `cancel_booking: false` → `kept`, no cancel call.
  - `move_gap` → `not_applicable`, no cancel call.
  - past event → `not_upcoming`; team → `team_blocked`; neither calls cancel.
  - the state read throws, or cancel answers `{ ok: false, error }` → `failed` with `bookingError`, `logError` called, nothing thrown (Review Focus 4).
  - a second run when `booking_outcome` is already set returns the SAVED outcome (read it back when the guarded update matches no row).
  - every existing test still passes untouched.
- [ ] **Step 3: Run** `npx vitest run src/lib/refund-booking.test.js src/lib/order-refund-cascade.test.js`. Expected: new tests FAIL.
- [ ] **Step 4: Implement both files.** In the cascade the booking step runs after the `race_payments` update and only when `refund` is given.
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit.**

## Task 3: The shared refund core and the staff route

**Files:**
- Create: `src/lib/order-refund.js`, `src/lib/order-refund.test.js`
- Modify: `src/app/api/orders/[id]/refund/route.js` and its four test files (they keep passing; mocks of `claim_order_refund` gain the new arguments)

**Interfaces:**
- Consumes: Task 1's RPC, Task 2's `readBookingStates` and `applyRefundToSource`.
- Produces: `runOrderRefund(db, order, { amountCents, reason, cancelBooking, actor }) → Promise<{ status: number, body: object }>` where `actor = { type: 'staff'|'host', id, label? }`. It holds everything the staff route does today from `resolveRefund` to the response body (claim, provider call, finish, cascade, `ORDER_REFUNDED` event, tag rules), moved verbatim. `resolveRefund`, `refundOutcomeUnknown` and `CLAIM_REFUSALS` move with it and are re-exported from the route file so existing imports hold.
- New behaviour inside it:
  - Before the claim, read the order's booking state. If it is `'upcoming'` and the refund is partial (`amountCents` given and less than what is left) and `cancelBooking` is not a boolean → `{ status: 400, body: { success: false, code: 'booking_choice_required', error: 'Choose whether to cancel the booking or keep it.' } }`. Nothing is claimed.
  - The value sent as `p_cancel_booking`: `null` when the state is `null` or `'gap'`; `true` on a full refund; the body's choice on a partial. The client's value is ignored on a full refund.
  - The cascade gets `refund: { id: claim.refund_id, cancel_booking: claim.cancel_booking }` (the SAVED value).
  - Success `data` gains `booking_outcome`, `booking_error`, and `choice_from_earlier: true` when the refund was resumed with a different choice than the one sent (Review Focus 2).
  - The event metadata gains `actor_type`.
- The route keeps auth, the role and permission checks, the un1t.online card branch and body validation. `Body` gains `cancel_booking: z.boolean().optional()`.

- [ ] **Step 1: Write failing tests** in `order-refund.test.js`: the 400 (and that `rpc` was never called); full refund sends `p_cancel_booking: true` even when the caller passed `false`; partial sends the choice; a non-booking order sends `null`; `data.booking_outcome` is the cascade's; the resumed-with-other-choice case sets `choice_from_earlier`; a cascade outcome of `failed` still answers `success: true`.
- [ ] **Step 2: Run** `npx vitest run src/lib/order-refund.test.js "src/app/api/orders/[id]/refund"`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.** Move, do not rewrite.
- [ ] **Step 4: Run the same command.** Expected: all PASS, including the four existing route test files.
- [ ] **Step 5: Commit.**

## Task 4: The two late paths honour the saved choice

**Files:**
- Modify: `src/lib/revolut-refund-confirm.js`, `src/lib/revolut-refund-confirm.test.js`
- Create: `src/lib/stripe-held-refund.js`, `src/lib/stripe-held-refund.test.js`
- Modify: `src/app/api/webhooks/stripe/route.js` (the `charge.refunded` branch)

**Interfaces:**
- Consumes: `judgeHeldRefund` (already exported from `revolut-refund-confirm.js`), `applyRefundToSource`.
- Produces: `finishHeldStripeRefund(db, { order, stripeRefundedCents }) → Promise<{ finished: boolean, bookingOutcome?: string }>`. It finds the order's one held row (`status IN ('requested','unknown')`, `provider = 'stripe_connect'`), judges it with `judgeHeldRefund({ revolutRefundedCents: stripeRefundedCents, completedCents, heldCents })` where `completedCents = max(ledger completed sum, order.refunded_amount_cents)`, and on `'confirmed'` calls `finish_order_refund` then the cascade with the row's `cancel_booking`. No held row, or not confirmed → `{ finished: false }` and nothing else happens.

- [ ] **Step 1: Failing test, cron:** `confirmHeld`'s select includes `cancel_booking`, and `applyRefundToSource` receives `refund: { id, cancel_booking }`.
- [ ] **Step 2: Failing tests, Stripe:** held row confirmed → finished + cascade with the saved choice; no held row → `finished: false`, no RPC (the dashboard-refund rule); amount not covered → `finished: false`; `finish_order_refund` errors → logged, `finished: false`, nothing thrown.
- [ ] **Step 3: Run** both test files. Expected: FAIL.
- [ ] **Step 4: Implement.** In the webhook, read the order (`orders` by `source_type = 'race_registration'`, `source_id = payment.id`) and call `finishHeldStripeRefund` BEFORE `syncOrderFromRacePayment` writes the new total, inside the existing try/catch, for every payment kind (a `move_gap` held refund is finished too; its cascade outcome is `not_applicable`). `stripeRefundedCents` is `charge.amount_refunded`.
- [ ] **Step 5: Run the tests** plus the existing Stripe webhook tests. Expected: PASS.
- [ ] **Step 6: Commit.**

## Task 5: Orders page

**Files:**
- Modify: `src/app/api/orders/route.js` (+ its test), `src/app/api/orders/[id]/route.js` (+ its test)
- Modify: `src/components/OrdersTable.jsx`, `src/components/OrderDetail.jsx` (+ their tests)

**Interfaces:**
- Consumes: `readBookingStates`.
- Produces: each row of `GET /api/orders` gains `booking_state`. `GET /api/orders/[id]` gains `booking_state` and `refunds: [{ amount_cents, status, created_at, booking_outcome, booking_error }]` (latest first, at most 20) for a `race_registration` order. A failed state read sets `booking_state: null` for the page and logs; the list never fails over it.

Copy (exact):

| Where | Text |
|---|---|
| Full amount, state `upcoming` | `This also cancels the booking.` |
| Partial, state `upcoming` | radios `Cancel the booking` / `Keep the booking`, neither selected; Confirm without one → `Choose whether to cancel the booking or keep it.` |
| Any amount, state `team_blocked` | `The booking will not be cancelled: this entry is part of a team. Sort the team by hand.` |
| Outcome `cancelled` / `already_cancelled` | `Refunded and booking cancelled.` |
| Outcome `kept` | `Refunded. Booking kept.` |
| Outcome `failed` | `Refunded, but the booking could not be cancelled: cancel it by hand.` |
| `choice_from_earlier` | append ` This refund was started earlier; its first choice was used.` |

States `past`, `gap`, `null` show nothing extra.

- [ ] **Step 1: Failing route tests:** list rows carry `booking_state`; a thrown state read still answers 200.
- [ ] **Step 2: Failing component tests** (`OrdersTable`): each row of the copy table; the partial request body carries `cancel_booking`; the full request body does not; the choice disappears when the amount is raised back to the full balance. `OrderDetail`: the race source card lists refunds with their outcome text.
- [ ] **Step 3: Run** the four test files. Expected: FAIL.
- [ ] **Step 4: Implement.** The outcome notice stays on the row after `onChanged` refetches (same pattern as `refundNotice`).
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit.**

## Task 6: Guards, rules, ship PR 1

**Files:**
- Create: `tests/refund-one-way-guard.test.js`
- Modify: `CLAUDE.md`, `docs/rules/conventions.md`; create `docs/changelog/entries/<PR>.md`

- [ ] **Step 1: Write the guard test.** Read the source of `src/lib/race-cancel.js`, `src/lib/registration-move.js`, `src/lib/registration-move-public.js`, `src/app/api/public/entry/[token]/move/route.js`, `src/app/api/public/entry/[token]/route.js`, `src/app/api/registrations/[id]/cancel/route.js`, `src/lib/agent/event-tools.js` and `src/lib/agent/event-move-tools.js`; assert none contains `order-refund`, `claim_order_refund`, `refundPayment` or `runOrderRefund`. Run it. Expected: PASS at once (it pins today's behaviour).
- [ ] **Step 2: Rules.** One line in `CLAUDE.md` under "Conventions that bite": a refund reaches its booking only through `applyRefundToSource` with the choice saved on `order_refunds`; a cancel or move never refunds. Full rule, reason and guard in `docs/rules/conventions.md`.
- [ ] **Step 3: Run** `npm run build`, then the CI mirror from `CLAUDE.md` once (never beside the build). Expected: all pass.
- [ ] **Step 4: Check the PR is not already merged, push, open the PR, add the changelog entry under its number, push again.** Bind it with the `ccd_pr` tools.
- [ ] **Step 5: After deploy,** check `error_events` for the Orders page and refund route, and try a partial refund with "Keep" and a full refund on Test Studio entries only if Richard says to.

---

# PR 2 — REFUNDCANCEL.2: hosts refund their own events

Branch off a fresh `origin/main` after PR 1 has merged.

## Task 7: Host refund route

**Files:**
- Create: `src/app/api/host/orders/[id]/refund/route.js`, `route.test.js` beside it
- Create: `src/lib/host-refund.js`, `src/lib/host-refund.test.js`

**Interfaces:**
- Consumes: `withHostAuth`, `hostMoveActor(session)` (`src/lib/host-move-session.js`), `runOrderRefund`.
- Produces: `resolveHostOrder(db, hostId, orderId) → Promise<order | null>`: the order only when `source_type = 'race_registration'`, `payment_provider = 'stripe_connect'`, and its payment's registration's event has `host_id = hostId`; a malformed id is `null`.
- Produces: `POST /api/host/orders/[id]/refund`, body `{ amount_cents?: int > 0, reason: string 1..500, cancel_booking?: boolean }`. 401 without a host session; 404 when `resolveHostOrder` is null; otherwise `runOrderRefund`'s answer with `actor = { type: 'host', id: host.id, label: hostMoveActor(session).name }`.

- [ ] **Step 1: Failing tests:** another host's order → 404; a Revolut order → 404; a donation order → 404; a `move_gap` order on the host's own event → allowed; malformed id → 404; view-as session → `runOrderRefund` called with the "admin as host" label (Review Focus 5); a happy path passes the body's choice through.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests** plus `npm run check:route-guards`. Expected: PASS.
- [ ] **Step 5: Commit.**

## Task 8: Host attendee list

**Files:**
- Modify: `src/lib/host-refund.js` (+ test), `src/app/host/(portal)/events/[id]/attendees/page.js` (+ test)
- Create: `src/components/host/HostRefundDialog.jsx`, `HostRefundDialog.test.jsx`
- Modify: `src/components/host/HostAttendeeTable.jsx` (+ test)

**Interfaces:**
- Produces: `readHostRefundables(db, registrationIds) → Promise<Map<registrationId, Array<{ order_id, label: 'Entry' | 'Date change', remaining_cents, currency, booking_state }>>>`. Only completed `stripe_connect` orders with something left to refund; grouped reads. A placed solo's payment is listed under the solo's own registration.
- The page passes each entry's array to the table as plain data (`refundables`). No function props cross from the server page to the client component.
- `HostRefundDialog` props: `{ entry, refundables, onClose, onRefunded }`. One payment at a time: a payment picker when there is more than one, amount (default: what is left), reason, and the same choice, lines and outcome copy as Task 5's table, with one change for hosts: the team line ends `Ask the studio to sort the team.` It posts to Task 7's route. On success it shows the outcome, then `onRefunded()` calls `router.refresh()`.
- `HostAttendeeTable`: a `Refund` button beside `Move` on an entry whose `refundables` is non-empty.

- [ ] **Step 1: Failing tests:** `readHostRefundables` (entry + date change both listed; a fully refunded order omitted; a free entry → no array). Dialog: copy per state, the body sent, the two-payment picker, `type="button"` on every non-submit button. Table: Refund shown only with refundables.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with `host-*` tokens; check it in both host themes.
- [ ] **Step 4: Run the tests** plus `npx vitest run tests/host-theme-raw-colours-guard.test.js tests/host-theme-contrast.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.**

## Task 9: Ship PR 2

- [ ] **Step 1:** Update `src/app/api/host/events/[id]/route.js`'s "refunds are staff-only" comment and the host rule in `docs/rules/conventions.md`; changelog entry.
- [ ] **Step 2:** `npm run build`, then the CI mirror once. Expected: all pass.
- [ ] **Step 3:** Check the PR is not already merged, push, open the PR, bind it.
- [ ] **Step 4:** After deploy, check `error_events` by digest for the host attendees page (a server-to-client prop mistake only shows in production).
