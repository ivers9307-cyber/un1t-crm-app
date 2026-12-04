# TV Dated Images and Short Cast Address Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A TV can hold a queue of images against dates, each shown all day on its date; every TV gets a short typeable address; the phone's push flow becomes image-first.

**Architecture:** A new table holds one dated image per TV per day. The public feed the cast page polls answers today's dated image when one is in force, otherwise exactly what it answers now. Every manual push or clear stamps today's dated row "overridden", so the last thing a person did wins. A new public page resolves a short code to the existing cast display.

**Tech Stack:** Next.js 16 App Router, Supabase (service-role routes), Zod, vitest, Expo (mobile), existing `withAuth` and `src/lib/tv-admin.js` gates.

**Spec:** `docs/superpowers/specs/2026-11-29-tv-dated-images-design.md`

## Global Constraints

- Work in a new worktree off a fresh `origin/main` (never the shared checkout): `git fetch origin main && git worktree add ../un1t-crm-tv-dated -b tv-dated-images origin/main`, then `npm ci`. Copy the spec and this plan into the branch and commit them.
- Two PRs. **PR A** = Tasks 1 to 7 (database, server, web). **PR B** = Task 8 (phone), on a new branch off `origin/main` after PR A is merged and deployed, because merging a mobile change publishes an OTA to every phone.
- The migration is applied to project `iyvtbjjxdggiadzwwvdj` with the Supabase MCP **before PR A merges**, and only after Richard says go. Run the security advisor after it. Re-check the next free migration number (878 is the latest on main at the time of writing, so 879).
- Every new route is `withAuth` and gates through `loadTvDisplayForUser` (`src/lib/tv-admin.js`); a TV outside the caller's studios answers 404.
- "Today" is `todayStrIn(zone, nowMs)` from `@/lib/location-time`, with the zone from `boardZoneForLocation(db, locationId)`. No `'Europe/Dublin'` literal.
- Responses are `{ success, data?, error? }`. No new `console.log`. Destructure `error` from every write and `.single()`.
- New database code files start with `// @ts-check` and type their parameters.
- Commits: `TVDATE.1 — <summary>`, ending with the `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` trailer. Each PR adds `docs/changelog/entries/<PR>.md`.
- Before pushing: run the CI mirror from `CLAUDE.md` once, and `npm run build` (this change adds routes and a page). Do not re-run the full suite beside the build on this machine.
- Short code alphabet, exactly: `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (31 characters; no `0 O 1 I L`). Length exactly 6.
- Precedence rule, exactly: today's dated row with `overridden_at IS NULL` beats `tv_content`; the HYROX publish runner (`src/lib/hyrox/publish-runner.js`) never stamps an override.

## Review Focus

1. **The schedule read fails** (database error): the TV shows what it would have shown before this change, never a blank or an error. Test in Task 3.
2. **A dated image's file is missing or fails to load**: the TV shows the idle screen, not a broken image. Test in Task 3.
3. **Midnight and timezone edges**: at 23:30 UTC a studio in a zone ahead of UTC is already on tomorrow's date; the feed must use the studio's date, not the server's. Tests in Tasks 2 and 3.
4. **A bad date from a client** (yesterday, `2026-02-30`, `tomorrow`, more than 366 days ahead): 400 with a plain message, nothing stored. Test in Task 5.
5. **A short code typed imperfectly** (lower case, surrounding spaces): it still opens the TV; a wrong code shows "Invalid display URL." and repeated guessing is rate-limited. Tests in Tasks 2 and 6.

---

### Task 1: Migration, schema snapshot and access test

**Files:**
- Create: `supabase/migrations/879_tv_dated_images.sql`
- Modify: `supabase/schema/snapshot.json`, `supabase/schema/access.json`, `supabase/schema/database.d.ts` (regenerated after the migration is applied)
- Modify: `tests/role-access.test.js`

**Interfaces:**
- Produces: table `public.tv_scheduled_content (id uuid pk, tv_display_id uuid not null → tv_displays on delete cascade, show_on date not null, source_ref text not null, label text, created_by uuid → profiles on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), overridden_at timestamptz, unique (tv_display_id, show_on))`; column `public.tv_displays.short_code text not null unique check (short_code ~ '^[A-HJKMNP-Z2-9]{6}$') default private.gen_tv_short_code()`.

- [ ] **Step 1:** Write the migration in one transaction, following `685_tv_tables_client_closed.sql` for style: create `private.gen_tv_short_code()` (loops until it draws a code not already in `tv_displays`; `SECURITY DEFINER`, fixed `search_path`); add `short_code` nullable, backfill every row, then set `NOT NULL`, the default, the unique constraint and the check; create the table with RLS enabled and **no policy**; `REVOKE ALL` on the table from `anon, authenticated, PUBLIC`; index on `(tv_display_id, show_on)` comes from the unique constraint.
- [ ] **Step 2:** End the file with a self-check `DO` block that raises unless: every `tv_displays` row has a distinct, pattern-matching `short_code`; `tv_scheduled_content` has RLS on, no policies and no client privileges; `authenticated` has no privilege on `tv_displays.short_code`.
- [ ] **Step 3:** Add a `role-access` case asserting an `authenticated` session cannot select, insert, update or delete `tv_scheduled_content`.
- [ ] **Step 4:** Stop and ask Richard for the go-ahead; then apply with Supabase MCP `apply_migration`, run `get_advisors` (security), and refresh the snapshot, `access.json` and `database.d.ts` as `docs/rules/build-and-ship.md` describes.
- [ ] **Step 5:** Run `npm run check:schema-snapshot && npm run check:rls-restrictive && npx vitest run tests/role-access.test.js`. Expected: all pass.
- [ ] **Step 6:** Commit.

### Task 2: The schedule library

**Files:**
- Create: `src/lib/tv-schedule.js`, `src/lib/tv-schedule.test.js`

**Interfaces:**
- Produces:
  - `TV_SCHEDULE_COLUMNS = 'id, tv_display_id, show_on, source_ref, label, updated_at, overridden_at'`
  - `TV_SCHEDULE_MAX_DAYS_AHEAD = 366`
  - `normaliseTvCode(raw: unknown): string | null` — trims, upper-cases, returns the code only if it matches the alphabet and length; otherwise `null`.
  - `validateScheduleInput(input: { show_on, source_ref, label? }, ctx: { locationId: string, today: string }): { ok: true, value: { show_on, source_ref, label } } | { ok: false, error: string }` — `show_on` must be a real calendar date `YYYY-MM-DD`, not before `today`, not more than 366 days after it; `source_ref` must pass the same studio-folder rule as a `storage` push in `validateTvPush` (reuse it, do not copy it).
  - `readTodaysScheduled(db, displayId: string, today: string): Promise<{ row: object | null, error: object | null }>` — the row for `today` with `overridden_at IS NULL`.
  - `stampTodayOverridden(db, displayId: string, today: string): Promise<void>` — sets `overridden_at = now` on today's row if present; never throws; `logError('tv-schedule', …)` on failure.
  - `TvScheduleSchema` (Zod: `show_on` string, `source_ref` string 1..500, `label` string max 200 nullable optional).

- [ ] **Step 1: Write failing tests**

```js
it('normalises a typed code', () => {
  expect(normaliseTvCode(' k7m3qp ')).toBe('K7M3QP')
  expect(normaliseTvCode('K7M3Q')).toBeNull()      // too short
  expect(normaliseTvCode('K7M3QO')).toBeNull()     // O is not in the alphabet
  expect(normaliseTvCode('cast')).toBeNull()
  expect(normaliseTvCode(undefined)).toBeNull()
})
it('accepts today and a date within the limit', () => {
  const ctx = { locationId: LOC, today: '2026-12-01' }
  expect(validateScheduleInput({ show_on: '2026-12-01', source_ref: `${LOC}/a.png` }, ctx).ok).toBe(true)
})
it.each(['2026-11-30', '2026-02-30', 'tomorrow', '2027-12-03', ''])('rejects the date %s', (d) => {
  expect(validateScheduleInput({ show_on: d, source_ref: `${LOC}/a.png` }, { locationId: LOC, today: '2026-12-01' }).ok).toBe(false)
})
it('rejects a photo from another studio folder', () => {
  expect(validateScheduleInput({ show_on: '2026-12-01', source_ref: `${OTHER}/a.png` }, { locationId: LOC, today: '2026-12-01' }).ok).toBe(false)
})
it('stampTodayOverridden never throws when the write fails', async () => { /* fake db returns an error; expect resolves undefined */ })
it('uses the studio date, not the server date', () => {
  // 2026-12-01T23:30:00Z is already 2 Dec in Asia/Dubai
  expect(todayStrIn('Asia/Dubai', Date.parse('2026-12-01T23:30:00Z'))).toBe('2026-12-02')
})
```

- [ ] **Step 2:** Run `npx vitest run src/lib/tv-schedule.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement the exports above. Use `createFakeDb` for the database tests.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3: The public feed and the cast page

