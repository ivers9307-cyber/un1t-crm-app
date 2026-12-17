# Incentive plans, stage 3: month lock, pay due, the phone screen — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin locks each month and each quarter for every plan of the organisation at once; a locked month's tier and pay, and a locked quarter's score, are stored and never change unless reopened with a reason; each plan page lists the pay due month by month; staff see their plan on the phone.

**Architecture:** A month snapshot (counts, tier, pay lines, missing figures) is computed by one lib function and stored in `incentive_month_results` by a SQL function that locks every plan's row in one transaction; quarters get their own table and the same pattern. Readers prefer a locked row to a live read. Pay due is a pure module in `shared/` so the phone and the web agree. The phone screen renders the same plan API the web page uses.

**Tech Stack:** Next.js 16 App Router, Supabase (Postgres, service role), vitest, Expo (mobile/).

**Spec:** `docs/superpowers/specs/2026-12-15-incentive-plans-dashboard-design.md` (Data, Measures "Month end", Build order 3, Tests). Stages 1–2 shipped as #57 and #59; their rules are INCPLAN.1 in `docs/rules/conventions.md`.

**Owner's answers (2026-12-16):** a debt milestone is due in the month after it is confirmed; one lock covers that month (or quarter) for every plan of the organisation at once; the year's KPI bonus appears in pay due, with no month named, once all four quarters are locked.

## Global Constraints

- The repository is public: no real name, pay figure, threshold, target, profit minimum, debt amount or member count in code, tests, fixtures, docs, commits or PR text. Made-up round numbers and `example.test` stand-ins only.
- Only an organisation admin or master (`canManagePlans`) locks, reopens or enters figures; a plan the caller may not see answers 404, never 403. Every route uses `withAuth`.
- Every `/api` route runs on the service role: scope every query in code. New tables are service-role only (RLS on, no policy, all client privileges revoked) and audited like `incentive_month_results` (mig 917). A new function is executable by `service_role` only.
- Unknown is never zero. A month with any figure missing cannot lock until an admin enters it with a reason (spec, Month end). A failed live read refuses the lock; it never stores a null as a value.
- A locked month or quarter changes only by an admin reopening it with a reason. Only the latest locked month (or quarter) of the organisation can be reopened; a month inside a locked quarter cannot be reopened until the quarter is.
- Months lock in order: a plan's month locks only when its previous month is locked (a plan's first month has none). A quarter locks only when its three months are locked and every quarterly figure its terms score is entered.
- Studio days via `planToday` / `@/lib/location-time`; never a `'Europe/Dublin'` literal. A month is lockable only after its last day at every studio the plan covers.
- No payout month or "paid" wording anywhere: the KPI bonus is "worked out once the year's quarters are signed off"; pay due names amounts by month earned, not dates paid. `PERCENT_KPIS` keeps events and cleanliness.
- A plan holder never sees the profit minimum or result, an event's sales or costs (`canReadFullInputs`, `redactInputsForViewer`), on the web or the phone.
- Migrations are forward-only, applied with Supabase MCP to project `iyvtbjjxdggiadzwwvdj` before the code deploys (ask the owner first); run the security advisor after.
- Mobile cannot import `src/lib`; shared code goes in `shared/` and is imported as `shared/…`. A push to `main` touching a mobile bundle path publishes an OTA to every phone.
- Destructure `error` from every read and write or use `checkedWrite`; every list read paginates.

## Review Focus

1. **Locking a month while a figure is still being entered** (two admins, or an entry and a lock in the same minute): the stored snapshot must match a figure entered before the lock, and an entry after it must be refused — Task 4's test enters, locks, then posts again and expects 422 "That month is locked".
2. **A plan that started or ended mid-quarter**: its first and last quarters lock and score over the months inside its span — Task 7's tests.
3. **Reopening January after February is locked**: refused with words that say to reopen February first — Task 4's test.
4. **A month-end day whose member record failed**: the month lists the missing figure, refuses to lock, and locks once the figure is entered with a reason — Task 3's and Task 4's tests.
5. **A base rise or milestone entered for a month already locked**: refused, with words that say which month to reopen — Task 6's test.

