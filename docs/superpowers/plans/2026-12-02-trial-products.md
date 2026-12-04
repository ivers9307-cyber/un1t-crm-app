# Trial products (TRIALPRODUCTS) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner ticks which Glofox memberships and un1t.online products are trials at a studio; anyone who bought one, however it was sold, is on the morning sales brief as on that trial, under the product's own name, with nothing about a trial hard-coded.

**Architecture:** A per-studio list in `locations.settings.trial_products`, edited on a new card. For Glofox, a new table records which catalogue plan each person bought and when (written by the member sync and the membership webhook), because today only the plan's name is kept. The sales brief's snapshot loader resolves a person's trial from the list plus what already counts (paid-trial landing page sales, a zero-price un1t.online product, the Glofox trial status), and carries the trial's name through to the chip.

**Tech Stack:** as the sales brief (piece 3). One migration.

**Spec:** this plan is the spec; it follows `docs/superpowers/plans/2026-12-01-studio-agents-piece-3.md`.

## Richard's decisions (2 Dec 2026)

1. One **Trial products** list per studio. Sales through a paid-trial landing page count automatically.
2. The chip is the **product's own name**. No `€39 trial` anywhere in the brief.
3. At the Glofox studio a trial plan bought at the desk or in the app counts: the CRM **stores the plan each person bought and its start date**.
4. A trial's length is **the platform's own expiry, with an optional override** in days typed when the product is flagged.

## Scope

In: the setting and its card; the Glofox purchase record; the sales brief (snapshots, classifier, copy, tool description). Out, as a named follow-up: pipeline boards, audience filters, Mia and the `€39 trial` labels in the pipeline and sequence screens still use their own rules.

## Global Constraints

- The piece 3 constraints still bind: per-studio truth (nothing from `contacts.glofox_*` at a un1t.online studio), a failed read is `unknown` and named in `unknown_reads`, a membership that cannot be read stops the brief, current members and aggregator visitors are never listed, no customer-identifying literal in code.
- **No trial is named in code.** No product id, plan name, price or promo key appears in `src/lib/studio-agents/sales-brief/`. `TRIAL_PAID_LABEL` and `PAID_TRIAL_ENDED_STEM` are deleted, not renamed. Fallback labels when a trial has no name: `Paid trial`, `Free trial`.
- **A person on a flagged trial is not a member and not a pack holder for the brief** while the trial is live, whatever the platform calls the product (a flagged plan can be a time-based membership or a credit pack). This is the one place the brief overrides the membership exclusion, and only for a plan on the studio's list.
- Setting shape (validated on write, tolerated on read: an unreadable entry is skipped, never thrown):
  `locations.settings.trial_products = [{ platform: 'glofox' | 'un1t_online', product_id: string, plan_code?: string, days?: integer 1..365 }]`, at most 50 entries, unique on `(platform, product_id, plan_code ?? '')`. `product_id` is `glofox_memberships.glofox_membership_id` or `un1t_products.un1t_id`. `plan_code` (Glofox only) narrows to one plan of the membership; absent means every plan of it. An entry whose platform is not the studio's is refused on write.
- Trial length: `days` when set; else the platform's own expiry (un1t.online: the product's `expire_credits_in_days`; Glofox: the purchased plan's own end or credit expiry as stored on the purchase or the catalogue plan); else unknown (`Trial, end date unknown`).
- The Glofox purchase record never guesses: a purchase with no readable start date is stored with `started_at` null and gives an unknown end. Writes follow the sync's rules (`docs/rules/integrations.md`): no live Glofox call is added to the brief; the webhook stays idempotent and answers 200.
- Writes to the setting: owner or master (`guardMasterOrOwner`), through `mergeLocationSettings`, on the pattern of `/api/locations/[id]/pipeline-programmes`. Reads: any member of the studio.
- Migration: written, NOT applied; next free number after syncing `origin/main` (892 when written). New table: RLS on, no policy, `REVOKE ALL … FROM anon, authenticated`, a `role-access` case.
- No em dashes in copy. Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. No staff or customer names in the PR body.

## Review Focus

1. A flagged plan that is a time-based Glofox membership: its buyer is on the brief as on the trial while it is live, and is excluded as a member again once the trial window has passed and they hold a real membership.
2. A person who bought a flagged product at studio A and trains at studio B: B's brief shows nothing of it.
3. A refunded un1t.online purchase of a flagged product, or a Glofox purchase that was cancelled: not a trial.
4. The same Glofox purchase arriving by webhook and again by the nightly sync: one row; a re-delivered webhook: one row.
5. An entry on the list whose product no longer exists in the catalogue: the card shows it as `No longer on the platform` and lets it be removed; the brief ignores it without failing.

---

## Shared shapes