**Files:**
- Modify: `src/app/api/public/tv/[token]/content/route.js`
- Create: `src/app/api/public/tv/[token]/content/route.test.js`
- Modify: `src/app/tv/cast/[token]/TVDisplay.jsx` (image-error fallback, only if not already there)

**Interfaces:**
- Consumes: `readTodaysScheduled`, `todayStrIn`, `boardZoneForLocation`.
- Produces: when a dated image is in force the feed's `content` is `{ source_type: 'storage', resolved_url, label, pushed_at: row.updated_at, triggered_by: 'scheduled', scheduled: true, show_on }`; otherwise the response is byte-for-byte what it is today.

- [ ] **Step 1: Write failing tests** in the new test file:
  - "answers today's dated image over a pushed row" — display + `tv_content` row + un-overridden dated row for the studio's today → `content.scheduled === true`, `resolved_url` ends with the dated `source_ref`, `pushed_at` equals the row's `updated_at`.
  - "an overridden dated row is ignored" → content is the `tv_content` row.
  - "a dated row for tomorrow is ignored".
  - "uses the studio's date" — location zone `Asia/Dubai`, clock `2026-12-01T23:30:00Z`, row for `2026-12-02` → shown.
  - "a failed schedule read falls back and logs" — fake db errors on `tv_scheduled_content` → content is the `tv_content` row, status 200, `logError` called once.
  - "no dated row and no pushed row answers content null".