---

### Task 1: Migration 918 — quarter results and the lock functions

**Files:**
- Create: `supabase/migrations/918_incentive_locks.sql` (renumber if 918 is taken on `main` when the branch is cut)
- Modify: `supabase/schema-snapshot*` per `npm run check:schema-snapshot`'s instructions
- Test: `src/lib/incentive-lock-sql.test.js` (reads the migration text)

**Interfaces:**
- Produces:
  - Table `incentive_quarter_results (id uuid pk, plan_id uuid → incentive_plans on delete cascade, quarter text CHECK (quarter ~ '^\d{4}-Q[1-4]$'), status text 'provisional'|'locked', figures jsonb not null, total numeric, locked_by uuid → profiles, locked_at timestamptz, reopen_reason text, updated_at timestamptz, UNIQUE (plan_id, quarter))`, service-role only, audited with `private.log_mutation` as mig 917 audits `incentive_month_results`.
  - `incentive_month_results.pay jsonb` (nullable): the month's pay lines.
  - `public.lock_incentive_period(p_kind text, p_period text, p_rows jsonb, p_by uuid) returns int` — `p_kind` 'month'|'quarter'; `p_rows` `[{ plan_id, figures, tier?, pay?, total? }]`; upserts every row as `locked` with `locked_by`, `locked_at = now()`, clears `reopen_reason`; raises `'already locked'` if any target row is already locked; all or nothing; returns the row count.
  - `public.reopen_incentive_period(p_kind text, p_period text, p_plan_ids uuid[], p_reason text, p_by uuid) returns int` — sets those rows `provisional` with `reopen_reason`; raises when `p_reason` is blank or a row is not locked.
  - Both functions `SECURITY INVOKER`, `SET search_path = ''`, executable by `service_role` only.

- [ ] **Step 1:** Write the test: the migration enables RLS and revokes all from anon/authenticated/PUBLIC on the new table; both functions are revoked from PUBLIC and granted to service_role only; the table has the audit trigger; no figure, name or amount appears in the file.
- [ ] **Step 2:** Run `npx vitest run src/lib/incentive-lock-sql.test.js` — FAIL.
- [ ] **Step 3:** Write the migration (one transaction, the header says why quarters have their own table: a quarter locks after its months, on different figures).
- [ ] **Step 4:** Run the test and `npm run check:schema-snapshot` and `npm run check:rls-restrictive` — PASS.
- [ ] **Step 5:** Commit `INCPLAN.3 — mig 918 quarter results and lock functions`. Applying it is the controller's job (ask the owner).

### Task 2: Pay due, a pure module

**Files:**
- Create: `shared/incentive-pay.js`, `shared/incentive-pay.test.js`

