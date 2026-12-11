# HBROW.1 — missing heartbeat row alert: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the stale-job watchdog names, in its 08:00 digest, every heartbeat row the crons stamp that is missing on live.

**Architecture:** a frozen list of the stamped row names (`src/lib/stamped-heartbeats.js`) is kept equal to what the code stamps by a test that scans `src/`. The watchdog already reads every `cron_health` row each tick. It subtracts those names from the list, and when it wins the day's digest claim it adds the missing ones to the digest and writes one `error_events` row each.

**Tech Stack:** Next.js route + plain JS lib, vitest, supabase-js (service role).

**Spec:** `docs/superpowers/specs/2026-12-11-heartbeat-row-missing-alert-design.md`

## Global Constraints

- `stampHeartbeat()` stays update-only; no file under `supabase/migrations` changes; nothing is written to the live database.
- `ad-insights-backfill` and `health-check` are never on the list.
- A missing row is reported only from the daily digest (first tick from 08:00 Dublin, one claim a day), never at the first tick that sees it.
- A stale-only digest reads exactly as it does today (subject, body, push).
- No real person's name in code, tests or docs (public repository).

## Review Focus

- A row seeded right after a deploy: no alert before 08:00 → Task 2 test "a missing row before 08:00 alerts nobody".
- `cron_health` cut off at the 1,000-row select cap must not read as missing rows → Task 2 test "a full page judges no row missing".
- A comment that mentions `heartbeat:` or `stampHeartbeat(` must not count as a stamp → Task 1: comments are stripped, and the "every name resolves" test fails on a comment's word.
- A name stamped only from `src/lib` (`purge-event-page-views`, `receipt-coverage-weekly`) must be found → Task 1 shape test.
- The watchdog's own row missing must be reported too → Task 2 test "its own row counts".

---

### Task 1: The list and the test that keeps it in step

**Files:**
- Create: `src/lib/stamped-heartbeats.js`
- Create: `tests/stamped-heartbeats.test.js`

**Interfaces:**
- Produces: `export const STAMPED_HEARTBEATS: readonly string[]`, frozen and sorted, 115 names.

- [ ] **Step 1: Write the failing test** `tests/stamped-heartbeats.test.js`. It walks `src/` (skipping `*.test.*` and `__tests__`), strips block and line comments (not a `//` preceded by `:` or a quote), and collects the first token after `stampHeartbeat(` and after `heartbeat:`. It skips `src/lib/cron-heartbeat.js` (the stamp itself) and `src/lib/define-cron.js` (forwards names it is given). A token is a string literal, or an identifier resolved to `const X = '…'` in the same file, else in the module it is imported from (`@/` → `src/`, relative paths). An unresolved token, or a `defineCron({ … })` with no `heartbeat:` key, is recorded as unresolved. Tests:
  - `every stamped name resolves`: `expect(unresolved).toEqual([])`.
  - `the scan reads every shape in use`: the found names include `mia-purchase-intents` (literal), `un1t-online-sync` (local constant), `stale-job-watchdog` (imported constant), `shift-reminders` (arm constant) and `purge-event-page-views` (stamped from a lib).
  - `STAMPED_HEARTBEATS is exactly what the code stamps`: found names minus `NEVER_STAMPED` (`ad-insights-backfill`, `health-check`), sorted, `toEqual([...STAMPED_HEARTBEATS])`, with a message listing names to add and to remove.
  - `every scheduled cron stamps a listed name`: for each `vercel.json` path, its `src/app<path>/route.js` yields at least one name on the list.
  - `a route that never stamps stays unscheduled`: neither `/api/cron/ad-insights-backfill` nor `/api/cron/health-check` is in `vercel.json`, and neither name is on the list.
  - `the list is sorted, with no duplicates`.
- [ ] **Step 2: Run** `npx vitest run tests/stamped-heartbeats.test.js`. Expected: FAIL, `src/lib/stamped-heartbeats.js` does not exist.
- [ ] **Step 3: Create** `src/lib/stamped-heartbeats.js` with the 115 names the test reports, a header saying what the list is for and that a new cron adds its row name here.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Check against live (read only):** the list minus live `cron_heartbeats` names is `['mia-purchase-intents']` while mig 755 is unapplied; live names minus the list is empty.

