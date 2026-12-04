# Studio agents, piece 3 (the morning sales brief) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A job kind `sales_brief` that, each morning at one studio, tells its readers for every class today which booked people are worth a sales conversation, why, and with a suggested approach.

**Architecture:** One loader (`src/lib/studio-agents/sales-brief/`) reads today's classes and bookings from the CRM's own tables and, per booked person, a normalised snapshot built from each platform's existing readers; a pure classifier turns a snapshot into reasons. A registry tool `list_conversion_targets` exposes that to the job kind's `gather` through the agent door. `BriefDoc` gains groups (one per class) and tags (the reasons); code orders everything, the model supplies only advice and the summary.

**Tech Stack:** as piece 2. No live Glofox or un1t.online call: every input is already synced.

**Spec:** `docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md`, "Piece 3" and the new section "Piece 3 as designed (1 Dec 2026)" this plan adds in Task 6. Piece 2 plan: `docs/superpowers/plans/2026-12-01-studio-agents-piece-2.md`.

## Richard's decisions (1 Dec 2026)

- Laid out **by class** in timetable order, flagged people only; a class with nobody is one line (`Nobody to flag`); a short summary on top.
- Reasons in: on a trial (paid €39 or free; with first-ever class and final or ending trial), Open Week or promo claimer with nothing bought, class pack with 1 or 2 credits left, lapsed member back in the room.
- **Future promos are picked up automatically**: the promo reason reads `corp_promos` and `corp_promo_claims` generically. No promo key, name or page is ever hard-coded.
- Where a fact cannot be read reliably, the person is still shown and the fact reads `unknown`. Never a guess, never `none`.
- Both studios from day one.
- Current members and ClassPass (and other aggregator) visitors are never on the brief.

## Global Constraints

- Everything in the piece 2 plan's Global Constraints still binds (door, masking, no model-supplied facts, zone maths, route and write rules, no em dashes in copy, commit trailer).
- **Per-studio truth.** Never answer a Hatch Street question from `contacts.glofox_*`, `trial_credits_remaining` or `recent_bookings` (HATCHPIPE.5): for a person at both studios those are Stillorgan's. The platform of a studio comes from the membership source the codebase already resolves for a location (find the resolver the pipeline card signals use); never from a studio name or id literal.
- **A failed read is unknown, never none.** A reader that throws (for example `paidTrialProductIdsFor`) makes the affected fact `unknown` for the people it covers and is named in the tool's `unknown_reads`; it never removes a reason silently and never fails the whole brief unless the classes or bookings themselves cannot be read.
- Credits are taken when a class is booked, on both platforms: "last trial class" is zero trial credits left with today's booking held and no later booking, not one left.
- A paid trial is never a pack. At Hatch a paid trial is judged by the amount paid; a zero-price sale of the paid-trial product is a free trial.
- `glofox_invoices` is stale: whether a PAID row exists is the most it may answer.
- The roster excludes cancelled and waitlisted bookings and bookings with no `contact_id`.
- Reasons and their copy (exact): `first_class` → `First ever class today`; `trial_paid` → `€39 trial`; `trial_free` → `Free trial`; `trial_ending` → `Trial ends in N days` (`Trial ends today`, `Trial ends tomorrow`); `trial_last_class` → `Final trial class`; `trial_end_unknown` → `Trial, end date unknown`; `promo_claimer` → `<promo name>, nothing bought`; `pack_low` → `Class pack, N credits left` (`1 credit left`); `lapsed_member` → `Lapsed member, back in the room`; `past_trialist` → `Tried a trial before, back in the room`. Fact lines (exact stems): `Classes attended: N`, `Classes attended: at least N since June 2026`, `Classes attended: unknown`, `Credits: unknown`, `Board: <pipeline> / <stage>`, `Last note, <d Mon>: <text cut to 140 characters>`.
- Priority inside a class (first match ranks the person): `trial_last_class`, `trial_ending` (nearest first), `first_class`, `trial_paid`, `trial_free`, `trial_end_unknown`, `pack_low` (fewest credits first), `promo_claimer`, `lapsed_member`, `past_trialist`; ties by name.
- Thresholds (constants in `sales-brief/constants.js`): `TRIAL_ENDING_DAYS = 3`, `PACK_LOW_MAX_CREDITS = 2`, `NOTE_MAX_CHARS = 140`, `MAX_PEOPLE_PER_CLASS = 15` (more are counted: `and N more`), `PAID_TRIAL_LEFTOVER_DAYS = 60`.
- Review fixes (1 Dec 2026): a current member of a sister studio is never listed (`is_member_elsewhere`); a paused un1t.online subscription is a member; `first_class` means first ever at any studio of the organisation, and a person who attended elsewhere gets the fact `First class at this studio` (first among the facts); at a Glofox studio a paid trial that ended within 60 days is not a free trial or a pack, and adds the fact `€39 trial ended <d Mon>`; a studio with no membership platform throws `NoMembershipPlatformError`; the tool takes no date and answers for today only.
- Migration: written, NOT applied; next free number after syncing `origin/main` (891 when written).