```js
// TrialProduct (normalised list entry): { platform, product_id, plan_code: string | null, days: number | null }
// GlofoxPlanPurchase (row of public.glofox_plan_purchases):
//   { id, location_id, contact_id, glofox_member_id, user_membership_id, glofox_membership_id, plan_code,
//     plan_name, started_at, expires_at, cancelled_at, source: 'sync' | 'webhook', first_seen_at, updated_at }
// ResolvedTrial (what the snapshot carries; replaces piece 3's `trial`):
//   { kind: 'paid' | 'free', name: string | null, ends_on: 'YYYY-MM-DD' | null, credits_left: number | null,
//     started_on: 'YYYY-MM-DD' | null, source: 'list' | 'landing_page' | 'platform' }
// Snapshot gains: paid_trial_ended: null | { name: string | null, on: 'YYYY-MM-DD' }   (replaces paid_trial_ended_on)
```

### Task 1: The Glofox purchase record

**Files:** create `supabase/migrations/892_glofox_plan_purchases.sql`, `tests/migration-892-glofox-plan-purchases.test.js`, `src/lib/glofox-plan-purchases.js` (+ test); modify `src/lib/glofox-sync.js` (record during the member sync), the Glofox webhook processor that handles membership events (find it from `MEMBERSHIP_CREATED` in `src/`), `tests/role-access.test.js`, and any guard registry the new table or writer trips.

**Interfaces — Produces:**
- Table `public.glofox_plan_purchases` with the GlofoxPlanPurchase columns; `location_id → locations`, `contact_id → contacts` (nullable: a member the CRM has not matched yet); unique `(location_id, user_membership_id)`; indexes `(location_id, contact_id)`, `(location_id, glofox_membership_id)`. If `contacts` merges require it (CLAUDE.md: a table that refuses a change of `contact_id` needs its own fold in `merge_contacts`), make `contact_id` freely re-pointable and say how a merge treats the rows.
- `planPurchaseFromMember(member, { locationId, contactId }) → row | null` and `planPurchaseFromWebhook(payload, { locationId, contactId }) → row | null` (pure; null when the record carries no user-membership id or no catalogue membership id). Read `docs/glofox-api-reference.md` and the existing member and webhook parsers for the exact field names; never invent one.
- `recordPlanPurchases(db, rows) → { written: number }` (upsert on the unique key; a later record never overwrites a known `started_at` with null, and sets `cancelled_at` only when the source says so). Throws on a write error for the sync to log; the webhook path catches and still answers 200 with the event left for retry by the house rule.
- `readPlanPurchases(db, { locationId, contactIds }) → rows` (chunked, paged, ordered; throws on a read error).

- [ ] Failing tests: the two pure parsers on fixture payloads copied in shape from the existing sync and webhook tests; Review Focus 4; the "never overwrite a known start with null" rule; the migration's text (RLS, revokes, unique key) and a PGlite replay; the role-access case.
- [ ] Implement. Run the new tests plus the existing Glofox sync and webhook tests, `npm run check:select-columns`, `check:rls-restrictive`, `check:schema-snapshot`, `check:guardrails`.
- [ ] Commit `TRIALPRODUCTS.1 — the Glofox plan purchase record (migration 892)`.

### Task 2: The Trial products setting and its card

**Files:** create `src/lib/trial-products.js` (+ test), `src/app/api/locations/[id]/trial-products/route.js` (+ test), `src/components/settings/TrialProductsCard.jsx` (+ test); modify `src/app/settings/locations/[id]/page.js` (render the card beside the programme board rules card, plain data props only).

