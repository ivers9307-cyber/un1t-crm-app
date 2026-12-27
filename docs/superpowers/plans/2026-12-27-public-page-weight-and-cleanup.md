# Public Page Weight and Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop public pages downloading staff-only JavaScript, make landing-page images load sensibly, and remove the small amount of dead code the 27 Dec 2026 audit found.

**Architecture:** Three independent code changes, each its own PR: (1) the signed-in branch of `AppShell` moves to a `StaffShell` component loaded with `next/dynamic`, so a public page never fetches it; (2) the landing page reaches its staff edit tools and its booking/funnel widgets through `'use client'` lazy wrappers, the pattern `AdsTrendChartLazy.jsx` already uses; (3) landing-page `<img>` tags get loading hints, with a measured decision on resizing. A measuring script lands first so every task has a before and after number. Dead-code removal is a fourth, unrelated PR.

**Tech Stack:** Next.js 16 App Router (Turbopack), React 19, `next/dynamic`, vitest + Testing Library.

**Spec:** There is no separate spec. The audit findings are the "Findings" section below; this plan argues from them.

## Findings (the audit this plan answers)

Measured on a production build of 15 Dec 2026 and confirmed against the live `/terms` page on 27 Dec 2026 (15 scripts, about 353 KB compressed, one of them the Supabase auth client).

| # | Finding | Evidence |
|---|---|---|
| F1 | Every page, public ones included, loads the staff shell: `Sidebar`, `CommandPalette`, `AccountShell`, `PlatformShell`, the banners, the Supabase browser client and Vercel analytics. | `/terms` route entry JS 561 KB raw; root layout chunks 158 KB gzip, the Supabase chunk 69 KB gzip of it. `src/components/AppShell.jsx` imports them statically and returns `<>{children}</>` for a public path. |
| F2 | `/(public)/[slug]/[[...rest]]` is the heaviest route (882 KB raw). It ships `EditModeOverlay`, `EditableImage`, `EditableText`, `HeroMediaTools`, `LogoSwapper` and all of `BookingWidget`, `RaceSignupWidget`, `WaitlistWidget`, `ClassFunnel`, `PaidTrialFunnel`, `CampaignFunnel`, `CorpPromoFunnel` to every visitor. | Client-reference manifest of that route; static imports in `page.js` lines 75–84 and `BlockRenderers.jsx` lines 26–40. |
| F3 | No image handling: 50 files use `<img>`, none use `next/image`. In `src/components/landing-page/`, 2 of 14 `<img>` tags have `loading=`, none has `srcSet`. Image weights were **not** measured. | grep. |
| F4 | Dead code on `main` (19d4dd27): `src/lib/xero/contractor-bills.js` and `src/lib/xero/fte-expense-claims.js` are imported by nothing. Nine `src/` modules are imported only by their own tests. | Import-graph scan. `CarsReports.jsx` and `DeleteTemplateButton.jsx`, flagged on the stale branch, are respectively in use and already gone on `main`. |
| F5 | Local disk only: `.claude/worktrees` 3.4 GB, `.next` 1.2 GB. | `du`. |

**Checked and left alone:** charts, map, PDF and video libraries are already lazy or server-only; every dependency in `package.json` is used; the 32 MB `public/ffmpeg/ffmpeg-core.wasm` is fetched only on video compression; `mobile/` has 736 KB of assets.

**Not in this plan:** splitting the large staff components (`ScheduleCalendar.jsx` 160 KB, `RaceEventForm.jsx` 124 KB, `LandingPageSettingsForm.jsx` 108 KB of source). They cost staff pages one cached download each; splitting them is a refactor with real regression risk and a small payoff. The root layout's `headers()` call makes every route dynamic; that is a recorded decision (W1.L4) and stays.

## Global Constraints

