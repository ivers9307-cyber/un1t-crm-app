# Incentive plans dashboard (INCPLAN.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "My plan" dashboard tab where a person with an incentive plan sees their tier and KPIs against it, owners see every plan they own studios for, and organisation admins enter plans and (later) sign-offs and month locks.

**Architecture:** Plan terms, inputs and month results live in four new service-role-only tables. A pure scoring module in `shared/` turns counts and terms into tiers, KPI levels and pay; `src/lib/incentive-*.js` reads the counts (the daily member record `member_days`/`member_changes` from RETAIN.2, class bookings, trials) and decides who may see what. Nothing new is written nightly.

**Tech Stack:** Next.js 16 App Router, Supabase (Postgres + supabase-js), Zod (`src/lib/schemas.js`), Vitest with `createFakeDb`, Tailwind `un1t-*` tokens, `@/components/ui`.

**Spec:** `docs/superpowers/specs/2026-12-15-incentive-plans-dashboard-design.md` (approved 15 Dec 2026). Read it before any task.

## Global Constraints

- The repository is public: no person's name, no pay figure, threshold, target or member count in code, tests, migrations, fixtures, docs, commits or PR text. Tests use made-up round numbers and `example.test` stand-ins (`tests/fixture-pii.test.js`).
- Every new table is closed to `anon` and `authenticated` (RLS on, no policy, `REVOKE ALL`); reads and writes go through `withAuth` routes on the service role, which scope every query in code.
- A plan the caller may not see answers **404**, never 403.
- Unknown is never zero: a failed or missing read is `null` and the page says "not tracked yet"; "awaiting sign-off" for an input not yet entered.
- Studio time comes from `locations.timezone` via `@/lib/location-time` / `shared/zoned-time`; never a `'Europe/Dublin'` literal.
- Ids validated with `uuidLike`, never `z.string().uuid()`.
- Every select paginates past 1,000 rows (`.range()` + `.order()`); destructure `error` from every read and write.
- Migrations are forward-only, applied with Supabase MCP to `iyvtbjjxdggiadzwwvdj` **before** the deploy; run the security advisor after.
- Stage 1 should be live before **1 January 2027**, so both plan holders can see their standing from the first day of the plan. The figures themselves come from the daily member record, which already runs.
- One changelog file per PR: `docs/changelog/entries/<PR>.md`. Branch is `incentive-plans-dashboard` (from `origin/main`).

## Review Focus

1. **One plan holder is owner at one covered studio and head coach at the other.** They must not see the other plan. Test in Task 3.
2. **The daily member record failed on a month-end day.** The month shows the figure missing, never zero, and cannot lock. Test in Task 4 and Task 5.
3. **A member leaves and rejoins inside the window.** Their run restarts; a pause does not restart it. Test in Task 4.
4. **A studio with no class capacity set, or no trials in the quarter.** KPI is `null` ("not tracked"), not 0% and not a divide-by-zero. Test in Task 5.
5. **A plan holder becomes a contractor.** Their plan ends that day; they stop seeing it; admins see it as ended. Test in Task 3.

---

## Stage 1 (before 1 January 2027)

### Task 1: Migration 917, the four plan tables

**Files:**
- Create: `supabase/migrations/917_incentive_plans.sql`
- Modify: `tests/role-access.test.js` (add cases), `tests/helpers/audit-secret-keys.js` (`AUDITED_TABLES`)
- After the controller applies it: `supabase/schema/snapshot.json`, `supabase/schema/access.json` (regenerate with `supabase/schema/snapshot-queries.sql` and `scripts/schema-access-build.mjs`)

**Interfaces:**
- Produces tables (all `public`, RLS on, no policy, `REVOKE ALL … FROM anon, authenticated, PUBLIC`):
  - `incentive_plans(id uuid pk, organization_id uuid not null → organizations on delete cascade, profile_id uuid not null → profiles, location_ids uuid[] not null check (cardinality ≥ 1), role_label text not null, starts_on date not null, ends_on date null, status text not null check in ('active','ended') default 'active', created_by uuid → profiles, created_at, updated_at)`; unique `(profile_id) where status = 'active'`; index on `organization_id`.
  - `incentive_plan_versions(id, plan_id → incentive_plans on delete cascade, effective_from date not null, terms jsonb not null, created_by, created_at)`; unique `(plan_id, effective_from)`.
  - `incentive_inputs(id, plan_id → incentive_plans on delete cascade, kind text not null, location_id uuid null → locations, period text not null, value jsonb not null, reason text null, entered_by uuid not null → profiles, entered_at timestamptz default now())`; index `(plan_id, kind, period, entered_at desc)`. Append-only: no update path in code; the latest row per `(plan_id, kind, location_id, period)` wins.
  - `incentive_month_results(id, plan_id → incentive_plans on delete cascade, month date not null check (month = date_trunc('month', month)::date), status text check in ('provisional','locked') default 'provisional', figures jsonb not null, tier int null, locked_by → profiles, locked_at, reopen_reason text null, updated_at)`; unique `(plan_id, month)`.