### Task 2: The watchdog names missing rows in the morning digest

**Files:**
- Modify: `src/lib/stale-job-watchdog.js`
- Modify: `src/lib/stale-job-watchdog.test.js`
- Modify: `src/app/api/cron/stale-job-watchdog/route.js` (outcome gains `missing: result.missing.length`)

**Interfaces:**
- Consumes: `STAMPED_HEARTBEATS` (Task 1).
- Produces: `missingHeartbeatRows(rows: {name: string}[], stampedNames = STAMPED_HEARTBEATS): string[]` (sorted); `digestMessage(staleRows, missing: string[] = [])`; `runStaleJobWatchdog(db, { nowMs, alert, recordError, stampedNames = STAMPED_HEARTBEATS })` also returns `missing: string[]`; `CRON_HEALTH_READ_CAP = 1000`.

- [ ] **Step 1: Write the failing tests** in `src/lib/stale-job-watchdog.test.js`. Pass `stampedNames: []` to the existing 09:00 runs so they keep their meaning.
  - `missingHeartbeatRows`: `([{ name: 'a' }, { name: 'z' }], ['a', 'b'])` → `['b']`; all present → `[]`.
  - `digestMessage` missing only: `([], ['mia-purchase-intents'])` subject `Background job with no heartbeat row: mia-purchase-intents`; body names it and says `seeds its row`; push says `no heartbeat row`. Two missing names: subject `Background jobs: 2 with no heartbeat row`. Stale plus missing: `([row('a')], ['b', 'c'])` subject `Background jobs: 1 still stale (1 not acknowledged), 2 with no heartbeat row`. A `<x>` name is escaped.
  - Run at 09:00, nothing stale, `stampedNames: ['a', 'b']`, rows `[row('a', { is_stale: false })]`: digest `sent`, the alert names `b`, `recordError` once with `{ route_type: 'cron_unseeded', route_path: 'cron:b', name: 'cron_unseeded' }`, `missing: ['b']`.
  - `a missing row before 08:00 alerts nobody`: same at 06:00 → `digest: 'not_due'`, no alert, no `recordError`, `missing: ['b']`.
  - Claim lost at 09:00 → `already_sent`, no alert, no `recordError`.
  - `its own row counts`: rows without `stale-job-watchdog`, `stampedNames: ['stale-job-watchdog']` → `missing: ['stale-job-watchdog']`.
  - `a full page judges no row missing`: 1,000 rows, `stampedNames: ['x']` → `missing: []`, digest `nothing_stale`.
  - `the default list is STAMPED_HEARTBEATS`: rows for every listed name but one → `missing` is that one name.
- [ ] **Step 2: Run** `npx vitest run src/lib/stale-job-watchdog.test.js`. Expected: FAIL (`missingHeartbeatRows` is not a function; `missing` undefined).
- [ ] **Step 3: Implement.** `missing` is computed from the unfiltered rows (the watchdog's own name included), and is `[]` with a `logWarn` when the read returned `CRON_HEALTH_READ_CAP` rows. Once the digest claim is won and anything is stale or missing: write one `error_events` row per missing name (before the alert, whatever its delivery), then send `digestMessage(stillStale, missing)`. Copy for the missing section: "These background jobs have no heartbeat row, so nothing would notice if they stopped:" + list + "Each needs the migration that seeds its row applied to the live database; the job's next run then stamps it."
- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 3: Rule, notes and changelog

**Files:**
- Modify: `docs/rules/crons-webhooks.md` (new-cron rule: the row name goes on `STAMPED_HEARTBEATS`), `CLAUDE.md` (the same few words on the cron line), `src/lib/cron-heartbeat.js` (header: the list and the watchdog's morning check), `docs/LESSONS.md` (the 755 story)
- Create: `docs/changelog/entries/<PR>.md` once the PR number is known

- [ ] **Step 1:** edit the four files.
- [ ] **Step 2:** run the CI mirror from `CLAUDE.md` (stage new files first), then `npm run build` on its own.
- [ ] **Step 3:** commit, push, open the PR against `main`, add the changelog entry with its number, push again.