- Every PR branches from a fresh `origin/main`: `git fetch origin main && git checkout -b <name> origin/main`. One task below = one PR.
- Each PR adds `docs/changelog/entries/<PR number>.md` after `gh pr create`: exactly one table row, `| #<n> | KEY.n — title | YYYY-MM-DD. What changed and why. |`.
- Ticket keys: `PERF.3` is taken. Use the next free `PERF.n` for Tasks 1–4 and `PRUNE.n` for Task 5 (`npm run changelog | grep -E 'PERF\.|PRUNE\.'` shows what is used).
- Run `npm run build` locally for every task: each adds or removes an import. Then the CI mirror from `CLAUDE.md`.
- `PUBLIC_PATHS` and the `isPublic` decision stay in `src/components/AppShell.jsx`, textually where tests read them (`src/public-compliance-paths.test.jsx` and others read that file). A public page is on four allowlists; this plan changes none of them.
- The repository is public: no real name, email or phone number in code, tests or PR text.
- No new `console.log` in production paths. UI primitives from `@/components/ui`.
- `shared/` is mirrored with champ-app (`docs/rules/champ-app-sync.md`): no task deletes or edits a `shared/` file.

## Review Focus

1. **A signed-in staff member opens a staff page on a cold cache.** The sidebar must be in the server HTML as it is today, not appear after a flash. Pinned in Task 2 step 1 (SSR assertion) and step 6 (manual check).
2. **A staff member soft-navigates from a public page (`/offers`) to a staff page.** The shell chunk is fetched at that moment; the page must show the shell, not a blank screen that never fills. Pinned in Task 2 step 6.
3. **A visitor loads a landing page with a booking block with JavaScript slow or blocked.** The widget's server-rendered markup must still be in the HTML (lazy wrappers keep `ssr` on for visitor widgets). Pinned in Task 3 step 1.
4. **A signed-in editor opens `?edit=1`.** Every edit tool still appears and still saves. Pinned by the existing `EditModeOverlay.*.test.jsx` suites plus Task 3 step 6.
5. **An anonymous visitor adds `?edit=1`.** Already an ordinary visit on the server; it must also fetch no edit chunk. Pinned in Task 3 step 6.

---

### Task 1: Client JavaScript measuring script

**Files:**
- Create: `scripts/measure-client-js.mjs`
- Modify: `package.json` (add script `"measure:client-js": "node scripts/measure-client-js.mjs"`)

**Interfaces:**
- Produces: `npm run measure:client-js -- <route> [<route>…]`, run after `npm run build`. Prints one line per route: `<raw KB>\t<gzip KB>\t<file count>\t<route>`, the route spelled as its folder under `.next/server/app` (for example `/terms`, `/(public)/[slug]/[[...rest]]`). With no arguments it prints every route, largest first. Exit code 1 when `.next/server/app` is missing or a named route has no manifest.

- [ ] **Step 1: Write `scripts/measure-client-js.mjs`**

For each `page_client-reference-manifest.js` under `.next/server/app`: evaluate it with a stub `globalThis`, take the single value of `globalThis.__RSC_MANIFEST`, union every array in its `entryJSFiles`, and sum each file's size under `.next/` (raw, and `zlib.gzipSync` length). The route is the manifest's directory relative to `.next/server/app`.

- [ ] **Step 2: Record the baseline**

Run: `npm run build && npm run measure:client-js -- /terms '/(public)/[slug]/[[...rest]]' '/event/[slug]' /dashboard`
Expected: `/terms` near 561 KB raw, the landing route near 882 KB raw. Paste the four lines into the PR description; Tasks 2 and 3 compare against them.

- [ ] **Step 3: Confirm the baseline in a browser**

Run `npm run start`, open `http://localhost:3000/terms` signed out, and list the script requests (Network tab, or `curl -s localhost:3000/terms | grep -o '<script[^>]*src="[^"]*"' | wc -l`).
Expected: the scripts include one containing `GoTrueClient`. **If they do not, stop and report: F1 does not hold on this build and Task 2 is void.**

- [ ] **Step 4: Commit and open the PR**

```bash
git add scripts/measure-client-js.mjs package.json
git commit -m "PERF.n — measure client JS per route from the build manifests"
```

---

### Task 2: Load the staff shell only for signed-in pages (F1)