- Audit: `audit_mutation` trigger (`private.log_mutation`, mig 733's arguments) on plans and versions (`'id','created_by'`) and month results (`'id','locked_by'`), listed in `AUDITED_TABLES`. **Not** on `incentive_inputs`: it has a `location_id`, so its audit rows would carry that studio and the audit-log page would show a plan's entered figures to an owner of one covered studio; it is append-only with `entered_by`/`entered_at`, its own trail. Say so in the migration header.
- Member counts are NOT stored by this feature: they come from `member_days` / `member_changes` (mig 912, RETAIN.2).

- [ ] **Step 1:** Write `tests/role-access.test.js` cases: an `authenticated` session (each role) and `anon` get zero rows and a refusal on insert, update and delete for each of the four tables. Until the snapshot holds the tables, replay the migration file into the test DB as the mig 889 cases do.
- [ ] **Step 2:** Run `npx vitest run tests/role-access.test.js` — the new cases FAIL before the migration file exists.
- [ ] **Step 3:** Write the migration (header in the style of `912_member_days.sql`, no names or figures). Do not apply it: the controller applies it with Supabase MCP after review, then regenerates `snapshot.json` and `access.json`.
- [ ] **Step 4:** Run role-access, `tests/audit-secret-keys-guard.test.js` and `npm run check:schema-snapshot` (reports 917 as not yet applied, not a failure) — PASS.
- [ ] **Step 5:** Commit `INCPLAN.1 — mig 917 incentive plan tables`.

### Task 2: Plan terms schema and the pure scoring module

**Files:**
- Create: `shared/incentive-scoring.js`, `shared/incentive-scoring.test.js`
- Modify: `src/lib/schemas.js` (add `incentivePlanTermsSchema`, `incentivePlanCreateSchema`)

**Interfaces:**
- Produces `incentivePlanTermsSchema` (Zod) for `terms`:
  ```js
  { base: number, base_rise?: { amount: number, condition: string },
    tiers: [{ tier: 1|2|3, supplement: number, thresholds: { [locationId]: int } }],
    kpi_max: number,
    kpis: [{ key: 'churn'|'trial_conversion'|'attendance'|'arrears'|'events'|'cost_control'|'communication'|'cleanliness'|'coaching',
             weight: number /* fraction, sum 1 */, scope: 'per_studio_half'|'combined',
             direction: 'lower_better'|'higher_better'|'pass_fail',
             threshold?: number, target?: number, stretch?: number }],
    debt?: { per_milestone: number, milestones: int } }
  ```
- Produces in `shared/incentive-scoring.js` (pure, no imports from `src/`):
  - `LEVEL_PAYOUT = { none: 0, threshold: 0.5, target: 1, stretch: 1.2 }`
  - `kpiLevel(kpi, value: number|null) -> 'none'|'threshold'|'target'|'stretch'|null` (null when value is null; pass/fail: `true→'target'`, `false→'none'`; no stretch defined → never 'stretch')
  - `kpiEarned(kpi, values: { [locationId]: number|null } | number|null, kpiMax) -> { level, earned: number|null }` — `per_studio_half`: each studio's level pays half the share; a studio whose value is null makes `earned` null for that half (shown "not tracked"), never 0.
  - `quarterScore(terms, valuesByKpi, { profitGatePassed: boolean|null }) -> { byKpi, total: number|null }` — gate false → total 0; gate null → total null.
  - `yearBonus(terms, quarterTotals: (number|null)[]) -> number|null` — mean of the four, capped at `kpi_max`; null if any quarter is null.
  - `tierReached(terms, qualifyingByLocation: { [locationId]: int|null }) -> 0|1|2|3|null` — highest tier every covered studio meets; null if any count is null.
  - `tierHistory(terms, months: [{ month, reached }]) -> [{ month, paidTier, lockedSupplement }]` — rules from the spec: reached tier sets **next** month's pay; drop one tier only after two month ends in a row below the paid tier; a tier held through two full calendar quarters locks half its supplement; a later higher lock replaces the earlier.
- Consumes: nothing.

- [ ] **Step 1: Write failing tests** in `shared/incentive-scoring.test.js`, with made-up figures only:
  - `kpiLevel` edges for lower-better (value exactly at threshold → 'threshold'; just above → 'none'), higher-better, pass/fail, and no-stretch KPI at stretch value → 'target'.
  - `kpiEarned` per_studio_half: weight 0.2, max 1000, studio A target and studio B threshold → `earned === 150`; studio B null → `earned === null`.
  - `quarterScore` with gate false → `total === 0`; gate null → `null`.
  - `yearBonus([1000, 1000, 1000, 2000], max 1200)` → `1200`; one null → `null`.
  - `tierReached` one studio short of tier 1 → `0`; a null count → `null`.
  - `tierHistory`: reached 1 in Jan → paid 1 in Feb; one month below → still 1; two months below → drops to 0; tier 1 held Jan–Jun (two calendar quarters) → `lockedSupplement` = half tier 1's; later reaching and holding tier 2 for two quarters → locked = half tier 2's (not the sum), and it stays after a drop.
  - `incentivePlanTermsSchema` rejects weights that do not sum to 1 (±0.001) and a tier missing a covered studio's threshold.
- [ ] **Step 2:** `npx vitest run shared/incentive-scoring.test.js` — FAIL (module missing).
- [ ] **Step 3:** Implement the functions above and the two schemas.
- [ ] **Step 4:** Re-run — PASS. Run `npm run check:mobile-imports` (shared must stay importable by mobile).
- [ ] **Step 5:** Commit.

### Task 3: The access rule

**Files:**
- Create: `src/lib/incentive-access.js`, `src/lib/incentive-access.test.js`

**Interfaces:**
- Consumes: `isOrgAdmin(user, orgId)` (`src/lib/org-admin.js`), `userAtLocation(user, locationId)` (`src/lib/auth.js`, returns `{ role, … }` or null), `user.employmentType`, `user.id`.
- Produces:
  - `canManagePlans(user, orgId) -> boolean` — `isOrgAdmin` only.
  - `canSeePlan(user, plan) -> boolean` where `plan = { organization_id, profile_id, location_ids, status }`: manager of the org → true; own plan → true while `status === 'active'` and `user.employmentType !== 'contractor'`; owner (`userAtLocation(...).role === 'owner'`) at **every** id in `location_ids` → true; else false.
  - `visiblePlansQuery(db, user) -> Promise<plan[]>` — reads the caller's organisation's plans and filters with `canSeePlan` (never returns another org's).
  - `endPlansForContractor(db, profileId, today) -> Promise<number>` — sets `status='ended', ends_on=today` on the person's active plan; called from the staff profile update path when `employment_type` becomes `contractor`.

- [ ] **Step 1: Failing tests** (`createFakeDb`, user objects built in the test): admin sees all; owner at both studios sees both plans; owner at studio A and head_coach at B does **not** see a plan covering A+B other than their own; staff sees own only; contractor sees none, even their own; a plan in another organisation is never returned by `visiblePlansQuery`; `endPlansForContractor` ends the active plan.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement; wire `endPlansForContractor` into the existing staff profile update route where `employment_type` is saved (find it with `git grep -n "employment_type" src/app/api`), as a checked write whose failure fails that request (a contractor must not keep seeing pay).
- [ ] **Step 4:** Run — PASS, plus that route's existing tests.
- [ ] **Step 5:** Commit.

### Task 4: Member counts from the daily member record

**Files:**
- Create: `src/lib/incentive-members.js`, `src/lib/incentive-members.test.js`

**Interfaces:**
- Consumes: `member_days` (`location_id, contact_id, day, standing, member_since, unknown`), `member_day_runs` (`location_id, day, status`), `member_changes` (`location_id, contact_id, occurred_on, kind`), all from mig 912. Read `src/lib/retention/member-day-write.js` first for what each column means.
- Produces:
  - `QUALIFYING_DAYS = 60`
  - `memberCountsOn(db, locationId, day /* 'YYYY-MM-DD' */) -> Promise<{ ok: boolean, active: int|null, behind: int|null, qualifying: int|null }>` — `ok` false (and every count null) when `member_day_runs` has no `ok` row for that day. `active` / `behind` count rows by `standing`. `qualifying` counts `active` rows whose run start is ≤ `day − 60 days`, where run start = the member's latest `joined` change at that studio on or before `day`, else `member_since`; a row whose run start is unknown (`member_since` null, or named in `unknown`, and no `joined` change) is not counted and makes `qualifying` null only if more than zero such rows exist (they are unknown, never "not qualifying").
  - `monthEndDay(month /* 'YYYY-MM-01' */) -> string` — the month's last calendar day (studio day keys are already local).
  - `cancellationsIn(db, locationId, { fromDay, toDay }) -> Promise<int|null>` — count of `left` changes with `occurred_on` in `[fromDay, toDay]`; null if any day in the range has no `ok` run.
- Paginate every read (`.range()` + `.order()`); scope every query by `location_id`.

- [ ] **Step 1: Failing tests** (`createFakeDb`): a member active with `member_since` 61 days before → qualifying; 59 days → not; a member who `left` and has a later `joined` change 30 days before → not qualifying even though `member_since` is old; a member with a `paused` then `resumed` change and old `member_since` → qualifying; a paused or behind row is never active; a day with no `ok` run → `ok: false`, all counts null; `cancellationsIn` with one failed day in range → null; `monthEndDay('2027-02-01') === '2027-02-28'`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS. `npm run check:select-columns`.
- [ ] **Step 5:** Commit.

### Task 5: The measures loader (stage 1 KPIs)

**Files:**
- Create: `src/lib/incentive-measures.js`, `src/lib/incentive-measures.test.js`, `src/lib/incentive-trials.js`, `src/lib/incentive-trials.test.js`

**Interfaces:**
- Consumes: `memberCountsOn`, `monthEndDay`, `cancellationsIn` (Task 4), `class_bookings` (`attended`, `starts_at`, `location_id`), `class_occurrences` (`capacity`, `cancelled_at`, `starts_at`), `trial_purchases`, `glofox_plan_purchases` + `locations.settings.trial_products` (the sales brief's `loadTrialProducts`), `glofox_trial_claims`, `member_changes` `joined` (conversion at either platform).
- Produces:
  - `trialsStarted(db, locationId, { fromIso, toIso }) -> Promise<Array<{ contactId, startedAt }>>` — dated read of every trial started at the studio in the window, free and paid, de-duplicated per contact (earliest).
  - `trialConversion(db, locationId, { quarterFrom, quarterTo, zone }) -> Promise<{ trials: int, converted: int, pct: number|null }>` — trials whose 30-day window **ends** in the quarter; converted = a `joined` change at that studio within 30 days of `startedAt` (the daily record started 13 Dec 2026; a trial whose 30 days began before then is left out and counted in neither figure). `pct` null when `trials === 0`.
  - `monthFigures(db, locationId, month /* 'YYYY-MM-01' */) -> Promise<{ active: int|null, behind: int|null, qualifying: int|null, cancellations: int|null, churnPct: number|null, arrearsPct: number|null }>` — counts from `memberCountsOn` at `monthEndDay(month)`; start-of-month active from `memberCountsOn` at the day before the 1st; `cancellations` from `cancellationsIn` over the month; `churnPct = cancellations ÷ start active`; `arrearsPct = behind ÷ active`. Any null input → that output null.
  - `attendance(db, locationId, { fromIso, toIso }) -> Promise<{ attended: int, capacity: int, pct: number|null }>` — attended bookings ÷ sum of capacity of non-cancelled classes; classes with null capacity are left out of both; `pct` null when capacity is 0.
  - `loadPlanMeasures(db, plan, { today, zone }) -> Promise<{ month, quarter, byLocation: { [locationId]: { qualifying, churnPct, arrearsPct, attendancePct, trialPct } }, unknown: string[] }>` — every read in its own try/catch (business-brief style `attempt`), failed reads named in `unknown`. Month-to-date figures for the current month use the latest `ok` day and are flagged `provisional: true`.

- [ ] **Step 1: Failing tests:** churn with start 100 and 4 cancellations → 4; month-end day with no `ok` run → `churnPct` null; `behind` null → `arrearsPct` null; attendance with one class of null capacity excludes its bookings; zero trials → `pct` null; a trial started 20 days before quarter end counts in the **next** quarter; a trial converted on day 31 is not converted; a free Glofox trial from the Trial products list is counted; one failing read lands in `unknown` and the others still answer.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement. Paginate every list read.
- [ ] **Step 4:** Run — PASS. `npm run check:select-columns`.
- [ ] **Step 5:** Commit.

### Task 6: Routes

**Files:**
- Create: `src/app/api/incentive-plans/route.js` (GET list, POST create), `src/app/api/incentive-plans/[id]/route.js` (GET detail), `src/app/api/incentive-plans/[id]/versions/route.js` (POST new terms version), `src/app/api/incentive-plans/[id]/end/route.js` (POST end), plus a `route.test.js` beside each

**Interfaces:**
- Consumes: Tasks 2, 3, 5.
- All `withAuth`. GET list: `visiblePlansQuery`, each with person name, role label, current paid tier, provisional pay (base + paid supplement + locked), bonus so far (null until a quarter is scored). GET detail: `canSeePlan` else 404; returns plan, current terms version, `loadPlanMeasures`, `tierHistory`, and `kpiLevel` per KPI per studio. POST create / versions / end: `canManagePlans` else 404; create refuses a profile whose `employment_type` is `contractor` (422 "Contractors do not have incentive plans") or who already has an active plan (409); body validated with `incentivePlanCreateSchema` / `incentivePlanTermsSchema`; every `location_ids` entry must belong to the organisation.
- Responses `{ success, data?, error? }`.

- [ ] **Step 1: Failing tests:** each access row from Task 3 against GET detail (200 vs 404); create by an owner who is not an admin → 404; create for a contractor → 422; location from another organisation → 400; a second active plan → 409; detail with a failed measure read still 200 with that KPI null.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS. `npm run check:route-guards && npm run check:location-scoping`.
- [ ] **Step 5:** Commit.

### Task 7: The pages

**Files:**
- Create: `src/app/dashboard/plan/page.js` (list, or straight to the one plan when only one is visible), `src/app/dashboard/plan/[id]/page.js`, `src/components/incentives/TierLadder.jsx`, `src/components/incentives/KpiTable.jsx`, `src/components/incentives/PlanSummary.jsx`, `src/app/settings/incentive-plans/page.js` (admin: create, new version, end), tests beside each component
- Modify: `src/app/dashboard/layout.js` (`SEGMENTS`: add `{ id: 'plan', label: 'My plan', href: '/dashboard/plan', show: 'hasVisiblePlan' }` and compute `hasVisiblePlan` server-side with `visiblePlansQuery(...).length > 0`; the strip's filter treats `show` instead of `perm` for this entry), the settings nav entry gated on `isOrgAdminSomewhere`

**Interfaces:**
- Consumes: Task 6 routes (client components fetch; server pages may call the lib directly with the service client after `getCurrentUser`, applying `canSeePlan`).
- Layout per the spec's sketch: summary row (pay now, KPI bonus this year, next tier); tier ladder with one bar per studio showing count and "x to Tier n"; KPI table, one column per studio, status shown as icon **and** words: "On target", "Earning half", "Below threshold", "Not tracked yet", "Awaiting sign-off". Month-to-date figures labelled "provisional". UI primitives from `@/components/ui`, `un1t-*` tokens, light theme. Every non-submit `<button>` in a `<form>` has `type="button"`.

- [ ] **Step 1: Failing component tests:** a null KPI renders "Not tracked yet" and no "0%"; a studio short of tier 1 renders "x to Tier 1"; the tab is absent for a user with no visible plan.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement (use the modern-web-guidance skill for the table and progress-bar markup).
- [ ] **Step 4:** Run — PASS. `npm run build` (new routes and imports). Check the page in the browser on `localhost:3000` as an admin, and as a non-admin seeded test user with a plan.
- [ ] **Step 5:** Commit.

### Task 8: Docs, checks and the PR

**Files:**
- Modify: `docs/rules/conventions.md` (rule INCPLAN.1: who sees a plan, owner means every covered studio, unknown is never zero), `CLAUDE.md` (one line under Conventions), `docs/architecture/MOBILE.md` or the parity decision if any key was added (none expected: no new `WEB_PERMISSIONS` key)
- Create: `docs/changelog/entries/<PR>.md`

- [ ] **Step 1:** Run the CI mirror from `CLAUDE.md`; all pass.
- [ ] **Step 2:** Push, open the PR (no names or figures in its text), bind it with the ccd_pr tools.
- [ ] **Step 3:** After merge and deploy: open My plan as an admin with a test plan to confirm both studios show counts, then have Richard enter both plans in Settings → Incentive plans.

---

## Stage 2 (January 2027): sign-offs and entered figures

Separate plan, written when stage 1 is merged. Scope from the spec: the admin "Needs you" list; `incentive_inputs` entry forms for coaching standards (per studio), communication (with the month's churn shown beside it), cleanliness (monthly per studio), cost control, event costs (UN1T events, no outside host) and event margin, the profit gate per quarter, debt opening balance and milestones with their three conditions, the GM base-rise condition; quarter scoring wired to `quarterScore`, and the bonus-so-far figure.

## Stage 3 (before the first lock in February 2027)

Separate plan. Month lock and reopen-with-reason on `incentive_month_results` (a month with any null figure cannot lock until an admin enters it with a reason), pay due per month, and the phone screen (`mobile/`, through `shared/incentive-scoring.js`).