**Interfaces — Produces:**
- `parseTrialProducts(settings) → TrialProduct[]` (tolerant read), `TrialProductsSchema` (zod, strict write), `trialProductOptions(db, location) → { platform: 'glofox' | 'un1t_online' | null, options: Array<{ product_id, plan_code: string | null, name, detail, platform_days: number | null }> }` (Glofox: one option per membership and one per plan of it, named from `name_clean` and the plan's name, from `glofox_memberships`; un1t.online: one per `un1t_products` row, with title, price and `expire_credits_in_days`; `null` platform for a studio with no membership platform), `loadTrialProducts(db, locationId) → TrialProduct[]` (throws on a read error).
- `GET /api/locations/[id]/trial-products` → `{ success, data: { platform, products: TrialProduct[], options } }`; `PUT` with `{ products }` → saved list. Refusals: 403 not owner or master, 400 validation, 400 `Those are not this studio's products.` for a platform mismatch or an id not in the options (an id already on the saved list may stay even if it left the catalogue).
- Card copy (exact): heading `Trial products`; helper `Tick the products that are trials at this studio. Anyone who buys one is flagged on the morning sales brief while the trial lasts, however it was sold.`; per ticked row a field `Days` with hint `Leave empty to use the platform's own expiry` and, when the platform has one, `Platform: N days`; a stale entry reads `No longer on the platform` with a `Remove` button; empty catalogue `No products found for this studio yet.`; no platform `This studio has no membership platform connected.`; a note under the list `Trials sold through a trial landing page count without being ticked.`; button `Save trial products`; saved `Saved.`

- [ ] Failing tests: parse tolerance and the strict schema (duplicates, 51 entries, days 0 and 366, wrong platform); the route's gates and refusals; Review Focus 5 on the card; every button has a `type`.
- [ ] Implement on the `pipeline-programmes` pattern. Run the new tests, `npm run check:route-guards`, `check:location-scoping`, `check:select-columns`, `tests/server-to-client-function-props.test.js`.
- [ ] Commit `TRIALPRODUCTS.2 — the Trial products setting and card`.

### Task 3: The brief reads the list

**Files:** modify `src/lib/studio-agents/sales-brief/snapshots.js`, `classify.js`, `constants.js`, their tests and `sales-brief.test-helpers.js`, `src/lib/agent-tools/list-conversion-targets.js` (description), `src/lib/pipeline-card-signals.js` only if the paid-trial name must be selected there (prefer a bounded read of `trial_purchases.product_name` in `snapshots.js`).

**Interfaces — Consumes:** `loadTrialProducts`, `readPlanPurchases`. **Produces:** the ResolvedTrial on each snapshot.

Resolution, per person at one studio (first that applies wins; all are bounded reads for the booked people):
1. **A live purchase of a listed product.** un1t.online: the newest non-refunded `un1t_transactions` row at this studio whose `product_id` is on the list; `kind` paid when the amount paid is above zero, else free; `name` the product's title; start the transaction time. Glofox: the newest non-cancelled `glofox_plan_purchases` row at this studio whose membership (and plan code, when the entry names one) is on the list; `kind` paid; `name` the plan's name, else the membership's clean name. Live means the end is today or later, or the end is unknown and the start is within 60 days.
2. **A paid-trial landing page sale** (as today), now carrying `trial_purchases.product_name` as the name.
3. **The platform's own free trial** (as today: a zero-price one-time un1t.online product, or the Glofox trial status while current), with the product's title as the name at un1t.online and no name at Glofox.
- A person whose trial resolved by rule 1 has `is_member`, `is_member_elsewhere` (for this studio's own plan only) and `is_pack_holder` set false for the classifier, and `lapsed_member` false. Nobody else's membership exclusion changes.
- A listed trial that ended within 60 days: `paid_trial_ended = { name, on }` and `past_trialist: true`, as an ended landing-page trial does today.
- Classifier copy: the trial reason's label is `trial.name` trimmed to 60 characters, else `Paid trial` / `Free trial` by kind (keys `trial_paid` / `trial_free` unchanged); the ended fact is `<name> ended <d Mon>`, else `Trial ended <d Mon>`.
- `unknown_reads` gains `trial_products` (the list) and `glofox_plan_purchases`; either failing leaves rules 2 and 3 working and names the read.

- [ ] Failing tests: Review Focus 1, 2, 3 and 5; a listed un1t.online product with `days` 15 and a platform expiry of 30 ends on day 15; no `days` uses 30; neither is unknown; a listed Glofox plan narrowed by `plan_code` ignores the membership's other plans; names reach the chip; a test that greps `src/lib/studio-agents/sales-brief/*.js` (non-test) for `€` and for a digit followed by ` trial` and finds none; the existing piece 3 tests updated only where the label changed.
- [ ] Implement. `npx vitest run src/lib/studio-agents src/lib/agent-tools tests/agent-tools-guard.test.js tests/agent-door-guard.test.js`; `npm run check:select-columns && npm run check:location-scoping && npm run check:guardrails`.
- [ ] Commit `TRIALPRODUCTS.3 — the sales brief reads the studio's trial products`.

### Task 4: Docs, checks, PR

- [ ] `CLAUDE.md` (one line: a trial is whatever the studio's Trial products list, a paid-trial landing page or the platform's own free trial says; the brief names none), `docs/rules/conventions.md` (the full rule, its guards, and the member override), `docs/rules/integrations.md` (the Glofox purchase record: who writes it, that it is the only dated record of a plan bought), `docs/architecture/INTEGRATIONS.md` (how to flag a trial; rollout: apply 892, merge, tick the products, wait for the next nightly Glofox sync, read the next brief).
- [ ] `git fetch origin main && git merge origin/main`; re-check 892 is free. `npm run build` alone, then the CI mirror once with `nohup`. Do not install `mobile/node_modules` in the worktree.
- [ ] Push `HEAD:trial-products` after checking no PR for the branch is merged; `gh pr create --base main`; changelog entry; push. Do not merge; 892 is applied only on Richard's word, before the deploy.
