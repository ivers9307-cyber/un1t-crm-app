# Incentive plans dashboard, stage 2 (INCPLAN.2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organisation admin enters the figures and sign-offs the CRM cannot know, sees what is still owed in a "Needs you" list, and every plan page scores each quarter and shows the KPI bonus so far.

**Architecture:** Hand-entered figures go into the existing append-only `incentive_inputs` table (mig 917) through one admin route; the latest row per (plan, kind, studio, period) wins and a correction is a new row with a reason. A new loader turns a plan's quarter into the values `quarterScore` takes (measured figures from stage 1, entered figures from this stage, event margins from event sales), and the pure scoring module in `shared/` grows the few rules this needs. No new table and no migration.

**Tech Stack:** Next.js 16 App Router, Supabase (supabase-js, service role), Zod (`src/lib/schemas.js`), Vitest with `createFakeDb`, Tailwind `un1t-*` tokens, `@/components/ui`.

**Spec:** `docs/superpowers/specs/2026-12-15-incentive-plans-dashboard-design.md` (approved 15 Dec 2026). Stage 1 plan: `docs/superpowers/plans/2026-12-15-incentive-plans-dashboard.md` (merged as PR #57). Rule INCPLAN.1 in `docs/rules/conventions.md`. Read all three before any task.

## Open questions for the owner (do not guess; build as stated until answered)

1. **Do regular class-pack users count as members?** Built as **no** (stage 1). A yes adds a list of people an admin approves, and is not in this plan.
2. **The profit minimum.** Entered per quarter on the profit gate form; nothing in code holds it. Until it is entered, every quarter total says "Awaiting sign-off".
3. **The opening debt figure.** Entered once on the GM plan's debt form; until then no milestone can be confirmed.

**Owner's answers (2026-12-16):** (1) No: class-pack users do not count as members; stage 1's count stands. (2) The profit minimum is not decided yet; build as planned, and it is entered on the profit gate form when decided. (3) The opening debt figure is entered on the debt form once the accountant confirms the 31 December 2026 figure. No answer changes what this plan builds.

## Calls this plan makes, for the owner to confirm

These are not in the spec. Each is built as written and is easy to change. **The owner confirmed all six on 2026-12-16.**

- **Communication is signed off monthly**, with that month's churn beside the tick; the quarter passes only when all three months pass, fails when any month fails, and waits while any month is unsigned.
- **Cost control:** the admin enters bills paid on time (%) and ticks "late bills flagged" and "staff costs within plan". The percentage is scored against the KPI's levels only when both ticks are yes; a "no" on either scores none.
- **Studio facts are entered once.** Cleanliness, event costs and the profit gate describe a studio or the business, not a person: one entry is saved to every active plan in the organisation that scores that KPI (and covers that studio). Coaching, communication, cost control, debt and the base-rise condition belong to one plan.
- **A quarter is scored on the terms in force on its first day.** A change of terms part-way through a quarter applies from the next quarter.
- **A plan that does not cover four quarters of a year has no year's bonus** (`yearBonus` needs exactly four). Both current plans start on 1 January, so this only matters if one ends early.
- **Event margin:** an event's sales are its settled entry payments less refunds and lost disputes; its margin is (sales − costs) ÷ sales. Threshold is every event breaking even (sales ≥ costs); target and stretch compare the mean margin of the events that had sales.

## Global Constraints

- The repository is public: no person's name, no pay figure, threshold, target, profit minimum, debt figure or member count in code, tests, fixtures, docs, commits or PR text. Tests use made-up round numbers and `example.test` stand-ins (`tests/fixture-pii.test.js`).
- Every route uses `withAuth`; a plan the caller may not see, or may not manage, answers **404**, never 403. Only `canManagePlans` (organisation admin or master) writes inputs; owners read.
- Unknown is never zero. A figure not yet entered is `null` and shows "Awaiting sign-off"; a figure that could not be read is `null` and shows "Not tracked yet". A missed profit gate is a known 0.
- `incentive_inputs` is append-only: no update or delete path in code, and it is never audited (its studio column would show a plan's figures to a one-studio owner through the audit log; see mig 917's header).
- Studio days and months come from `locations.timezone` through `@/lib/location-time` / `shared/zoned-time`; never a `'Europe/Dublin'` literal.
- Ids validated with `uuidLike`; every list read paginates (`.range()` + `.order()`, or `selectAll`); destructure `error` from every read and write, or use `checkedWrite`.
- `shared/incentive-scoring.js` stays pure with no imports, so the phone screen (stage 3) gives the same answer.
- Must be live during **January 2027**: the first quarter's sign-offs and the first profit gate are entered after 31 March, and January's cleanliness after 31 January.
- Branch `incentive-plans-stage2` from a fresh `origin/main`. One changelog file per PR: `docs/changelog/entries/<PR>.md`.

## Review Focus

1. **A figure is corrected.** The newest row wins, the older row stays, and a correction without a reason is refused. Test in Task 5.
2. **A studio held no UN1T event in a quarter, while the other's event costs are not entered yet.** The first passes its half to the other studio; the second shows "Awaiting sign-off", never a zero margin. Tests in Tasks 1 and 4.
3. **The profit gate is not entered.** The quarter total and the bonus so far are null ("Awaiting sign-off"), never 0; entered and missed, the quarter is a known 0. Test in Task 6.
4. **Terms changed part-way through the year.** Each month's pay and any lock use that month's own supplements; a quarter uses the terms in force on its first day. Tests in Tasks 2 and 6.
5. **A plan given a future end date.** The holder keeps seeing it until that day and not after; admins see "Ends on …" before it and "Ended" after. Test in Task 3.

---

### Task 1: Scoring rules for entered KPIs, quarters and the bonus

**Files:**
- Modify: `shared/incentive-scoring.js`, `shared/incentive-scoring.test.js`

**Interfaces:**
- Consumes: the stage 1 functions in the same file.
- Produces (all pure):
  - `kpiLevel(kpi, value)` additionally accepts a **precomputed level** `{ level: 'none'|'threshold'|'target'|'stretch'|null, figure?: number|null }` and returns `value.level`. Numbers, booleans and null behave as before.
  - `eventsLevel(kpi, events: Array<{ sales: number, cost: number|null }>) -> { level, figure: number|null }` — `level: null` when any `cost` is null; `'none'` when any event has `sales < cost`; else the mean margin `figure` (mean of `(sales − cost) ÷ sales × 100` over events with `sales > 0`, null when none had sales) scored higher-better against `kpi.target` / `kpi.stretch`, and `'threshold'` when it meets neither (or the figure is null). Called only with a non-empty list.
  - `costControlLevel(kpi, input: { on_time_pct, late_flagged, staff_costs_within_plan }|null) -> { level, figure }` — null input → `{ level: null, figure: null }`; either tick `false` → `'none'`; else `kpiLevel(kpi, on_time_pct)`.
  - `communicationQuarter(months: Array<boolean|null>) -> boolean|null` — `false` if any `false`; `null` if fewer than three or any `null`; else `true`.
  - `meanOrNull(values: Array<number|null>) -> number|null` — null when the list is empty or holds a null.
  - `quarterScore(terms, valuesByKpi, { profitGatePassed, leftOut = [] })` — keys in `leftOut` are dropped and the remaining weights are scaled up by `1 ÷ (1 − sum of dropped weights)`; everything else unchanged. A per-studio-half value with a studio key **omitted** (no events there) already gives that share to the other studio; `null` for a studio stays "unknown".
  - `bonusSoFar(terms, quarterTotals: Array<number|null>) -> { amount: number|null, quarters: int }` — `quarters` is the number of totals given (closed quarters); `amount` is their sum ÷ 4 capped at `terms.kpi_max`, null when none are given or any is null.
  - `DEBT_STEP = 0.1` and `debtMilestones(terms, { opening: number|null, balances: number[], confirmed: int[] }) -> { reached: int[], confirmed: int[], earned: number|null }` — milestone `n` (1…`terms.debt.milestones`) is reached when any balance ≤ `opening × (1 − n × DEBT_STEP)`; `confirmed` keeps only numbers in range (a confirmed milestone stays even if a later balance is higher); `earned = confirmed.length × terms.debt.per_milestone`; everything null/empty when `opening` is null or the terms have no `debt`.

- [ ] **Step 1: Write failing tests** with made-up figures (weights 0.2/0.8, max 1000):
  - `kpiLevel(k, { level: 'target' }) === 'target'`; `kpiLevel(k, { level: null }) === null`.
  - `eventsLevel`: one cost null → `level: null`; sales 100 cost 120 → `'none'`; two events at 20% and 40% margin with target 25, stretch 50 → `{ level: 'target', figure: 30 }`; one event with sales 0 and cost 0 → `'threshold'`, `figure: null`.
  - `costControlLevel` with `late_flagged: false` and 100% → `'none'`; both ticks true and the value at target → `'target'`.
  - `communicationQuarter([true, null, false]) === false`; `([true, true]) === null`; `([true, true, true]) === true`.
  - `quarterScore` with `leftOut: ['events']` where events weighs 0.2: a KPI of weight 0.8 at target earns 1000 (scaled), total 1000 with the gate passed.
  - `quarterScore` per-studio-half events with studio B omitted and A at target → events earns its whole share; with B `null` → events `earned: null`, total null.
  - `bonusSoFar(terms, [800])` → `{ amount: 200, quarters: 1 }`; `([800, null])` → amount null; `([])` → `{ amount: null, quarters: 0 }`; four totals of 2000 with max 1200 → 1200.
  - `debtMilestones` opening 1000, balances [850], 3 milestones, per 100, confirmed [1] → `reached: [1]`, `earned: 100`; a later balance of 990 does not remove the confirmed one; opening null → `earned: null`.
- [ ] **Step 2:** `npx vitest run shared/incentive-scoring.test.js` — the new cases FAIL.
- [ ] **Step 3:** Implement the functions above in `shared/incentive-scoring.js`.
- [ ] **Step 4:** Re-run — PASS. `npm run check:mobile-imports`.
- [ ] **Step 5:** Commit `INCPLAN.2 — scoring for entered KPIs, quarters and bonus so far`.

### Task 2: Tiers and pay by the terms of each month (stage 1 deferrals)

**Files:**
- Modify: `shared/incentive-scoring.js` (`tierHistory`), `src/lib/incentive-plan-view.js` (`buildHistory`, `provisionalPay`), `src/lib/incentive-plan-detail.js`, `src/components/incentives/PlanSummary.jsx`
- Test: `shared/incentive-scoring.test.js`, `src/lib/incentive-plan-view.test.js`, `src/components/incentives/PlanSummary.test.jsx`

**Interfaces:**
- Consumes: `currentVersion(versions, day)` (stage 1).
- Produces:
  - `tierHistory(terms, months)` where each month may carry `supplements: { [tier]: number }` (the terms in force that month). A lock earned at the end of two quarters is half the tier's supplement **in force in the last month of the second quarter**; a month without `supplements` falls back to `terms`. Rows gain nothing else.
  - `buildHistory(termsAt: (day) => terms, plan, results, currentMonth, liveReached, pastReached)` — first argument is now a function; each month passes `supplements` from `termsAt(monthEndDay(month))`.
  - `baseFor(terms, month: 'YYYY-MM-01', baseRise: { delivered_on: string }|null) -> number` (in `incentive-plan-view.js`) — `terms.base + terms.base_rise.amount` from the month **after** `delivered_on`, else `terms.base`.
  - `provisionalPay(terms, paidTier, lockedSupplement, { base })` — `base` from `baseFor`; total = base + max(tier supplement, locked).
  - `nextTierRise(terms, paidTier, lockedSupplement) -> { tier: int, rise: number }|null` (in `incentive-plan-view.js`) — the next tier above `paidTier` and `next.supplement − max(current supplement, locked)`; null at the top tier or when `paidTier` is null. A rise ≤ 0 is returned as is.
  - The detail adds `next_tier: nextTierRise(...)` and `base_rise: { delivered_on }|null` (read in Task 6; until then null). `PlanSummary` takes `nextTier` instead of working it out: `rise > 0` → "+€x a month at Tier n"; `rise ≤ 0` → "Tier n adds nothing: the locked part already covers it"; null with a known tier → "Top tier".

- [ ] **Step 1: Write failing tests:**
  - `tierHistory`: tier 1 held two quarters, its supplement raised by a new version in the second quarter's last month → the lock is half the raised figure; a version change after the lock leaves the lock unchanged.
  - `buildHistory` with a version effective from month 3 → months 1–2 carry the old supplements, month 3 the new.
  - `baseFor` with `delivered_on` on the 15th of a month → old base that month, raised base from the next month; null input → `terms.base`.
  - `nextTierRise` with paid tier 1 and a locked part equal to tier 2's supplement → `rise: 0`; `PlanSummary` renders "adds nothing" and no "+€".
- [ ] **Step 2:** Run the three test files — FAIL.
- [ ] **Step 3:** Implement; update the two `buildHistory` callers in `incentive-plan-detail.js` to pass `termsAt`.
- [ ] **Step 4:** Run them plus `src/app/api/incentive-plans` route tests — PASS.
- [ ] **Step 5:** Commit `INCPLAN.2 — tiers and pay by each month's own terms`.

### Task 3: End dates in the future, and a terms-only read (stage 1 deferrals)

**Files:**
- Modify: `src/lib/incentive-access.js`, `src/lib/incentive-access.test.js`, `src/app/api/incentive-plans/route.js` (create), `src/app/api/incentive-plans/[id]/end/route.js`, `src/app/api/incentive-plans/[id]/route.js`, `src/app/dashboard/plan/[id]/page.js`, `src/components/incentives/IncentivePlansAdmin.jsx`, `src/components/incentives/PlanList.jsx`, and their tests
- Create: `src/app/api/incentive-plans/[id]/terms/route.js`, `src/app/api/incentive-plans/[id]/terms/route.test.js`

**Interfaces:**
- Produces:
  - `planState(plan, today) -> 'active'|'ending'|'ended'` — `ended` when `status === 'ended'` or `ends_on < today`; `ending` when `ends_on ≥ today`; else `active`. `ends_on` is the last day of the plan.
  - `canSeePlan(user, plan, today)` — the own-plan branch now needs `planState(plan, today) !== 'ended'`; the admin and owner branches are unchanged. `visiblePlansQuery` gets each plan's `today` with `planToday`. Every caller passes `today`.
  - End route: an `ends_on` after the studio's today writes `ends_on` only and keeps `status: 'active'` (200, "ending"); today or earlier ends it as now.
  - Create route: before the 409 for a second active plan, a plan whose `planState` is `ended` but whose `status` is still `active` is set to `ended` with a checked write, then the create goes on.
  - `GET /api/incentive-plans/[id]/terms` — `canManagePlans` else 404; `{ version: { id, effective_from, terms } }` for the version in force today. `NewTermsDialog` reads this instead of the full detail.
  - `PlanList` shows "Ends on {date}" for `ending` and "Ended" for `ended`.

- [ ] **Step 1: Write failing tests:** holder with `ends_on` tomorrow sees the plan (`canSeePlan` true) and with `ends_on` yesterday does not; an admin sees both; the end route with a future date leaves `status: 'active'`; creating a plan for a person whose old plan's `ends_on` has passed → 201 and the old plan reads `ended`; the terms route for a non-admin owner → 404 and for an admin returns terms but no measures (assert `loadPlanMeasures` is not called).
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the access, route and admin component tests — PASS. `npm run check:route-guards`.
- [ ] **Step 5:** Commit `INCPLAN.2 — future end dates and a terms-only read`.

### Task 4: Event margins from event sales

**Files:**
- Create: `src/lib/incentive-events.js`, `src/lib/incentive-events.test.js`

**Interfaces:**
- Consumes: `aggregateHostRevenue(payments, events, disputes)` (`src/lib/host-revenue.js`, pure), `DEDUCTING_DISPUTE_STATUSES` (`src/lib/stripe-disputes.js`), `race_events` (`id, location_id, name, race_date, host_id, status`), `race_payments` (`id, race_event_id, amount_cents, application_fee_cents, net_to_host_cents, refunded_amount_cents, status, currency`, status in `completed`/`refunded`), `stripe_disputes` (`source_type = 'race_registration'`). Costs come in as a map, so this task does not need the inputs store (Task 5).
- Produces:
  - `isCountedEvent(event) -> boolean` — `host_id` null and `status === 'published'` (a UN1T event, no outside host).
  - `quarterEvents(db, locationId, { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }) -> Promise<Array<{ id, name, race_date, sales: number }>>` — counted events at the studio whose `race_date` is in the quarter; `sales` in euro = gross collected less refunds and deducting disputes (the `aggregateHostRevenue` per-event figures; cents ÷ 100). Paginated; throws on a failed read.
  - `eventMarginValues(kpi, eventsByLocation: { [loc]: event[] }, costByEvent: Map<id, number>, scope) -> value` — the value `kpiEarned` takes: for `per_studio_half`, an object with a key for each studio that **had** events (`eventsLevel(kpi, …)`), studios without events omitted; for `combined`, one `eventsLevel` over all studios' events, or `undefined` when there were none. The caller puts `events` in `leftOut` when the result has no keys / is `undefined`.

- [ ] **Step 1: Write failing tests:** a host event at the studio is not counted; a draft event is not counted; a refunded part and a lost dispute come off sales; an event with no cost entered gives `level: null` for its studio; a studio with no events is omitted from the per-studio value; neither studio with events → empty object.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS. `npm run check:select-columns`.
- [ ] **Step 5:** Commit `INCPLAN.2 — event margins for the events KPI`.

### Task 5: The inputs store and its route

**Files:**
- Create: `src/lib/incentive-inputs.js`, `src/lib/incentive-inputs.test.js`, `src/app/api/incentive-plans/[id]/inputs/route.js`, `src/app/api/incentive-plans/[id]/inputs/route.test.js`
- Modify: `src/lib/schemas.js` (`incentiveInputSchema`)

**Interfaces:**
- Consumes: `canManagePlans`, `canSeePlan` (`incentive-access.js`), `loadVersions`, `currentVersion`, `loadMonthResults`, `planToday` (`incentive-plan-view.js`), `monthEndDay` (`incentive-members.js`), `checkedWrite`.
- Produces in `incentive-inputs.js`:
  - `INPUT_KINDS` — each kind, its period shape, whether it is per studio, and which KPI (if any) it feeds:

    | kind | period | studio | value | feeds |
    |---|---|---|---|---|
    | `coaching` | `YYYY-Qn` | per KPI scope | `{ passed: boolean }` | `coaching` |
    | `communication` | `YYYY-MM` | per KPI scope | `{ passed: boolean }` | `communication` |
    | `cleanliness` | `YYYY-MM` | per KPI scope | `{ score: number }` | `cleanliness` |
    | `cost_control` | `YYYY-Qn` | per KPI scope | `{ on_time_pct, late_flagged, staff_costs_within_plan }` | `cost_control` |
    | `event_cost` | `event:<race_event_id>` | the event's studio | `{ cost: number }` | `events` |
    | `profit_gate` | `YYYY-Qn` | none | `{ minimum: number, result: number }` | gate |
    | `debt_opening` | `plan` | none | `{ amount: number }` | debt |
    | `debt_balance` | `YYYY-MM-DD` | none | `{ amount: number }` | debt |
    | `debt_milestone` | `m<n>` | none | `{ accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }` | debt |
    | `base_rise` | `plan` | none | `{ delivered_on: 'YYYY-MM-DD' }` | base |

    "Per KPI scope" means `location_id` is required when the plan's KPI is `per_studio_half` and must be null when it is `combined`.
  - `SHARED_KINDS = ['cleanliness', 'event_cost', 'profit_gate']`.
  - `latestInputs(rows) -> Map<string, row>` keyed `kind|location_id|period`, newest `entered_at` wins (ties: larger `id`).
  - `loadInputs(db, planIds) -> Promise<row[]>` — paginated; throws on a failed read.
  - `periodMonths(period) -> string[]` (`'YYYY-MM-01'` keys a period touches; `[]` for `plan`, `m<n>`, `event:…`).
  - `writeInput(db, { user, plan, body, today }) -> Promise<{ status: number, error?: string, data?: row[] }>` — the rules below; inserts every target row in **one** `insert([...])` call.
- `incentiveInputSchema` (Zod): `{ kind, location_id: uuidLike.nullable().optional(), period: string, value, reason: string(1–500).optional() }`, a discriminated union on `kind` so each value shape is exact (strict objects, finite numbers ≥ 0; `on_time_pct` and `score` ≤ 100; the three debt ticks are `z.literal(true)`).
- Route `[id]/inputs`: **POST** — `canManagePlans` else 404; body through `incentiveInputSchema`; `writeInput`. **GET** — `canSeePlan(user, plan, today)` (Task 3's signature) else 404; the latest inputs of that plan.
- `writeInput` rules, in order: `planState` must not be `ended` (409; an ended plan's past periods are corrected in stage 3 by reopening); the plan's terms in force for the period must contain the fed KPI (422 "This plan does not score that"), except `profit_gate` (always) and the debt/base kinds (need `terms.debt` / `terms.base_rise`); the studio rule above (400); `location_id` must be one of the plan's studios (400); the period must lie in the plan's span and must have **ended** for monthly and quarterly kinds (422 "That period has not ended yet"), except `debt_balance` (any day up to today) and `base_rise` (`delivered_on` ≤ today); no month the period touches may be `locked` in `incentive_month_results` (422); when a row for the same key already exists, `reason` is required (422 "Say why the figure changed"); `event_cost` needs a UN1T event (Task 4's `isCountedEvent`) at a studio of the plan (422); `debt_milestone` `m<n>` needs `n` in range and the milestone reached by the entered balances (422). For a `SHARED_KINDS` kind, the targets are every active plan of the same organisation whose terms in force score that KPI (any plan for `profit_gate`) and, when a studio is given, cover it; each target gets the same row with its own `plan_id`. Returns 201 with the rows.

- [ ] **Step 1: Write failing tests** (`createFakeDb`):
  - `latestInputs`: two rows for one key → the newer wins; different studios are different keys.
  - Route: an owner of both studios who is not an admin POSTs → 404; a holder GETs their own → 200; a one-studio owner GETs → 404.
  - A month not yet ended → 422; a locked month → 422; a second entry without `reason` → 422 and nothing inserted; with `reason` → 201, both rows remain.
  - `cleanliness` for one studio with two active plans that both score cleanliness at it → two rows inserted in one call; a plan in another organisation gets none; a plan not covering that studio gets none.
  - `coaching` with `location_id` on a `combined` coaching KPI → 400; missing `location_id` on `per_studio_half` → 400.
  - `debt_milestone` `m2` when only milestone 1 is reached → 422.
  - The insert failing → the route throws (500), never a 201.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS. `npm run check:route-guards && npm run check:location-scoping && npm run check:select-columns`.
- [ ] **Step 5:** Commit `INCPLAN.2 — incentive inputs store and route`.

### Task 6: Quarter scoring and the bonus so far, wired into the plan

**Files:**
- Create: `src/lib/incentive-quarters.js`, `src/lib/incentive-quarters.test.js`
- Modify: `src/lib/incentive-measures.js` (`loadPlanMeasures` takes a pinned quarter), `src/lib/incentive-measures.test.js`, `src/lib/incentive-plan-view.js` (`scoreKpis` takes entered values and the gate), `src/lib/incentive-plan-detail.js`, `src/app/api/incentive-plans/route.test.js`, `src/app/api/incentive-plans/[id]/route.test.js`

**Interfaces:**
- Consumes: Tasks 1–5; `loadPlanMeasures`, `kpiValues`, `scoreKpis`, `currentVersion`, `loadVersions`.
- Produces:
  - `loadPlanMeasures(db, plan, { today, quarter })` — optional `quarter: 'YYYY-Qn'`; when given and already ended, the figures are that quarter's complete three months (not provisional), attendance through the quarter's last day inclusive, trial conversion for that quarter. Without it, unchanged.
  - `quarterKey(day) -> 'YYYY-Qn'`, `quarterBounds('YYYY-Qn') -> { from, to, months }`, `planQuarters(plan, today) -> Array<{ key, closed: boolean }>` — the calendar year's quarters that overlap the plan, up to today's.
  - `enteredValues(terms, inputs: Map, quarterKey, locationIds, eventsData) -> { valuesByKpi, leftOut, profitGatePassed: boolean|null }` — coaching, communication (`communicationQuarter` per studio or combined), cleanliness (`meanOrNull` of the quarter's months; combined = mean over every studio-month), cost control (`costControlLevel`), events (`eventMarginValues`); profit gate `result ≥ minimum`, null when not entered.
  - `scoreQuarter(db, plan, versions, inputs, quarterKey, { today }) -> Promise<{ key, closed, terms_from, kpis, quarter_total, profit_gate: { passed: boolean|null }, unknown: string[] }>` — terms in force on the quarter's **first day**; measured values from `loadPlanMeasures` (pinned when closed), entered values from `enteredValues`; `quarterScore(..., { profitGatePassed, leftOut })`; money in whole cents.
  - `scoreYear(db, plan, { today }) -> Promise<{ quarters: [...], bonus_so_far: { amount, quarters }, year_bonus: number|null }>` — `bonusSoFar` over **closed** quarters; `yearBonus` once all four are closed (terms in force on the year's last day).
  - `loadPlanDetail` returns, in addition: `quarters` (from `scoreYear`, the current one live), `bonus_so_far`, `inputs` (the latest rows, each `{ kind, location_id, period, value, entered_at }`), `debt` (`debtMilestones` with the entered opening, balances and confirmed list, or null when the terms have none), `base_rise` (the latest `base_rise` input or null). `quarter_total` is now the current quarter's. `loadPlanList` rows fill `bonus_so_far` from `scoreYear`.

- [ ] **Step 1: Write failing tests:**
  - A quarter with every KPI entered and the gate passed → a number; gate not entered → `quarter_total: null`; gate missed → `0`.
  - Coaching signed off for one studio only (per studio) → that KPI `earned: null`, total null.
  - Communication: three monthly passes → `true`; one month missing → `null`.
  - A version effective part-way through Q2 → Q2 is scored on the earlier terms; Q3 on the new.
  - `bonus_so_far` after one closed quarter scored 800 → 200, `quarters: 1`; with the closed quarter null → amount null.
  - A failed measures read for a closed quarter → that quarter's measured KPIs null and its name in `unknown`; the route still answers 200.
  - `loadPlanMeasures` with a pinned past quarter includes the quarter's last day in attendance.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and every `incentive` test — PASS.
- [ ] **Step 5:** Commit `INCPLAN.2 — quarter scoring and bonus so far`.

### Task 7: "Needs you"

**Files:**
- Create: `src/lib/incentive-needs-you.js`, `src/lib/incentive-needs-you.test.js`, `src/components/incentives/NeedsYou.jsx`, `src/components/incentives/NeedsYou.test.jsx`
- Modify: `src/app/dashboard/plan/page.js`, `src/app/settings/incentive-plans/page.js`

**Interfaces:**
- Consumes: `loadInputs`, `latestInputs`, `INPUT_KINDS` (Task 5), `quarterEvents`, `isCountedEvent` (Task 4), `planQuarters`, `quarterBounds` (Task 6), `currentVersion`, `planToday`, `planState`.
- Produces:
  - `needsYouItems({ plan, versions, inputs: Map, today, eventsByLocation }) -> Array<{ plan_id, kind, location_id: string|null, period, label, due_since: 'YYYY-MM-DD' }>` (pure) — one item per input that is **due and missing** for an `active` or `ending` plan: a monthly kind once its month has ended, a quarterly kind and the profit gate once the quarter has ended, `event_cost` for each counted event after its day, `debt_opening` from the plan's start when the terms have `debt`. Only KPIs in the terms in force for that period, and only periods inside the plan's span. Labels name the KPI, studio and period in words ("Cleanliness, {studio}, January 2027"), never a figure. A shared kind appears once per studio and period, not once per plan. Oldest first.
  - `loadNeedsYou(db, user) -> Promise<items[]>` — only for plans `canManagePlans` allows (an empty list for anyone else, never a 403).
  - `NeedsYou` lists the items with a link to the plan page's entry panel (`/dashboard/plan/{id}#enter-{kind}-{period}`); nothing due → "Nothing needs you".
  - Month locks ("months ready to lock") join this list in stage 3.

- [ ] **Step 1: Write failing tests:** January's cleanliness is not due on 31 January and is due on 1 February; Q1's coaching is due from 1 April; an event yesterday with no cost is due; a host event is not; an entered figure removes its item; a KPI not in that quarter's terms has no item; an ended plan has none; the same cleanliness for two plans lists once; a non-admin owner gets an empty list; the component renders "Nothing needs you" for none.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement; show `NeedsYou` at the top of `/dashboard/plan` and `/settings/incentive-plans` for organisation admins only.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `INCPLAN.2 — Needs you list`.

### Task 8: The entry forms and the plan page

**Files:**
- Create: `src/components/incentives/EnterFigures.jsx` (the admin panel), `src/components/incentives/InputForms.jsx` (one small form per kind), `src/components/incentives/DebtPanel.jsx`, `src/components/incentives/QuarterList.jsx`, tests beside each
- Modify: `src/components/incentives/PlanView.jsx`, `src/components/incentives/KpiTable.jsx`, `src/components/incentives/PlanSummary.jsx`, `src/components/incentives/format.js`, `src/app/dashboard/plan/[id]/page.js` (pass `canManage = canManagePlans(user, plan.organization_id)`)

**Interfaces:**
- Consumes: the detail fields from Tasks 2 and 6; `POST /api/incentive-plans/[id]/inputs` (Task 5).
- Produces:
  - `ENTERED_KPIS = new Set(['coaching', 'communication', 'cleanliness', 'cost_control', 'events'])` in `format.js`; `kpiStatus(level, { entered })` shows "Awaiting sign-off" for a null level of an entered KPI and "Not tracked yet" for a measured one.
  - `EnterFigures` renders only when `canManage`: a section per quarter of the plan year with a form for each kind the terms score, anchored `enter-{kind}-{period}`. Each form shows the current value and who entered it when, and asks for a reason when one exists. The communication form shows each studio's churn for that month beside the tick (from the quarter's churn counts). The event cost form lists the quarter's counted events with their sales. The profit gate form says it is saved to every plan.
  - `DebtPanel` (GM plan, when the terms have `debt`): opening balance, latest balance, each milestone as reached / confirmed / not yet, the three conditions, and the amount earned; the base-rise condition with its delivered date or "Not delivered yet" and the month the raise starts.
  - `QuarterList`: each quarter of the year with its total ("Awaiting sign-off" when null; "Profit gate missed" when 0 because of the gate) and the profit gate's state.
  - `PlanSummary`'s "KPI bonus this year" shows `bonus_so_far.amount` with "after n of 4 quarters", "Starts after the first quarter" when `quarters === 0`, "Awaiting sign-off" when null.
  - Every non-submit `<button>` in a `<form>` has `type="button"`; status is an icon and words, never colour alone; UI from `@/components/ui`, `un1t-*` tokens.

- [ ] **Step 1: Write failing component tests:** a null cleanliness reads "Awaiting sign-off" and a null attendance "Not tracked yet"; no "0%" or "€0" for a null; the entry panel is absent when `canManage` is false; a second entry asks for a reason before it submits; the communication form shows the month's churn; a 0 quarter with a missed gate reads "Profit gate missed"; the bonus reads "after 1 of 4 quarters".
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement (use the modern-web-guidance skill for the forms).
- [ ] **Step 4:** Run — PASS. `npm run build`. In the browser on `localhost:3000`, as an admin with a test plan: enter a cleanliness score for a past month, correct it with a reason, sign off coaching, and see the KPI table and "Needs you" change; as the holder, see the same figures and no entry panel.
- [ ] **Step 5:** Commit `INCPLAN.2 — entry forms and plan page`.

### Task 9: Rule, docs and the PR

**Files:**
- Modify: `docs/rules/conventions.md` (extend rule INCPLAN.1: entered figures are append-only with a reason for a correction, studio facts are saved to every plan that scores them, a quarter uses the terms in force on its first day, the profit gate not entered is unknown and missed is 0, a future `ends_on` keeps the plan until that day), `CLAUDE.md` (one line if the rule's one-liner changes), `docs/superpowers/specs/2026-12-15-incentive-plans-dashboard-design.md` (record the owner's answers to the open questions, if any came in)
- Create: `docs/changelog/entries/<PR>.md`

- [ ] **Step 1:** Run the CI mirror from `CLAUDE.md`; all pass.
- [ ] **Step 2:** Push, open the PR (no names or figures in its text), bind it with the ccd_pr tools.
- [ ] **Step 3:** After merge and deploy, have the owner enter the opening debt figure and, after 31 January, January's cleanliness; confirm "Needs you" empties as each is entered.

---

## Stage 3 (before the first lock in February 2027)

Unchanged from the stage 1 plan: month lock and reopen-with-reason (a month with any null figure cannot lock until an admin enters it with a reason; those entries join "Needs you"), stored month and quarter results so closed quarters stop being read live, pay due per month (including when debt milestones and the base rise are paid), and the phone screen through `shared/incentive-scoring.js`.
