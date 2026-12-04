# Studio agents, piece 4 (push and the phone Briefs screen) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a brief is ready, the people on its job's list get a push that opens the brief in the phone app, and the phone app has a Briefs screen (list and detail) for the active studio.

**Architecture:** A new push category `brief_ready`, registered the house way (registry, notify key, channel, tap route), sent once per run by `deliverBrief` through `sendPushOnce`. Two phone screens under `mobile/app/(staff)/briefs/` read the existing `GET /api/briefs` and `GET /api/briefs/[id]` through `api()`. The brief's copy and pure view helpers move to `shared/brief-view.js` so web and phone render the same words.

**Tech Stack:** Next.js server, Expo Router phone app, `shared/` as the seam, vitest. No migration, no native build: everything ships over OTA.

**Spec:** `docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md`, "Piece 4". Earlier plans: `docs/superpowers/plans/2026-12-01-studio-agents-piece-2.md`, `-piece-3.md`.

## Richard's decisions (1 Dec 2026)

- The push goes **when the brief is ready, at any hour** (the sales briefs run at 05:30). This is a second written exception to the 07:00 to 22:00 staff push rule, beside the sale alert: an admin chose the job's time and list, and each person can switch the notification off.

## Global Constraints

- `category` is the bare name `brief_ready`; `sendPush` adds `notify_` itself. An unregistered category fails closed, so every registration file changes together: `src/lib/notifications-registry.js`, `shared/permissions.js` (`MOBILE_PERMISSIONS` entry `notify_brief_ready` and a value in all six role blocks of `DEFAULT_MOBILE_PERMISSIONS_BY_ROLE`, `true` for every role), `shared/permission-bundles.js` (`EXEMPT_KEYS` and its count comments), `shared/push-channels.js` (`CATEGORY_CHANNELS`: channel `updates`), `mobile/lib/notification-nav.js`.
- No sound of its own (default chime), no new Android channel: nothing here needs a store build. No `version` or `runtimeVersion` bump.
- **No customer name ever appears in a push.** The lock screen is not private. Title: the brief's title. Body, exact forms: `<studio name>: <N> people to speak to across <M> classes.` (singular `1 person`, `1 class`; `M` counts groups that have at least one item; an ungrouped brief: `<studio name>: <N> items.`), `<studio name>: nobody to flag today.` for an empty brief, and for a plain brief the same counts.
- Push recipients are the job's list judged at send time exactly as the email's (assigned at the studio, active, not a tombstone or service account, holding Contacts there), **without** the email-address filter; then `sendPush`'s own gates apply (`push_notifications`, `notify_brief_ready`, judged at this studio by passing `locationId`).
- One push per run: `sendPushOnce(db, 'brief_ready:<run.id>', ...)`, so a delivery-only retry does not push twice. The push is sent whenever the email step runs (so not for a quiet empty day), is independent of the email's success, never throws, and its counts are kept apart from the email's.
- The phone calls the API only through `api()` with `{ locationId }`; never a hand-built header. Mobile imports nothing from `src/lib`; shared code is imported as `shared/<module>`.
- The phone screen is gated in the UI with `canDashboard(profile, 'contacts', activeLocation)` (the route enforces web `contacts`; no new permission key, so `check:mobile-parity` has nothing to decide).
- All brief text on the phone is rendered as plain text nodes. Copy comes from `shared/brief-view.js`; no retyped strings. No em dashes in copy.
- Merging publishes an OTA to every phone at 100%: the PR is not merged without Richard's word.
- Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A person on the list who has switched `notify_brief_ready` off, or who is not assigned at this studio, gets no push; a staff-role person on the list with defaults does.
2. A delivery-only retry (every email failed, the run is retried) pushes at most once across both attempts.
3. A push for a brief at a studio that is not the phone's active studio: the tap opens that brief (the detail call carries the brief's studio id), never a 404 and never another studio's brief.
4. A phone on an older bundle taps the push: the app opens without crashing (unknown type falls through); a `run_id` that is not a safe id routes to the list, not to a built path.
5. The phone detail shows exactly what the web page shows for grouped, plain, empty and partial (notes group) briefs, with the same strings.