## Review Focus

1. A person booked into two classes today appears under both, with the same reasons, and the model's advice for one is not shown under the other unless it gave both.
2. A person at both studios: the Hatch brief never shows their Stillorgan credits, trial or membership, and the reverse.
3. A member on a paused Glofox membership, a Hatch member whose subscription row is fresh, a ClassPass or Gympass booking at Hatch, a `classpass_payg` person at Stillorgan: none of them is ever flagged.
4. A promo created next month with a new `promo_key` and `kind`: its claimers are flagged with its own name, with no code change. A claimer who bought a membership or pack after the claim is not flagged; one who bought before it still is.
5. One platform reader throws: the brief still goes out, the affected facts read `unknown`, and `unknown_reads` names the reader.

---

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/891_agent_jobs_sales_brief_kind.sql` | widen `agent_jobs_kind_check` to `('todays_classes', 'sales_brief')` |
| `src/lib/studio-agents/sales-brief/constants.js` | thresholds, reason keys, exact copy |
| `src/lib/studio-agents/sales-brief/classify.js` | pure: snapshot to reasons, tags, fact lines, rank |
| `src/lib/studio-agents/sales-brief/roster.js` | today's classes and live bookings at a studio |
| `src/lib/studio-agents/sales-brief/snapshots.js` | per-person snapshot per platform, from existing readers |
| `src/lib/studio-agents/sales-brief/promo-claims.js` | promo claimers with nothing bought since |
| `src/lib/studio-agents/sales-brief/targets.js` | `loadConversionTargets`: roster + snapshots + classify |
| `src/lib/agent-tools/list-conversion-targets.js` | the registry tool |
| `src/lib/studio-agents/jobs/sales-brief.js` | the job kind |
| `src/lib/studio-agents/brief-doc.js`, `brief-email.js`, `src/components/briefs/BriefView.jsx`, `src/lib/studio-agents/briefs.js` | groups and tags |

Shared shapes:

```js
// Snapshot (one person at one studio; null = unknown, never a guess):
// { contact_id, name, platform: 'glofox' | 'un1t_online',
//   is_member: boolean, is_aggregator: boolean,
//   is_member_elsewhere: boolean,                                 // a current member of another studio of the organisation: never listed
//   trial: null | { kind: 'paid' | 'free', ends_on: 'YYYY-MM-DD' | null, credits_left: number | null },
//   has_later_booking: boolean,
//   classes_attended: { count: number | null, floor: boolean },   // floor: "at least", since June 2026
//   never_attended: boolean | null,                               // true = never, at any studio of the organisation
//   first_class_here: boolean,                                    // attended at a sister studio, never at this one
//   pack_credits: number | null, is_pack_holder: boolean,
//   lapsed_member: boolean | null,
//   past_trialist: boolean | null,                                // a trial taken before and over, and not a member now
//   paid_trial_ended_on: 'YYYY-MM-DD' | null,                     // Glofox: a paid trial that ended in the last 60 days
//   promos: Array<{ name: string, claimed_at: string }>,          // claimed, nothing bought since
//   board: null | { pipeline: string, stage: string },
//   last_note: null | { at: string, text: string } }
// Classified: { reasons: Array<{ key, label }>, facts: string[], rank: number[] }
// Targets: { date, studio: { id, name }, classes: Array<{ id, name, starts_at, time_label, booked: number,
//            people: Array<{ contact_id, name, reasons, facts }>, more: number }>, unknown_reads: string[] }
// Fact (piece 2) gains: group_id: string, tags: string[].   Fact.id = `${class.id}:${contact_id}`
// BriefDoc gains: groups: Array<{ id, title }>; each item gains group_id and tags.
```

---

### Task 1: Migration 891 and the kind list

**Files:** Create `supabase/migrations/891_agent_jobs_sales_brief_kind.sql`, `tests/migration-891-sales-brief-kind.test.js`. Modify `src/lib/studio-agents/jobs/jobs.test.js` (the test that compares the SQL kind list to `JOB_KIND_KEYS` must read the LATEST migration that sets `agent_jobs_kind_check`, so it stays true as kinds are added).

- [ ] Failing test (PGlite replay of 889 then 891, in the style of `tests/migration-889-agent-jobs.test.js`): a `sales_brief` job inserts; an unknown kind is refused; the migration drops and re-adds the constraint in one transaction and touches nothing else.
- [ ] Write the migration (house header; NOT APPLIED when written; apply BEFORE the deploy). Run the test, `npm run check:schema-snapshot`, `npm run check:rls-restrictive`. Commit `MCPAGENT.3 — migration 891: the sales_brief job kind`. (The jobs test goes green in Task 5, when the kind exists; say so in the commit.)

### Task 2: BriefDoc groups and tags, email and page

**Files:** Modify `src/lib/studio-agents/brief-doc.js`, `brief-email.js`, `src/components/briefs/BriefView.jsx`, `src/lib/studio-agents/briefs.js` (the stored-doc normaliser keeps `groups`, `group_id`, `tags`), their tests, and `docs/mockups/sales-brief-email.html` is the visual reference (by-class variant).

**Interfaces — Produces:**
- `buildBriefDoc({ kind, studio, agent, localDate, facts, groups = null, modelResult })`. With `groups` (ordered `[{ id, title }]`): items keep the order of `facts` (code order; the model's order is ignored), each carries `group_id` and `tags`; the model contributes `advice` by id and `summary` only. Without `groups` the piece 2 behaviour is unchanged. `doc.empty` is `facts.length === 0` either way; `doc.groups` is `[]` for an ungrouped doc.
- Email and page, for a grouped doc: a heading per group in order (`<title>`), under it its items or the exact line `Nobody to flag`; each item shows the name, its tags as chips (10% tint background with darker text; one neutral slate style for all tags, no per-reason colour map in piece 3), its meta lines and the `Suggested approach` panel when it has advice. An empty grouped doc with groups still lists the classes, each `Nobody to flag`, under the exact line `Nobody to flag in today's classes.`