- [ ] **Step 2:** Run `npx vitest run "src/app/api/public/tv/[token]/content/route.test.js"`. Expected: FAIL on the first four.
- [ ] **Step 3:** In the route, resolve the zone before the content read, call `readTodaysScheduled`, and when it returns a row build the content from it; on `error`, log and continue with the existing path. Do not change the existing path.
- [ ] **Step 4:** In `TVDisplay.jsx`, confirm an `<img>` load error shows the idle screen; if it does not, add an `onError` that does, and add a test "a broken image shows the idle screen" beside the component (move the fake clock inside `act()`).
- [ ] **Step 5:** Run the route test and the component test. Expected: PASS.
- [ ] **Step 6:** Commit.

### Task 4: Manual actions override today's dated image

**Files:**
- Modify: `src/app/api/admin/tv-displays/[id]/content/route.js` (PUT and DELETE)
- Modify: `src/app/api/hyrox/sessions/[id]/push/route.js`
- Modify: `src/app/api/admin/tv-displays/[id]/content/route.test.js`, and the HYROX push route's test (create one beside it if none exists)

**Interfaces:**
- Consumes: `stampTodayOverridden(db, displayId, today)`.

- [ ] **Step 1: Write failing tests:** "a push stamps today's dated row overridden"; "a clear stamps today's dated row overridden"; "a manual HYROX push stamps today's dated row on each target TV"; "a failed stamp does not fail the push" (response still `success: true`).
- [ ] **Step 2:** Run the two test files. Expected: the new tests FAIL.
- [ ] **Step 3:** After each successful write, and before `ringScreensForDisplay`, resolve the display's zone and call `stampTodayOverridden`. In the HYROX route do it for every display it upserts. Leave `src/lib/hyrox/publish-runner.js` untouched, and add a test there, "the automatic board never stamps an override", asserting no write to `tv_scheduled_content`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 5: Schedule routes and the list route