---

### Task 1: The push

**Files:** modify `src/lib/notifications-registry.js`, `shared/permissions.js`, `shared/permission-bundles.js`, `shared/push-channels.js`, `src/lib/staff-push-hours.js` (the exception comment only), `src/lib/studio-agents/recipients.js` (export the judged list without the email filter), `src/lib/studio-agents/deliver.js`, `src/app/api/cron/run-agent-jobs/route.js` only if the counts need carrying, `mobile/lib/notification-nav.js`; create `src/lib/studio-agents/brief-push.js` and tests: `brief-push.test.js`, a registration test modelled on `src/lib/qualification-expiry-registration.test.js`, additions to `shared/permissions.test.js`, `src/lib/push-channels.test.js` (`STAFF_TYPES` and the channel), `mobile/lib/notification-nav.test.js`, `src/lib/studio-agents/deliver.test.js`.

**Interfaces — Produces:**
- `BRIEF_READY_PUSH_CATEGORY = 'brief_ready'`, `BRIEF_READY_PUSH_TYPE = 'brief_ready'` (exported from `brief-push.js`).
- `buildBriefPushPayload({ doc, run, studio }) → { title, body, category, data: { type, run_id, location_id } }` (pure; the exact bodies above).
- `qualifyingRecipientIds(db, { jobId, studio }) → string[]` in `recipients.js` (the judged list before the email filter; `qualifyingRecipients` is built on it and behaves as before).
- `pushBriefReady(db, { run, doc, job, studio, deps = {} }) → { pushed: number, skipped: number }`: never throws (a failure is logged and counted as zero).
- `deliverBrief` calls `pushBriefReady` after the emails and returns `{ emailed, skipped, failed, pushed }`.
- `routeForNotification`: `case 'brief_ready'` → `/briefs/<run_id>?location=<location_id>` when both ids pass the file's safe-id check, `/briefs/<run_id>` when only the run id does, else `/briefs`.

- [ ] Failing tests: the registration test (notify key, `true` in all six role defaults, `EXEMPT_KEYS`, channel `updates`, registry entry); payload bodies for 5 people in 3 classes, 1 person in 1 class, an empty brief, an ungrouped brief, and that no item title or tag appears in title or body; Review Focus 1 through the real `readPushAllowedIds` path the way `src/lib/push.test.js` tests it; Review Focus 2 (two `deliverBrief` calls for one run id send once); not called on a quiet empty day; an email failure does not stop the push and a push throw does not change the email counts; the nav cases of Review Focus 4.
- [ ] Implement. `npx vitest run src/lib/studio-agents src/lib/push.test.js src/lib/push-channels.test.js src/lib/shared-permissions.test.js shared/permissions.test.js shared/permission-bundles.test.js mobile/lib/notification-nav.test.js tests/push-category-literals.test.js tests/push-allowed-callers.test.js src/app/api/cron/run-agent-jobs`; `npm run check:mobile-parity && npm run check:mobile-imports && npm run check:mobile-lint`.
- [ ] Commit `MCPAGENT.4 — the brief_ready push`.

### Task 2: The phone Briefs screen

**Files:** create `shared/brief-view.js` (+ test), `mobile/lib/briefs-api.js` (+ `briefs-api.test.js`, mocking `./api` as `mobile/lib/tv-api.test.js` does), `mobile/app/(staff)/briefs/_layout.jsx`, `index.jsx`, `[id].jsx`, a source-scan test `tests/mobile-briefs-screen.test.js`; modify `src/lib/studio-agents/brief-email.js` and `src/components/briefs/BriefView.jsx` (import the moved names; `brief-email.js` re-exports them so existing imports keep working), `mobile/app/(staff)/_layout.jsx` (`<Stack.Screen name="briefs" options={{ headerShown: false }} />`), `mobile/app/(staff)/(tabs)/more.jsx` (a Briefs tile beside Contacts, same gate), `shared/usage-features.js` (+ its test), `tests/usage-features-coverage.test.js` (remove the `briefs` entry from `WEB_UNCATEGORISED`).