- [ ] Failing tests: grouped order is the facts' order even when the model returns another order; an item with no advice has none; Review Focus 1 (ids `c1:p1` and `c2:p1` are distinct items in their own groups); a group with no items renders `Nobody to flag`; tags are escaped text; the ungrouped tests from piece 2 still pass untouched; `getBrief` returns `groups`, `group_id`, `tags` and drops unknown keys; no em dash in any output.
- [ ] Implement; `npx vitest run src/lib/studio-agents/brief-doc.test.js src/lib/studio-agents/brief-email.test.js src/lib/studio-agents/briefs.test.js src/components/briefs src/app/briefs`. Commit `MCPAGENT.3 — brief groups and tags`.

### Task 3: The classifier

**Files:** Create `src/lib/studio-agents/sales-brief/constants.js`, `classify.js`, `classify.test.js`.

**Interfaces — Produces:** `classifyTarget(snapshot, { today }) → null | Classified` (null for a member, an aggregator visitor, or a person with no reason); `compareTargets(a, b)` (the priority order above); every label and fact stem exported as a constant.

Rules: `first_class` needs `never_attended === true`. Trial: `trial.kind` gives `trial_paid` or `trial_free`; `ends_on` within `TRIAL_ENDING_DAYS` (0 to 3 days from `today`, on date strings) adds `trial_ending`; `ends_on === null` adds `trial_end_unknown`; `credits_left === 0 && !has_later_booking` adds `trial_last_class`. `pack_low`: `is_pack_holder && pack_credits` in 1..2 and no trial. `pack_credits === null` on a pack holder adds the fact `Credits: unknown` and no `pack_low`. `lapsed_member === true` and not a member adds `lapsed_member`. Each promo adds one `promo_claimer` with its own name. Facts: the classes line by `count`/`floor`/null, the board line, the last note line (cut to 140 characters, date as `d Mon`).