**Files:**
- Create: `src/components/StaffShell.jsx`
- Create: `src/components/AppShell.test.jsx`
- Create: `tests/public-shell-weight.test.js`
- Modify: `src/components/AppShell.jsx`

**Interfaces:**
- Produces: `StaffShell({ user, isLinkedHost, pathname, children })`, default export of `src/components/StaffShell.jsx`, a `'use client'` component. It owns `mobileOpen` state and renders exactly what `AppShell` renders today after its `if (!user) return null` line: `UsageTracker`, the skip link, the mobile top bar, the platform / account / sidebar-and-palette choice, the banners, `PendingContractsAlert`, `<main id="main-content">` with the location-keyed `Fragment`, `SpeedInsights` and `Analytics`.
- `AppShell` keeps its props and default export unchanged, so `AppShellServer.jsx` is not touched.

- [ ] **Step 1: Write the failing tests**

`src/components/AppShell.test.jsx` (jsdom; mock `next/navigation` for `usePathname`/`useRouter`; `vi.mock('./StaffShell', …)` with a stub that renders `<div data-testid="staff-shell">{children}</div>`):

```jsx
it('renders a public path bare and never mounts the staff shell', async () => {
  pathname = '/terms'
  render(<AppShell user={null}><p>terms body</p></AppShell>)
  expect(screen.getByText('terms body')).toBeInTheDocument()
  expect(screen.queryByTestId('staff-shell')).toBeNull()
})
it('mounts the staff shell around a staff page for a signed-in user', async () => {
  pathname = '/contacts'
  render(<AppShell user={{ id: 'u1' }}><p>contacts body</p></AppShell>)
  expect(await screen.findByTestId('staff-shell')).toHaveTextContent('contacts body')
})
it('renders nothing and redirects to login for a signed-out staff path', () => {
  pathname = '/contacts'
  const { container } = render(<AppShell user={null}><p>x</p></AppShell>)
  expect(container).toBeEmptyDOMElement()
  expect(replace).toHaveBeenCalledWith('/login?redirect=%2Fcontacts')
})
it('still treats a landing page slug as public', () => {
  pathname = '/stillorgan'
  render(<AppShell user={null} publicPageSlugs={['stillorgan']}><p>studio</p></AppShell>)
  expect(screen.getByText('studio')).toBeInTheDocument()
})
```

`tests/public-shell-weight.test.js` (node; reads `src/components/AppShell.jsx` as text):

```js
const STAFF_ONLY = ['./Sidebar', './CommandPalette', './account/AccountShell', './platform/PlatformShell',
  './ImpersonationBanner', './SupportBanner', './PendingContractsAlert', './UsageTracker',
  '@/lib/supabase', '@vercel/speed-insights/next', '@vercel/analytics/next']
it('AppShell statically imports nothing a public page does not render', () => {
  for (const spec of STAFF_ONLY) expect(staticImportsOf(source)).not.toContain(spec)
})
it('AppShell reaches StaffShell only through next/dynamic', () => {
  expect(source).toMatch(/dynamic\(\s*\(\)\s*=>\s*import\(['"]\.\/StaffShell['"]\)/)
})
```

`staticImportsOf` is a local helper: every specifier matched by `/^import\s[^'"]*['"]([^'"]+)['"]/gm`.

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/components/AppShell.test.jsx tests/public-shell-weight.test.js`
Expected: FAIL (`./StaffShell` does not exist; `./Sidebar` is a static import).

- [ ] **Step 3: Create `StaffShell.jsx` and thin `AppShell.jsx`**

Move the signed-in JSX and its imports to `StaffShell.jsx` unchanged, comments included. `AppShell.jsx` keeps `PUBLIC_PATHS`, `isPublic`, the login-redirect effect, `if (isPublic) return <>{children}</>` and `if (!user) return null`, then returns `<StaffShell user={user} isLinkedHost={isLinkedHost} pathname={pathname}>{children}</StaffShell>` where `const StaffShell = dynamic(() => import('./StaffShell'))`. **Do not pass `ssr: false`**: the default keeps the shell in the server HTML. No `loading` component.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/components/AppShell.test.jsx tests/public-shell-weight.test.js src/components/Sidebar.test.jsx src/public-compliance-paths.test.jsx src/lib/brand-chrome.test.js tests/usage-features-coverage.test.js`
Expected: PASS. A test that read the moved JSX out of `AppShell.jsx` by path now reads `StaffShell.jsx`; change the path it reads, never the assertion.