**Interfaces:**
- Consumes: `debtMilestones`, `DEBT_STEP` (shared/incentive-scoring.js). Move the pure `baseFor` and `provisionalPay` from `src/lib/incentive-plan-view.js` into this module (the phone cannot import `src/lib`) and have incentive-plan-view.js re-export both, unchanged.
- Produces:
  - `milestoneDueMonth(confirmedOn: 'YYYY-MM-DD') -> 'YYYY-MM-01'` — the month after.
  - `monthPayDue(terms, { month, paidTier, lockedSupplement, baseRise, milestonesConfirmed: Array<{ n, confirmed_on }> }) -> { lines: Array<{ kind: 'base'|'tier'|'milestone', label, amount: number|null }>, total: number|null }` — base (with the rise from the month after delivery), the tier supplement as `provisionalPay` gives it (the locked part inside the tier's pay, never on top), and each milestone whose due month is `month` at `terms.debt.per_milestone`. An unknown paid tier gives a null tier line and a null total — never the base alone.
  - `yearBonusDue(terms, quarterTotals: Array<number|null>, { allLocked: boolean }) -> number|null` — the capped year bonus when all four quarters are locked, else null.

- [ ] **Step 1: Failing tests:** a rise delivered on 15 March is in April's base, not March's; milestone 2 confirmed on 31 May is due in June; two milestones confirmed in one month are two lines; an unknown paid tier gives `total: null` and a null tier line; the year bonus is null with three locked quarters and capped at the plan maximum with four.
- [ ] **Step 2:** `npx vitest run shared/incentive-pay.test.js` — FAIL.
- [ ] **Step 3:** Implement; `baseFor` and `provisionalPay` in incentive-plan-view.js become re-exports.
- [ ] **Step 4:** PASS; `npm run check:mobile-imports` passes.
- [ ] **Step 5:** Commit `INCPLAN.3 — pay due by month`.

### Task 3: The month snapshot and month figures entered by hand

**Files:**
- Create: `src/lib/incentive-month-snapshot.js`, `src/lib/incentive-month-snapshot.test.js`
- Modify: `src/lib/incentive-inputs.js` (new kind), `src/lib/schemas.js` (`incentiveInputSchema`), `src/lib/incentive-input-keys.js` if a key rule changes

**Interfaces:**
- Consumes: `monthFigures` (incentive-measures.js), `buildHistory`, `currentVersion`, `loadVersions`, `planZones`, `loadMonthResults` (incentive-plan-view.js), `latestInputs`, `loadInputs`, `monthPayDue` (Task 2), `debtMilestones`.
- Produces:
  - Input kind `month_figure: { period: 'month', studio: 'required', feeds: 'month' }` with value `{ measure: 'qualifying'|'churn'|'arrears', value: number ≥ 0 }`, and a reason always required (it stands in for a figure the record could not give).
  - `monthSnapshot(db, plan, month: 'YYYY-MM-01', { versions, inputs, results, zones }) -> Promise<{ month, figures: { [locationId]: { qualifying, churnPct, arrearsPct, active, behind, cancellations, startActive, entered: string[] } }, kpis: { cleanliness?, communication? }, tierReached: number|null, paidTier: number|null, lockedSupplement: number, pay: { lines, total }, missing: Array<{ kind: 'month_figure', location_id, measure }> }>` — a figure the record could not give is filled from the latest `month_figure` entry for it and named in `entered`; one that is still null goes in `missing`. Throws on a failed read (never returns a guess).
  - The monthly entered KPIs the month's terms score (cleanliness, communication) are in `kpis`; a missing one is in `missing` as its own kind.

- [ ] **Step 1: Failing tests:** a month whose month-end record failed at one studio lists `{ kind: 'month_figure', location_id, measure: 'qualifying' }` in `missing` and has `tierReached: null`; the same month with a `month_figure` entry has the entered value, `entered: ['qualifying']`, and a tier; a missing January cleanliness is in `missing`; pay comes from `monthPayDue` with the month's own terms; a failed `member_days` read throws.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement; add `month_figure` to the inputs route's schema and rules (studio required, period must have ended, reason required even on the first entry).
- [ ] **Step 4:** PASS plus `npx vitest run src/lib/incentive-inputs.test.js src/app/api/incentive-plans`.
- [ ] **Step 5:** Commit `INCPLAN.3 — month snapshot and entered month figures`.

### Task 4: Lock and reopen a month, and a quarter

**Files:**
- Create: `src/lib/incentive-locks.js`, `src/lib/incentive-locks.test.js`, `src/app/api/incentive-plans/locks/route.js`, `src/app/api/incentive-plans/locks/route.test.js`
- Modify: `src/lib/incentive-quarters.js` (export what the quarter lock stores)

**Interfaces:**
- Consumes: `monthSnapshot` (Task 3), `scoreQuarter`, `quarterBounds`, `quarterKey` (incentive-quarters.js), `lock_incentive_period` / `reopen_incentive_period` (Task 1), `canManagePlans`, `planToday`.
- Produces:
  - `lockablePlans(db, orgId, kind, period) -> Promise<plan[]>` — every plan of the organisation whose span holds the period (ended plans included).
  - `lockMonth(db, { user, orgId, month }) -> { ok: true, count } | { ok: false, status, error, missing? }` — refuses 422 "That month has not ended yet" until the month's last day has passed at every studio of every plan; 409 "Lock {previous month} first" when any plan's previous month (inside its span) is not locked; 409 "Already locked"; 422 with `missing: [{ plan_id, kind, location_id, measure? }]` and "Enter the missing figures first"; else one `lock_incentive_period('month', …)` call with each plan's snapshot (`figures`, `tier = tierReached`, `pay`).
  - `lockQuarter(db, { user, orgId, quarter })` — needs the quarter's three months locked for every plan (409 otherwise) and every quarterly figure the quarter's terms score entered (422 with `missing`); stores `scoreQuarter`'s result as `figures` and its total as `total`.
  - `reopenPeriod(db, { user, orgId, kind, period, reason })` — 422 without a reason; 409 "Reopen {later period} first" unless it is the organisation's latest locked period of that kind; a month inside a locked quarter answers 409 "Reopen {quarter} first".
  - `POST /api/incentive-plans/locks` body `{ organization_id, kind: 'month'|'quarter', period, action: 'lock'|'reopen', reason? }` validated by a new `incentiveLockSchema`; 404 unless `canManagePlans(user, organization_id)`; answers `{ success, data: { count } }` or the refusal.

- [ ] **Step 1: Failing tests:** January locks for two plans in one call and stores each snapshot; February refuses while January is unlocked; a month with a missing figure refuses with the list; locking on the month's last day at the studio refuses; an entry posted after the lock answers 422 "That month is locked"; reopening January while February is locked refuses; reopen needs a reason; a non-admin owner gets 404; a plan of another organisation is never touched; Q1 refuses until March is locked and until the profit gate is entered, then stores the total; reopening February inside a locked Q1 refuses.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement. The month lock re-reads the inputs inside the same request immediately before building snapshots; the SQL function's "already locked" refusal makes a second concurrent lock a 409, not a double write.
- [ ] **Step 4:** PASS; `npm run check:route-guards && npm run check:location-scoping && npm run check:rpc-names`.
- [ ] **Step 5:** Commit `INCPLAN.3 — lock and reopen months and quarters`.

### Task 5: Readers prefer stored results

**Files:**
- Modify: `src/lib/incentive-plan-view.js` (`RESULT_COLUMNS` adds `status, figures, pay, locked_at`), `src/lib/incentive-plan-detail.js`, `src/lib/incentive-quarters.js`, `src/lib/incentive-needs-you.js`
- Test: beside each

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - `loadQuarterResults(db, planIds) -> Promise<row[]>` (paginated, throws on failure).
  - The detail gains `months: Array<{ month, status: 'locked'|'provisional', tier, pay: { lines, total } }>` for the plan year so far (locked months from the stored row, the current month provisional), `quarters[].status`, and `year_bonus_due` (Task 2's `yearBonusDue`). A locked quarter is read from its row and never re-scored live; `previous_year` comes from stored quarter results and stays on the page until the next year's Q1 is locked (replacing stage 2's January–March limit).
  - `needsYouItems` gains `{ kind: 'lock_month', period }` and `{ kind: 'lock_quarter', period }` items (one per organisation, not per plan) when a period has ended, is unlocked, and its predecessor is locked; and `month_figure` items for each `missing` figure of an ended, unlocked month. `loadNeedsYou` gets the snapshots' `missing` without storing anything.

- [ ] **Step 1: Failing tests:** a locked January shows its stored tier and pay even when the live read would differ; a locked Q1 is not re-read (the measures loader is not called for it); last year's bonus shows in May once last year's four quarters are locked; Needs you lists "Lock January" once January has ended and has no missing figure, and lists the missing month-end figure instead when one is missing.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS (the incentive lib, route and component suites).
- [ ] **Step 5:** Commit `INCPLAN.3 — read locked months and quarters`.

### Task 6: Entries meet locks; withdrawing an entry

**Files:**
- Modify: `src/lib/incentive-inputs.js`, `src/lib/schemas.js`, `src/lib/incentive-needs-you.js`
- Test: `src/lib/incentive-inputs.test.js`, `src/app/api/incentive-plans/[id]/inputs/route.test.js`

**Interfaces:**
- Consumes: `loadMonthResults`, `loadQuarterResults` (Task 5).
- Produces (rules in `writeInput`):
  - Monthly kinds and `month_figure` refuse 422 "That month is locked" when the month is locked; quarterly kinds, the profit gate and event costs refuse "That quarter is locked" when the period's quarter (an event's by its `race_date`) is locked.
  - `base_rise` refuses "Reopen {month} first" when the month after the delivery day is locked; `debt_milestone` refuses the same when its due month (`milestoneDueMonth`) is locked; `debt_balance` and `debt_opening` refuse when a milestone they would change is already in a locked month's pay.
  - A shared figure skips an **ended** target plan whose period is locked (that plan's locked result stands) and still refuses for an active one.
  - `base_rise` and `debt_milestone` accept `{ withdrawn: true }` with a required reason; a withdrawn entry is the latest and reads as not delivered / not confirmed.

- [ ] **Step 1: Failing tests:** each refusal above with its words; a shared cleanliness figure for a month locked on an ended plan saves to the live plan only; withdrawing a base rise with a reason removes the rise from the next unlocked month's pay; withdrawing without a reason is refused.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `INCPLAN.3 — entries respect locks; withdraw an entry`.

### Task 7: Quarters over the months inside a plan's span

**Files:**
- Modify: `src/lib/incentive-quarters.js`, `src/lib/incentive-needs-you.js`, `src/lib/incentive-measures.js` (the quarter window)
- Test: beside each

**Interfaces:**
- Produces: `spanMonths(plan, quarterKey) -> string[]` (the quarter's months inside `starts_on`..`ends_on`). Monthly entered KPIs and communication take the mean / all-pass over those months only; events and attendance read from `max(quarter start, starts_on)` to `min(quarter end, ends_on)`; Needs you and the forms ask only for those months.

- [ ] **Step 1: Failing tests:** a plan starting 1 February scores Q1 over February and March and its Q1 can lock; a plan ending 15 November scores Q4 over October and November (to the 15th for attendance and events); communication with two months both passed is a pass.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `INCPLAN.3 — quarters over the plan's own months`.

### Task 8: The screens — locks, pay due, older figures, withdraw

**Files:**
- Create: `src/components/incentives/LockPanel.jsx`, `src/components/incentives/PayDue.jsx`, tests beside each
- Modify: `src/app/settings/incentive-plans/page.js`, `src/components/incentives/PlanView.jsx`, `EnterFigures.jsx`, `InputForms.jsx`, `QuarterList.jsx`, `NeedsYou.jsx`

**Interfaces:**
- Consumes: the lock route (Task 4), the detail's `months`, `quarters[].status`, `year_bonus_due` (Task 5).
- Produces:
  - `LockPanel` (settings page, admins only): each ended month and quarter of the organisation's plan year with its state (Locked / Ready to lock / Needs figures, icon and words), a "Lock {period}" button that confirms first, the missing list linking to each form, and "Reopen" that asks for a reason. A refusal shows the route's words.
  - `PayDue` (plan page, every viewer of the plan): one row per month of the year so far — month, Locked/Provisional, tier, base, tier supplement, milestones, total ("Not known yet" for null, never €0) — and, once all four quarters are locked, a "KPI bonus for {year}" row with no date.
  - `EnterFigures` renders a section for any period that has an outstanding item (earlier years and last year's Q4 included), anchored as before; a locked period's forms are read-only with "Locked" and a link to the lock panel.
  - Base rise and milestone forms gain "Withdraw" (reason required).
  - Needs you renders the lock items linking to `/settings/incentive-plans#lock-{period}`.

- [ ] **Step 1: Failing component tests:** a locked month shows Locked and no form; the lock button asks to confirm before it posts; a 422 with `missing` lists each missing figure; reopen will not post without a reason; pay due shows "Not known yet" for a null total and no "€0"; the year bonus row appears only with `year_bonus_due` set and names no month; the holder sees pay due and no lock panel; a Q4 item from last year has a form in May.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement (use the modern-web-guidance skill for the confirm dialog and forms). Every non-submit button in a form has `type="button"`.
- [ ] **Step 4:** PASS; `npm run lint`.
- [ ] **Step 5:** Commit `INCPLAN.3 — lock panel, pay due, older figures`.

### Task 9: The phone screen

**Files:**
- Create: `shared/incentive-words.js` (+ test) — move `kpiStatus` words, `bonusWords`, `formatKpiValue`, `PERCENT_KPIS`, `dayLabel`, `monthLabel`, `quarterLabel` here; `src/components/incentives/format.js` re-exports them
- Create: `mobile/lib/incentive-plans-api.js` (+ test), `mobile/app/(staff)/plan/_layout.jsx`, `index.jsx`, `[id].jsx`
- Modify: the staff menu entry point that lists screens (find where `briefs` is linked) — shown only when the plans list is non-empty
- Test: `tests/mobile-plan-screen.test.js` (pins the screens' use of the API helper and shared words, as `tests/mobile-briefs-screen.test.js` does)

**Interfaces:**
- Consumes: `GET /api/incentive-plans` and `GET /api/incentive-plans/[id]` (unchanged; already redacted for the holder) via `api()`.
- Produces: `listPlans()`, `getPlan(id)` (null on 404) in `mobile/lib/incentive-plans-api.js`; read-only screens: the list (one row per plan: person, tier, pay now, bonus so far) and the plan (pay now, tier per studio, KPI table with status words, pay due by month, quarters). No entry, lock or reopen on the phone.

- [ ] **Step 1: Failing tests:** the helpers call the two routes through `api()`; `getPlan` returns null on 404; the screens import words only from `shared/incentive-words`; nothing on the screen renders a profit minimum, result or event sales field even if present in the response.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement with the app's existing primitives.
- [ ] **Step 4:** PASS; `npm run check:mobile-parity && npm run check:mobile-imports && npm run check:mobile-lint`.
- [ ] **Step 5:** Commit `INCPLAN.3 — My plan on the phone`.

### Task 10: Rule, docs and the PR

**Files:**
- Modify: `docs/rules/conventions.md` (INCPLAN.1: locks — all plans at once, in order, reopen only the latest with a reason, a month inside a locked quarter cannot reopen; snapshots store what pay was; pay due rules from the owner's answers; entries refused in locked periods; withdraw with a reason; the phone is read-only), `CLAUDE.md` one-liner if it changes, the spec's Build order (stage 3 done)
- Create: `docs/changelog/entries/<PR>.md` after the PR exists

- [ ] **Step 1:** Run the CI mirror from `CLAUDE.md`; all pass.
- [ ] **Step 2:** The controller applies mig 918 (after the owner's yes), runs the security advisor, pushes, opens the PR (no names or figures), adds the changelog entry.
- [ ] **Step 3:** After merge and deploy, the owner locks January 2027 in February once its figures are in, and Q1 once March is locked and the Q1 figures are entered.