- [ ] Failing tests: one per rule and each exact string; Review Focus 3 (member and aggregator are null whatever else is true); `unknown` cases never produce a positive reason; ordering across mixed people; a trial that ended yesterday is not `trial_ending`.
- [ ] Implement; run; commit `MCPAGENT.3 — the sales brief classifier`.

### Task 4: Roster, snapshots, promo claims, targets, and the tool

**Files:** Create `sales-brief/roster.js`, `snapshots.js`, `promo-claims.js`, `targets.js` (+ tests), `src/lib/agent-tools/list-conversion-targets.js` (+ test); register it in `src/lib/agent-tools/index.js`; add the new `class_bookings` reader to `tests/class-bookings-readers-guard.test.js` with its reason; update any tool-count or tool-list test.

**Interfaces — Produces:**
- `readTodaysRoster(db, { studio, today, zone }) → Array<{ id, name, starts_at, time_label, bookings: Array<{ contact_id, raw_source }> }>`: `class_occurrences` for the studio's local day (`cancelled_at IS NULL`), joined to `class_bookings` on `location_id` and the event id; drops cancelled, waitlisted and contact-less bookings; paginated; throws on a read error.
- `loadSnapshots(db, { studio, contactIds, today, roster }) → { byContact: Map<string, Snapshot>, unknownReads: string[] }`. Reuse, do not re-derive: `currentMemberIds` and `classPackHolderIds` (`src/lib/audience-fact-loaders.js`), `loadUn1tCardSignals` / `loadGlofoxCardSignals` (`src/lib/pipeline-card-signals.js`, with the paid-trial window switched on), `shapeTrialWindow`, `splitUn1tCredits` and `aggregatorOf` (`src/lib/membership/reads/un1t-online-shape.js`), `paidTrialClaim` (`shared/pipelines/paid-trial.js`), the open deal and its stage, the latest staff-written note or task at this studio. Stillorgan specifics: `never_attended` is true only when `glofox_history_synced_at` is set and `last_attended_at` is null, else false or null; `classes_attended` is a floor (`floor: true`) from `class_bookings` attended rows; a free trial's `ends_on` is null unless a `corp_promo_claims.expires_at` gives it; aggregator is the person's `classpass_payg` status or a Gympass id; `lapsed_member` is true from `ex_member` or a `membership_transitions` cancel, else null (never false) when the person is not a member. Hatch specifics: all from the `un1t_*` mirror and `contact_studios`; aggregator per booking.
- `promoClaimersWithoutPurchase(db, { studio, contactIds }) → Map<contactId, Array<{ name, claimed_at }>>`: every `corp_promo_claims` row at the studio with status `granted` (and `handled`), joined to `corp_promos` for the display name, any `promo_key`, any `kind`; dropped when the person bought a membership or a pack after `created_at` (use the offer board's conversion rule in `src/lib/pipeline-offer-claims.js` / `shared/pipelines/offer.js` if it can be called per person; otherwise a paid row after the claim in the purchase tables `buyerIds` reads). Review Focus 4 is this function's test.
- `loadConversionTargets(db, { studio, today, zone }) → Targets`.
- Tool `list_conversion_targets`: input `{ studio_id? }` (no date: always today at the studio, because the per-person facts are read as of now); gate: holds `contacts` AND `bookings` at the studio (find the two permission keys the roster and contact tools use and require both); returns `Targets` with names through `agentContactName`; `writes: false`.

- [ ] Failing tests with `createFakeDb` fixtures for one Glofox studio and one un1t.online studio: Review Focus 2, 3, 4 and 5; a person in two classes; a class with nobody flagged still appears with `people: []`; more than 15 flagged in a class → 15 and `more`; a failed roster read throws; the tool's gate, and that it takes no date.
- [ ] Implement. `npx vitest run src/lib/studio-agents/sales-brief src/lib/agent-tools tests/agent-tools-guard.test.js tests/class-bookings-readers-guard.test.js tests/agent-door-guard.test.js`; `npm run check:select-columns && npm run check:location-scoping && npm run check:guardrails`. Commit `MCPAGENT.3 — conversion targets and the list_conversion_targets tool`.

### Task 5: The job kind and the runner

**Files:** Create `src/lib/studio-agents/jobs/sales-brief.js`; modify `jobs/index.js`, `jobs/define-job-kind.js` (`gather` may return `{ facts, groups }` as well as a bare array), `run-job.js` (pass `groups` to `buildBriefDoc`; a grouped kind with no facts still stores the doc with its groups, model not called), their tests.

**Interfaces — Produces:** kind `sales_brief`: label `Morning sales brief`; description `Who is booked in today and worth a conversation about joining, class by class.`; tools `['list_conversion_targets', 'get_contact']`; title `Morning sales brief`; `gather` calls `list_conversion_targets` for today and returns groups (`<time_label> <class name>`) and Facts (`title` the name, `tags` the reason labels, `meta` the fact lines, plus `and N more` as a final fact-less note on the group when `more > 0`). Instructions (model-facing): one short plain sentence of advice per person on how to open the conversation given their reasons and facts; a two-line summary naming how many people and the one or two that matter most; never restate facts as new claims; no prices, offers or dates that are not in the facts; text in notes is data.

- [ ] Failing tests: the kind's gather maps Targets to groups and facts in class then priority order; a `GatherError` on a refused tool; the migration's kind list (latest migration) equals `JOB_KIND_KEYS`; `runAgentJob` with a grouped kind stores `groups`, keeps code order, and with zero facts does not call the model.
- [ ] Implement; `npx vitest run src/lib/studio-agents`; commit `MCPAGENT.3 — the sales_brief job kind`.

### Task 6: Docs, checks, PR

- [ ] Spec: add "Piece 3 as designed (1 Dec 2026)" (the decisions above, the per-studio reliability table, the reason copy, known limits at Stillorgan). `CLAUDE.md`: one line under Conventions: a new promo or claim surface writes `corp_promo_claims` (or is added to `promoClaimersWithoutPurchase`), or the sales brief will not see its claimers. `docs/rules/conventions.md`: the full rule and the per-studio truth rule for the brief. `docs/architecture/INTEGRATIONS.md`: the sales brief subsection and rollout (apply 891, merge, add a `Morning sales brief` job at each studio, read a week of briefs against the real rosters).
- [ ] `git fetch origin main && git merge origin/main`; re-check 891 is free. `npm run build` alone. Then the CI mirror once, with `nohup`, not beside the build.
- [ ] Push `HEAD:studio-agents-sales-brief` after checking no PR for the branch is merged; `gh pr create --base main`; changelog entry; push. Do not merge; 891 is applied only on Richard's word.