**Interfaces — Produces:**
- `shared/brief-view.js`: the copy constants now in `brief-email.js` (`BRIEF_PLAIN_NOTICE`, `BRIEF_EMPTY_BODY`, `BRIEF_FOOTER_LIST`, `BRIEF_BUTTON_LABEL`, `BRIEF_GROUP_EMPTY`, `BRIEF_GROUPED_EMPTY_BODY`, `BRIEF_GROUPED_EMPTY_PARTIAL_BODY`), `formatBriefDate`, `isBriefNotesGroup`, and one new pure function `briefSections(doc) → { notice: string | null, summary: string | null, emptyBody: string | null, groups: Array<{ id, title, note, items, isNotes, emptyLine: string | null }>, loose: items[] }` that encodes the display rules `BriefView.jsx` applies today (grouped, ungrouped, plain, empty, partial). `BriefView.jsx` is refactored to render from `briefSections`, with its tests unchanged, so the phone and the web cannot drift.
- `mobile/lib/briefs-api.js`: `listBriefs({ locationId })`, `getBrief(id, { locationId })` (a 404 resolves to `null`; other failures throw), `briefRowSubtitle(row)` (pure: date, `Plain list` or `Nobody to flag` or `<n> people`).
- Screens, following `mobile/app/(staff)/cars/` exactly for structure, states and header: list (`No briefs yet.`, pull to refresh, row → `/briefs/<id>`), detail (reads `id` and optional `location` params; uses `location` when it is one of the person's own studios, else the active studio; `This brief is not available.` for null). Not-available state when the gate is false.
- `shared/usage-features.js`: `{ key: 'briefs', label: 'Briefs' }`, `['/briefs', 'briefs']` in both `WEB_PREFIXES` and `PHONE_PREFIXES`.

- [ ] Failing tests: `briefSections` for each brief shape (Review Focus 5), with `BriefView.test.jsx` passing unchanged after the refactor; `briefs-api` passes `locationId` to `api()` and maps 404 to null; the source-scan test pins that the screens call only `briefs-api`, gate on `canDashboard(…, 'contacts', …)`, import copy from `shared/brief-view`, and that the detail passes a studio id (Review Focus 3); usage features map `/briefs` on web and phone and the coverage test passes with the allowlist entry gone.
- [ ] Implement. `npx vitest run shared src/components/briefs src/app/briefs src/lib/studio-agents mobile/lib tests/usage-features-coverage.test.js tests/mobile-briefs-screen.test.js tests/shared-pair-sync.test.js`; `npm run check:mobile-imports && npm run check:mobile-lint && npm run check:mobile-parity && npm run check:ota-paths`.
- [ ] Commit `MCPAGENT.4 — the phone Briefs screen`.

### Task 3: Docs, checks, PR

- [ ] `CLAUDE.md` (the sale-alert line in Conventions gains the second exception: a `brief_ready` push also goes at any hour, and never carries a customer's name); `docs/rules/conventions.md` (the full rule with its guards); `docs/architecture/MOBILE.md` (routing table row; category list); `docs/architecture/INTEGRATIONS.md` (piece 4 subsection: what is sent, to whom, how to switch it off, rollout); the spec ("Piece 4 as built").
- [ ] `git fetch origin main && git merge origin/main`. `npm run build` alone (imports moved). Then the CI mirror once, with `nohup`, not beside the build.
- [ ] Push `HEAD:studio-agents-briefs-phone` after checking no PR for the branch is merged; `gh pr create --base main`; changelog entry; push. **Do not merge:** the merge publishes an OTA to every phone and waits for Richard's word.