- [ ] **Step 5: Measure**

Run: `npm run build && npm run measure:client-js -- /terms '/event/[slug]' /dashboard`
Expected: `/terms` at most 250 KB raw (from about 561), and `grep -l GoTrueClient` over the files in its entry list finds none. `/dashboard` within 15 KB of its baseline (the shell moved to a chunk, it did not grow). If `/terms` did not drop, the staff imports are still reachable from `AppShell.jsx`, `StudioLockOverlay.jsx` or `CookieConsent.jsx`: trace with `grep -n "^import"` and fix before continuing.

- [ ] **Step 6: Check the two Review Focus cases by hand**

With `npm run start`: (a) signed in, hard-reload `/contacts` with the cache disabled and "Slow 4G" throttling: the sidebar is visible in the first paint, and `curl` of the page with the session cookie contains `id="main-content"`; (b) signed in, open `/offers`, then follow a link or type-navigate client-side to a staff page: the shell appears. (c) signed out, `/terms` requests no script containing `GoTrueClient`.

- [ ] **Step 7: Commit and open the PR**

```bash
git add src/components/StaffShell.jsx src/components/AppShell.jsx src/components/AppShell.test.jsx tests/public-shell-weight.test.js
git commit -m "PERF.n — public pages no longer download the staff shell"
```

---

### Task 3: Landing pages load edit tools and widgets on demand (F2)

**Files:**
- Create: `src/components/landing-page/lazy.jsx`
- Create: `tests/landing-page-weight.test.js`
- Modify: `src/components/landing-page/BlockRenderers.jsx` (imports at lines 26–40)
- Modify: `src/app/(public)/[slug]/[[...rest]]/page.js` (imports at lines 75–84)

**Interfaces:**
- Produces: `src/components/landing-page/lazy.jsx`, a `'use client'` module with one named export per lazily loaded component, each `dynamic(() => import(<module>))` and each taking the same props as the component it wraps:
  - Visitor widgets, **`ssr` left on**: `BookingWidget`, `RaceSignupWidget`, `WaitlistWidget`, `ClassFunnel`, `PaidTrialFunnel`, `CampaignFunnel`, `CorpPromoFunnel`.
  - Staff edit tools, **`ssr: false`**: `EditModeOverlay`, `EditableImage`, `HeroMediaTools`, `LogoSwapper`.
- `EditOfferLayout.jsx` and `EditModeOverlay.jsx` keep their own static imports: they are only ever loaded through the lazy `EditModeOverlay`.
- `CampaignFunnel.jsx` statically imports `EditableText` (line 25). Leave it: `EditableText` is small, and it now travels only with the lazily loaded funnel.

- [ ] **Step 1: Write the failing tests**

`tests/landing-page-weight.test.js` (node, source-reading, same `staticImportsOf` helper as Task 2; move the helper to `tests/_static-imports.js` and import it in both):

```js
const LAZY_ONLY = ['@/components/BookingWidget', '@/components/RaceSignupWidget', '@/components/WaitlistWidget',
  '@/components/ClassFunnel', './PaidTrialFunnel', './EditableImage', './HeroMediaTools', './LogoSwapper',
  '@/components/landing-page/PaidTrialFunnel', '@/components/landing-page/CampaignFunnel',
  '@/components/landing-page/CorpPromoFunnel', '@/components/landing-page/EditModeOverlay']
it.each([BLOCK_RENDERERS, PUBLIC_PAGE])('%s imports widgets and edit tools only through lazy.jsx', (file) => {
  const imports = staticImportsOf(readFileSync(file, 'utf8'))
  for (const spec of LAZY_ONLY) expect(imports).not.toContain(spec)
})
it('lazy.jsx keeps server rendering for visitor widgets and drops it for edit tools', () => {
  for (const name of ['BookingWidget', 'RaceSignupWidget', 'WaitlistWidget', 'ClassFunnel', 'PaidTrialFunnel', 'CampaignFunnel', 'CorpPromoFunnel'])
    expect(declarationOf(lazySource, name)).not.toMatch(/ssr:\s*false/)
  for (const name of ['EditModeOverlay', 'EditableImage', 'HeroMediaTools', 'LogoSwapper'])
    expect(declarationOf(lazySource, name)).toMatch(/ssr:\s*false/)
})
```