**Files:**
- Create: `src/app/api/admin/tv-displays/[id]/schedule/route.js` (GET, PUT) and `route.test.js`
- Create: `src/app/api/admin/tv-displays/[id]/schedule/[entryId]/route.js` (DELETE) and `route.test.js`
- Modify: `src/lib/tv-admin.js` (`TV_DISPLAY_COLUMNS` gains `short_code`), `src/app/api/admin/tv-displays/route.js` and its test

**Interfaces:**
- Consumes: Task 2's exports, `loadTvDisplayForUser`, `validateBody`, `ringScreensForDisplay`.
- Produces:
  - `GET /api/admin/tv-displays/:id/schedule` → `{ success, data: { today: 'YYYY-MM-DD', entries: [{ id, show_on, source_ref, label, image_url, overridden_at }] } }` — rows with `show_on >= today`, ordered by `show_on`, limit 400.
  - `PUT` same path, body `{ show_on, source_ref, label? }` → upsert on `(tv_display_id, show_on)`, sets `created_by`, `updated_at = now`, `overridden_at = null`; answers the row. Rings the screens when `show_on === today`.
  - `DELETE /api/admin/tv-displays/:id/schedule/:entryId` → deletes the row only if it belongs to that TV (else 404). Rings when it was today's.
  - The list route's each display gains `short_code` and `scheduled_today` (today's un-overridden row with `image_url`, or `null`), read in one query for all displays.