`declarationOf(source, name)` returns the text from `export const <name> = dynamic(` to its closing `)`.

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run tests/landing-page-weight.test.js`
Expected: FAIL (`lazy.jsx` missing; static imports present).

- [ ] **Step 3: Write `lazy.jsx` and switch the two files' imports to it**

Only import lines change in `BlockRenderers.jsx` and `page.js`; no JSX changes. A named import used only as a value (`EDITABLE_COPY_KEYS` from `CampaignFunnel`) is not a component: if `page.js` or `BlockRenderers.jsx` needs one, move the constant to a plain module (`src/components/landing-page/campaign-copy-keys.js`) and import it from there in both places.

- [ ] **Step 4: Run the landing-page suites**

Run: `npx vitest run src/components/landing-page src/app/\(public\) tests/landing-page-weight.test.js`
Expected: PASS. A test that rendered a block and asserted on a widget synchronously now needs `await screen.findBy…` (a `next/dynamic` component resolves on the next tick in jsdom). Change the query to its `findBy` form; do not mock `lazy.jsx` away, or the test stops proving the widget renders.

- [ ] **Step 5: Measure**

Run: `npm run build && npm run measure:client-js -- '/(public)/[slug]/[[...rest]]'`
Expected: at least 250 KB raw below the Task 2 figure for this route.

- [ ] **Step 6: Check the three Review Focus cases by hand**

With `npm run start` and a studio landing page that has a booking block: (a) `curl` the page signed out: the HTML contains the booking widget's markup; (b) in the browser signed out, with and without `?edit=1`: no request for a chunk containing `EditModeOverlay`'s text (search the Network responses for a string unique to that file); (c) signed in as an editor with `?edit=1`: edit a heading, swap the hero image, swap the logo, save, reload: each change persisted.

- [ ] **Step 7: Commit and open the PR**

```bash
git add src/components/landing-page/lazy.jsx src/components/landing-page/BlockRenderers.jsx "src/app/(public)/[slug]/[[...rest]]/page.js" tests/landing-page-weight.test.js tests/_static-imports.js
git commit -m "PERF.n — landing pages load edit tools and widgets on demand"
```

---

### Task 4: Landing-page images (F3)

Image weights were not measured, so this task measures first and makes the cheap, certain change; the costly one is a decision for Richard.

**Files:**
- Modify: `src/components/landing-page/BlockRenderers.jsx` (`<img>` at about lines 691, 945, 978, 1083)
- Modify: `src/components/landing-page/CampaignHero.jsx` (`<img>` at about line 179)
- Modify: `src/components/landing-page/VideoTestimonials.jsx` (`<img>` at about line 53)
- Test: `src/components/landing-page/image-hints.test.jsx` (new)

- [ ] **Step 1: Measure what visitors download**

On the two live studio pages and one live offer page, record every image request's transferred size and rendered size (Network tab, "Img" filter, phone viewport). Put the table in the PR description. This decides step 5.

- [ ] **Step 2: Write the failing test**

Render each block with fixture data and assert: the hero image (`CampaignHero` poster and the `hero` block's image) has `fetchpriority="high"`, `decoding="async"` and **no** `loading="lazy"`; every other visitor-facing image (gallery, pillars, review author photos, video-testimonial posters) has `loading="lazy"` and `decoding="async"`.

- [ ] **Step 3: Run it and see it fail**

Run: `npx vitest run src/components/landing-page/image-hints.test.jsx`
Expected: FAIL on the missing attributes.

- [ ] **Step 4: Add the attributes and re-run**

Run: `npx vitest run src/components/landing-page`
Expected: PASS. Images inside the staff tools (`MediaPicker.jsx`, `LogoSwapper.jsx`, `EditableImage.jsx`) are not touched.

- [ ] **Step 5: Report the resizing decision, do not build it**

If step 1 shows any visitor image over 300 KB transferred, or served at more than twice its rendered width, write in the PR description which images, and the two ways to fix it: `next/image` (needs `images.remotePatterns` for the Supabase Storage host in `next.config.js` and adds Vercel image-optimisation usage) or resizing at upload in the existing `sharp` path (no running cost, only fixes new uploads). **Richard chooses; neither is built in this PR.**

- [ ] **Step 6: Commit and open the PR**

```bash
git add src/components/landing-page
git commit -m "PERF.n — loading hints on landing-page images"
```

---

### Task 5: Remove dead code (F4)

**Files:**
- Delete: `src/lib/xero/contractor-bills.js`, `src/lib/xero/fte-expense-claims.js`
- Modify: `tests/un1t-literal-sweep.test.js` (lines 135–136 name the two files)
- Delete, each only after its own check in step 3: `src/lib/wrc-pack.js`, `src/lib/social.js`, `src/lib/wearable-trends.js`, `src/lib/tz-time.js`, `src/lib/strava-activity-map.js`, `src/lib/sdk.js`, `src/lib/recon/statement-lines.js`, `src/components/mail/mail-display.js`, `src/lib/dublin-time.js`, with the test file beside each.

- [ ] **Step 1: Prove the two Xero files are unreferenced on this branch**

Run: `grep -rn "contractor-bills\|fte-expense-claims" src shared scripts tests mobile supabase vercel.json --include='*.js' --include='*.jsx' --include='*.mjs' --include='*.json'`
Expected: only the two lines in `tests/un1t-literal-sweep.test.js`. Any other hit: keep the file and say so in the PR.

- [ ] **Step 2: Delete them and their two allowlist lines; run the sweep test**

Run: `npx vitest run tests/un1t-literal-sweep.test.js`
Expected: PASS.

- [ ] **Step 3: Decide each test-only module**

For each of the nine: `grep -rn "<basename>" src shared scripts tests mobile docs/rules docs/architecture --include='*' -l`. Delete the module and its test only when every hit is the module itself, its own test, or a changelog line. Keep it when a rules or architecture doc names it as current, when it is one half of a pair in `tests/shared-pair-sync.test.js` (`src/lib/dublin-time.js` is expected to be: keep it unless its manifest entry is `unrelated`), or when a script loads it by path. List every kept file and its reason in the PR description.

- [ ] **Step 4: Run everything**

Run: `npm test && npm run lint && npm run check:guardrails && npm run check:types && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit and open the PR**

```bash
git add -A src tests
git commit -m "PRUNE.n — remove modules nothing imports"
```

---

### Task 6: Local disk (F5) — Richard runs this, not an agent

Nothing here changes the repository or the site.

- [ ] **Step 1:** `rm -rf .next` in the main checkout frees 1.2 GB; the next `npm run build` or `npm run dev` rebuilds it.
- [ ] **Step 2:** For each of `.claude/worktrees/crm-look` (branch `crm-look-stage-7`) and `.claude/worktrees/crm-look-check` (branch `e2e-trial-steps-not-writes`, which looks merged as #127): run `git -C <path> status --short` and `git log origin/main..<branch> --oneline`. Empty output from both means nothing would be lost; then `git worktree remove <path>`. Any output means there is unmerged or uncommitted work: leave it.

---

## Order and expected result

Task 1, then 2, then 3 (3 measures against 2). Tasks 4 and 5 are independent of the others and of each other. Expected after Tasks 2 and 3: a public page such as `/terms` or `/event/[slug]` downloads roughly 300 KB less JavaScript (raw), a landing page roughly 550 KB less; staff pages are unchanged apart from one extra cached chunk request.