- [ ] **Step 1: Write failing tests:** the gate cases the existing `route.gate.test.js` covers (401, coarse 403, 404 for another studio's TV) for each new handler; "PUT stores and answers the row"; "PUT twice for one date keeps one row and the second image"; "PUT for today clears an earlier override"; each bad date from Review Focus 4 answers 400 and stores nothing; "DELETE with an entry of another TV answers 404"; "GET leaves out yesterday"; list route "carries short_code and scheduled_today".
- [ ] **Step 2:** Run `npx vitest run "src/app/api/admin/tv-displays"`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement the handlers. `image_url` is the public `tv-content` bucket URL, built the way the public feed builds it; put that builder in `src/lib/tv-schedule.js` and use it in both places.
- [ ] **Step 4:** Run the tests, then `npm run check:route-guards && npm run check:location-scoping && npm run check:select-columns`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 6: The short address page

**Files:**
- Create: `src/app/tv/[code]/page.js`, `src/app/tv/[code]/page.test.jsx`
- Modify (only if the check in Step 3 shows a gap): the four public allowlists

**Interfaces:**
- Consumes: `normaliseTvCode`, `checkRateLimit`, `getClientIp`, the existing `TVDisplay` component and `isKioskParam`.

- [ ] **Step 1: Write failing tests:** "a valid code renders the cast display with that TV's token"; "a lower-case code with spaces works"; "an unknown code shows Invalid display URL."; "an inactive TV shows Invalid display URL."; "the 31st lookup in a minute from one IP is refused" (limit: 30 per 60 seconds, key `tv-code:<ip>`, checked before the lookup); "`?kiosk=1` is passed through".
- [ ] **Step 2:** Run `npx vitest run "src/app/tv/[code]/page.test.jsx"`. Expected: FAIL.
- [ ] **Step 3:** Implement the page as a server component: normalise, rate-limit, read `token, active` by `short_code` with the service-role client, then render exactly what `src/app/tv/cast/[token]/page.js` renders for that token (extract its shared part into a small module both pages import; do not duplicate it). Confirm `/tv/<code>` is covered by `publicPaths` in `src/proxy.js`, `PUBLIC_PATHS` in `src/components/AppShell.jsx`, and the brands and tenant-domain lists; `/tv/live` and `/tv/cast` must still resolve to their own pages.
- [ ] **Step 4:** Run the tests and `npm run build`. Expected: PASS, and the build lists `/tv/[code]`, `/tv/cast/[token]` and `/tv/live/[token]`.
- [ ] **Step 5:** Commit.

### Task 7: Web TV admin, docs, PR A

**Files:**
- Modify: `src/app/(operations)/tv-displays/TVAdmin.jsx`, `TVAdmin.test.jsx`
- Create: `docs/changelog/entries/<PR>.md`
- Modify: `docs/architecture/REFERENCE.md` (TV section), `docs/rules/conventions.md` and `CLAUDE.md` (one line: "a manual TV push or clear stamps today's dated image overridden; the automatic HYROX board never does")

**Interfaces:**
- Consumes: Task 5's routes and list fields.

- [ ] **Step 1: Write failing tests:** "the card shows the short address `<origin>/tv/<short_code>`"; "On now says scheduled for today when `scheduled_today` is set"; "Coming up lists entries with a thumbnail and removes one on ✕"; "Push → Photo → On a date uploads then PUTs the schedule route with the chosen date"; "the link tab offers Now only".
- [ ] **Step 2:** Run `npx vitest run "src/app/(operations)/tv-displays/TVAdmin.test.jsx"`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement in `TVCard` and `PushModal`: short address as the primary, large, copyable address (the long one moves under a "Show long address" disclosure); a "Coming up" block loaded from the schedule route; in the push modal's photo path a Now / On a date choice with a native `<input type="date" min={today}>`. Every non-submit button inside a form has `type="button"`. Use `@/components/ui` primitives and `un1t-*` tokens.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Start the dev server with `preview_start`, open `/tv-displays`, schedule an image for today and for a later date, open the short address in a second tab, and confirm today's image shows, then Clear and confirm idle. Screenshot both.
- [ ] **Step 6:** Write the changelog entry and the docs lines; run the CI mirror once; commit; push; open PR A (no customer names in the body). Confirm the migration is applied before it merges.

### Task 8: Phone screen (PR B, after PR A is deployed)

**Files:**
- Modify: `mobile/lib/tv-api.js`, `mobile/lib/tv-api.test.js`
- Modify: `mobile/components/TvPushModal.jsx`, `mobile/app/(staff)/tv/index.jsx`
- Create: `docs/changelog/entries/<PR>.md`

**Interfaces:**
- Consumes: Task 5's routes; the existing `mobile/components/MonthCalendar.jsx` for picking a date (no new native module).
- Produces in `tv-api.js`: `shortCastUrl(code: string): string`; `listTvSchedule(tvId): Promise<{ success, data?: { today, entries }, error? }>`; `scheduleTvImage(tvId, { show_on, source_ref, label? })`; `removeTvSchedule(tvId, entryId)`.

- [ ] **Step 1: Write failing tests** in `tv-api.test.js`: each new function calls the right path and method through `api()`; `shortCastUrl('K7M3QP')` ends with `/tv/K7M3QP`.
- [ ] **Step 2:** Run `npx vitest run mobile/lib/tv-api.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement the four functions.
- [ ] **Step 4:** In `TvPushModal.jsx` remove the Template tab and its body; keep Photo and URL. On the Photo path add a Now / On a date choice; On a date shows `MonthCalendar` with days before today disabled, uploads with `uploadTvImage`, then calls `scheduleTvImage`. URL offers Now only.
- [ ] **Step 5:** In `index.jsx` remove the Templates section and its imports; show the short address in large selectable text in place of the long URL; show "On now" (scheduled for today / pushed / idle) and a "Coming up" list with thumbnail, date and a remove button with a confirm.
- [ ] **Step 6:** Run `npx vitest run mobile/lib && npm run check:mobile-parity && npm run check:mobile-imports && npm run check:mobile-lint && npm run check:ota-paths`. Expected: PASS.
- [ ] **Step 7:** Run the app in the iOS Simulator: schedule an image for tomorrow, see it under Coming up, remove it; push Now on a day with a dated image and confirm "On now" changes. Screenshot.
- [ ] **Step 8:** Changelog entry; commit; push; open PR B. Note in the PR that merging publishes an OTA.

## After both PRs

- Give Richard each TV's short address to type into its Cast Pro (the long ones keep working, so this can be done at leisure).
- Not built here, by decision: start/end times, class-tied images, rotation, send-to-all, cleanup of past images and files.
