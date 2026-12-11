# Retention radar, phases 1 and 2 (the member record and the replay) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every recurring member at each studio has one row per day saying how they stand, the history is rebuilt back to August, and a replay report says which warning signs really came before a member left.

**Architecture:** Each membership platform's adapter on the read seam answers "who is a member today and on what terms" in one shape. Shared code adds attendance from `class_bookings`, folds linked accounts into one person, and a daily cron writes `member_days`, `member_day_runs` and `member_changes`. A backfill script rebuilds past days from `membership_transitions`, and a replay script applies the candidate signals to every past Monday and writes a counts-only report.

**Tech Stack:** Next.js 16 route handlers, Supabase (project `iyvtbjjxdggiadzwwvdj`, service role), vitest with `createFakeDb` (`tests/helpers/fake-db.js`), Node scripts in `scripts/`.

**Spec:** `docs/superpowers/specs/2026-12-11-retention-radar-design.md` (RETAIN.1), sections "The member record", "History and the replay" and "Signals". Read it first: this plan argues from it.

## Scope

This plan covers the spec's phases 1 and 2 only. Phase 2 ends with a report Richard reads and thresholds he agrees. The list (phases 3 and 4), the moves (5 and 6) and the brief (7) each get a plan of their own after that, because they depend on those thresholds. Phase 0 (four small stop-gaps) is separate work.

Nothing a staff member sees changes in this plan, with one exception: Task 9 changes how the weekly business brief counts members (spec call 10).

## Pull requests

| PR | Key | Tasks | Migration |
|---|---|---|---|
| 1 | RETAIN.1 | 1 | 911 |
| 2 | RETAIN.2 | 2 to 8 | 912, 913 |
| 3 | RETAIN.3 | 9 | none |
| 4 | RETAIN.4 | 10 | none |
| 5 | RETAIN.5 | 11, 12 | none |

Migration numbers assume 910 is still the newest; take the next free numbers if not.

## Richard's decisions (11 Dec 2026)

- Retention only: money-chasing and win-back leave the radar.
- The design is approved as written, including its 13 calls.

## Global Constraints

- Every change branches off a fresh `origin/main`. Each PR adds `docs/changelog/entries/<PR>.md` (one table row) after `gh pr create`. Run the CI mirror in `CLAUDE.md` before pushing, and `npm run build` for PR 2 (it adds a route).
- Commits read `RETAIN.N — summary` and end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- A migration is applied to live with Supabase MCP before its code deploys, then the security advisor is run, then the schema snapshot and types are refreshed (`docs/rules/build-and-ship.md`). `createFakeDb` checks names against `supabase/schema/snapshot.json`, so tests on a new table fail until that refresh. **Applying a migration, running a script with `--apply` against live, and merging a PR each need Richard's word in that session.**
- The repository is public: no real name, email or phone number in code, tests, docs, commits or PR text. Fixtures use made-up ids and `example.test`. Reports and logs carry counts and ids only.
- Unknown is never zero. A count that could not be read is `null` with its column name in the row's `unknown` array. A date that is `null` and not named in `unknown` means "none". A failed adapter read writes no rows for that day.
- Every query is scoped to one `location_id`. A Glofox studio's members are found through `currentMemberIds(db, locationId, 'here')` (`src/lib/audience-fact-loaders.js`), never `contacts.location_id`.
- A day is the studio's calendar day: zone maths only through `@/lib/location-time` (`zoneOfLocation`, `dayStrIn`, `dayRangeMsIn`), never a zone literal in `src/`. Tests take the zone from `DEFAULT_TZ`.
- Every list read pages with `selectAll` / `selectAllByKeys` (`src/lib/select-all.js`) and an `.order()`. Every write destructures `error` or goes through `checkedWrite`.
- The un1t.online reader asks `freshCutoff` for which subscription rows are current and never joins `un1t_clients` into a list.
- The three new tables are service-role only: RLS on, `revoke all ... from anon, authenticated`, no policy. No new permission key.
- No-show rule: at Glofox a past `BOOKED` row not attended; at un1t.online only `NO_SHOW`.
- Fixed values from the spec: Glofox booking history starts `2026-06-16` and un1t.online's `2026-09-28`; Glofox no-shows are clean from `2026-09-01`; Glofox backfill starts `2026-08-01` and Hatch Street's `2026-10-16`; the cross-check trips at a difference of 2 or more on a counter refreshed in the last two days.

## Review Focus

1. **A day whose adapter read fails.** Expected: a `failed` run row, no rows for that day, earlier days untouched, and no `left` change for anyone. Pinned in Task 7.
2. **One person with two linked accounts, training under the one that is not the member.** Expected: one row, attendance counted from both, not `absent`. Pinned in Tasks 4 and 7.
3. **A member whose home studio is the sister studio, and a sister studio's member who is merely on this studio's list.** Expected: the first holds a row here, the second does not. Pinned in Task 5.
4. **A window that reaches before the history, or a Glofox no-show window before 1 Sep 2026.** Expected: `null` and named in `unknown`, never 0, and no signal fires on it. Pinned in Tasks 3 and 11.
5. **The same day written twice, or a member missing for one day only.** Expected: the same rows, no duplicate changes, and neither a `left` nor a `joined`. Pinned in Tasks 7 and 8.

---

### Task 1: The Glofox contract end date (RETAIN.1)

Glofox says in every membership event when a live membership is due to end (`Payload.contract.end_date`). Nothing stores it, and the events are purged after 90 days.

**Files:**
- Create: `supabase/migrations/911_plan_purchase_contract_end.sql`
- Modify: `src/lib/glofox-plan-purchases.js` (`webhookPurchase`, `planPurchaseFromMember`, `toRow`, `mergeBatch`, `PLAN_PURCHASE_COLUMNS`)
- Create: `scripts/fill-plan-purchase-contract-end.mjs`
- Test: `src/lib/glofox-plan-purchases.test.js` (extend)

**Interfaces:**
- Produces: columns `glofox_plan_purchases.contract_end_at timestamptz` and `contract_end_seen_at timestamptz`. `contract_end_seen_at` null means no event has ever been read for this membership (unknown); set with `contract_end_at` null means Glofox said there is no end date.
- Produces: record fields `contract_end_at` (ISO or null) and `contract_end_known` (boolean) on rows passed to `recordPlanPurchases`.

- [ ] **Step 1: Write the failing parser tests**

```js
const hook = (contract) => ({ ...HOOK, Payload: { ...HOOK.Payload, ...(contract === undefined ? {} : { contract }) } })

it('reads the contract end date from a membership event', () => {
  const row = planPurchaseFromWebhook(hook({ end_date: '2027-01-14T00:00:00Z', start_date: '2026-10-14T00:00:00Z' }), { locationId: LOC })
  expect(row.contract_end_at).toBe('2027-01-14T00:00:00.000Z')
  expect(row.contract_end_known).toBe(true)
})
it('says "no end date" when the event carries a contract with none', () => {
  for (const end_date of [null, '']) {
    expect(planPurchaseFromWebhook(hook({ end_date }), { locationId: LOC })).toMatchObject({ contract_end_at: null, contract_end_known: true })
  }
})
it('says nothing when the event has no contract object or a date outside 2000 to 2100', () => {
  expect(planPurchaseFromWebhook(hook(), { locationId: LOC }).contract_end_known).toBe(false)
  expect(planPurchaseFromWebhook(hook({ end_date: '9999-12-31T00:00:00Z' }), { locationId: LOC }).contract_end_known).toBe(false)
})
it('a member read says nothing about the contract', () => {
  expect(planPurchaseFromMember(MEMBER, { locationId: LOC }).contract_end_known).toBe(false)
})
```

`HOOK`, `MEMBER` and `LOC` are the file's existing fixtures. Its existing `toEqual` assertions on whole rows gain the two new fields.

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lib/glofox-plan-purchases.test.js`
Expected: FAIL, `contract_end_at` undefined.

- [ ] **Step 3: Change the parsers and the batch helpers**

`webhookPurchase` adds the two fields with the file's own date reader (`isoText`), `planPurchaseFromMember` adds `contract_end_known: false`. `toRow` passes both through. `mergeBatch` (two records for one instance in a batch): the later record that has `contract_end_known: true` wins both fields. Add both columns to `PLAN_PURCHASE_COLUMNS`.

- [ ] **Step 4: Write migration 911**

Add the two nullable columns. Replace `record_glofox_plan_purchases(p_rows jsonb)` by copying mig 892's body and changing only this: the record gains `contract_end_at timestamptz, contract_end_known boolean`; when `contract_end_known` is true the row's `contract_end_at` becomes the record's value (null included) and `contract_end_seen_at` becomes `now()`; otherwise both keep their stored values. Keep the function's grants and comment, and say in the header that the table stays service-role only and needs no `merge_contacts` fold (no unique index holds `contact_id`).

- [ ] **Step 5: Apply to live and prove the merge rule, rolled back**

With Richard's word, apply 911. Then run through Supabase MCP `execute_sql` a `DO` block that calls the function three times for a made-up instance `retain-test-1` at Stillorgan (`a0000000-0000-0000-0000-000000000001`): known with a date, then not known, then known with null. After each, `ASSERT` the two columns: date and seen; unchanged; null and still seen. End with `RAISE EXCEPTION 'rollback: assertions passed'`.
Expected: the error text is exactly that message, and `select count(*) from glofox_plan_purchases where user_membership_id = 'retain-test-1'` answers 0.

Run the security advisor, refresh the snapshot and types, then `npm run check:schema-snapshot && npm run check:types && npm run check:rpc-names`.
Expected: all pass.

- [ ] **Step 6: Write the fill script**

`scripts/fill-plan-purchase-contract-end.mjs`, in the shape of `scripts/backfill-sequence-step-markers.mjs` (dry run by default, `--apply` writes). It pages `glofox_webhook_events` by `id` for the three `MEMBERSHIP_*` types, resolves each event's studio with `readGlofoxCredentialsByBranchId(db, branch_id)` (the webhook route's own resolver), builds the row with `planPurchaseFromWebhook(payload, { locationId })` and writes with `recordPlanPurchases`. It prints counts only: events read, rows with an end date, rows with none, skipped (no studio, unparseable).

- [ ] **Step 7: Dry run, then apply with Richard's word**

Run: `node scripts/fill-plan-purchase-contract-end.mjs`
Expected: about 80 to 100 events read and at least 1 with an end date on a live membership (the spec saw 83 and 1 on 11 Dec).
After `--apply`: `select count(*) filter (where contract_end_seen_at is not null) from glofox_plan_purchases` matches the script's written count.

- [ ] **Step 8: Run the tests and commit**

Run: `npx vitest run src/lib/glofox-plan-purchases.test.js`
Expected: PASS.

```bash
git add supabase/migrations/911_plan_purchase_contract_end.sql src/lib/glofox-plan-purchases.js src/lib/glofox-plan-purchases.test.js scripts/fill-plan-purchase-contract-end.mjs supabase/schema
git commit -m "RETAIN.1 — keep the date Glofox says a membership ends"
```

---

### Task 2: The three tables (RETAIN.2)

**Files:**
- Create: `supabase/migrations/912_member_days.sql`

**Interfaces:**
- Produces the tables below. Later tasks name these columns exactly.

- [ ] **Step 1: Write migration 912**

```sql
create table if not exists public.member_days (
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  day date not null,
  platform text not null check (platform in ('glofox', 'un1t_online')),
  standing text not null check (standing in ('active', 'paused', 'behind')),
  leaving_on date,
  cancel_requested_on date,
  plan_name text,
  monthly_value_cents integer,
  cycle_months numeric,
  period_end date,
  member_since date,
  member_since_exact boolean not null default false,
  last_attended_on date,
  attended_7d integer,
  attended_30d integer,
  attended_prev_30d integer,
  attended_90d integer,
  noshow_30d integer,
  next_booking_on date,
  unknown text[] not null default '{}',
  backfilled boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (location_id, contact_id, day)
);
create index if not exists idx_member_days_location_day on public.member_days (location_id, day);

create table if not exists public.member_day_runs (
  location_id uuid not null references public.locations(id) on delete cascade,
  day date not null,
  status text not null check (status in ('ok', 'failed')),
  members integer,
  with_unknown integer,
  unrecognised integer,
  backfilled boolean not null default false,
  error text,
  ran_at timestamptz not null default now(),
  primary key (location_id, day)
);

create table if not exists public.member_changes (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  occurred_on date not null,
  kind text not null check (kind in ('joined', 'left', 'paused', 'resumed', 'behind', 'cleared', 'notice_given', 'notice_withdrawn')),
  run_day date not null,
  created_at timestamptz not null default now(),
  unique (location_id, contact_id, occurred_on, kind)
);
create index if not exists idx_member_changes_location_kind on public.member_changes (location_id, kind, occurred_on);
```

Then, for each table: `enable row level security`, `revoke all ... from anon, authenticated`, and a `comment on table`. The header says, as mig 882 does: `contact_id` is a plain foreign key with no freezing trigger, so `merge_contacts`' dedupe pass and re-point handle all three and no `c_folded` entry is needed. `error` holds a short fixed phrase, never a person.

- [ ] **Step 2: Apply, check, refresh**

With Richard's word, apply 912. Run the security advisor.
Expected: no new finding for the three tables.
Refresh the snapshot and types, then run `npm run check:schema-snapshot && npm run check:types && npm run check:rls-restrictive && npm run check:bundle-sql`.
Expected: all pass.

- [ ] **Step 3: Prove a contact merge still works, rolled back**

In one `DO` block through `execute_sql`: insert two made-up contacts at Stillorgan, give each a `member_days` row for the same day and the loser a second day, call `merge_contacts` as its other callers do, `ASSERT` the survivor holds both days and the loser none, then `RAISE EXCEPTION 'rollback: merge ok'`.
Expected: that message.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/912_member_days.sql supabase/schema
git commit -m "RETAIN.2 — tables for the daily member record"
```

---

### Task 3: Attendance facts from bookings

**Files:**
- Create: `src/lib/retention/attendance-facts.js`
- Test: `src/lib/retention/attendance-facts.test.js`

**Interfaces:**
- Produces:

```js
export const BOOKING_HISTORY_START = Object.freeze({ glofox: '2026-06-16', un1t_online: '2026-09-28' })
export const GLOFOX_NOSHOW_CLEAN_FROM = '2026-09-01'
export const ATTENDANCE_COUNTS = Object.freeze(['attended_7d', 'attended_30d', 'attended_prev_30d', 'attended_90d'])

/** @param {Array<{ starts_at: string, status: string, attended: boolean }>} bookings  one person's, at one studio
 *  @returns {{ last_attended_on, attended_7d, attended_30d, attended_prev_30d, attended_90d, noshow_30d, next_booking_on, unknown: string[] }} */
export function attendanceFacts(bookings, { day, zone, platform, upcomingKnown = true })

/** Nulls the four attended counts (and names them in unknown) when a fresh platform counter disagrees by 2 or more. */
export function crossCheck(facts, { ownAttended30d, platformAttended30d, platformCounterAt, dayStartMs })

/** class_bookings rows for these contacts at the studio, from 365 days before `day` to 60 days after. Throws on a failed read. */
export async function loadBookings(db, locationId, contactIds, { day, zone })
// → Map<contact_id, Array<{ starts_at, status, attended }>>
```

Windows are whole studio days that end at the start of `day` (the day itself is not in them): 7, 30, the 30 before that, and 90. `next_booking_on` is the earliest `BOOKED` row starting on or after `day`. `last_attended_on` is the latest attended class before `day`.

- [ ] **Step 1: Write the failing tests**

```js
const opts = { day: '2026-12-11', zone: DEFAULT_TZ, platform: 'glofox' }
const at = (iso, o = {}) => ({ starts_at: iso, status: 'BOOKED', attended: true, ...o })

it('counts each window up to, not including, the day', () => {
  const f = attendanceFacts([at('2026-12-10T19:00:00Z'), at('2026-12-11T07:00:00Z'), at('2026-11-20T19:00:00Z'), at('2026-10-20T19:00:00Z')], opts)
  expect(f).toMatchObject({ attended_7d: 1, attended_30d: 2, attended_prev_30d: 1, attended_90d: 3, last_attended_on: '2026-12-10', unknown: [] })
})
it('a class just after the studio\'s midnight belongs to the new studio day', () => {
  const late = [at('2026-06-30T23:30:00Z')] // 00:30 on 1 July in the studio's zone; still 30 June in UTC
  expect(attendanceFacts(late, { ...opts, day: '2026-07-01' }).attended_7d).toBe(0) // the day itself is not in the window
  expect(attendanceFacts(late, { ...opts, day: '2026-07-02' })).toMatchObject({ attended_7d: 1, last_attended_on: '2026-07-01' })
})
it('a Glofox no-show is a past booked class not attended; a cancelled one is not', () => {
  const f = attendanceFacts([at('2026-12-01T19:00:00Z', { attended: false }), at('2026-12-02T19:00:00Z', { attended: false, status: 'CANCELLED' })], opts)
  expect(f.noshow_30d).toBe(1)
})
it('at un1t.online only NO_SHOW counts, and a past BOOKED row is undecided', () => {
  const rows = [at('2026-12-01T19:00:00Z', { attended: false, status: 'NO_SHOW' }), at('2026-12-02T19:00:00Z', { attended: false })]
  expect(attendanceFacts(rows, { ...opts, platform: 'un1t_online' }).noshow_30d).toBe(1)
})
it('a Glofox no-show window that starts before 1 Sep 2026 is unknown, not zero', () => {
  const f = attendanceFacts([], { ...opts, day: '2026-09-20' })
  expect(f.noshow_30d).toBeNull()
  expect(f.unknown).toContain('noshow_30d')
})
it('a window that reaches before the booking history is unknown', () => {
  const f = attendanceFacts([], { ...opts, day: '2026-08-01' }) // 60 days back is 2 June, before 16 June
  expect(f.attended_30d).toBe(0)
  expect(f.attended_prev_30d).toBeNull()
  expect(f.unknown).toEqual(expect.arrayContaining(['attended_prev_30d', 'attended_90d']))
})
it('the next booking is the earliest booked class on or after the day; none is null and not unknown', () => {
  expect(attendanceFacts([at('2026-12-13T09:00:00Z', { attended: false })], opts).next_booking_on).toBe('2026-12-13')
  expect(attendanceFacts([], opts)).toMatchObject({ next_booking_on: null, last_attended_on: null, unknown: [] })
})
it('upcomingKnown false names next_booking_on as unknown (a rebuilt past day)', () => {
  expect(attendanceFacts([], { ...opts, upcomingKnown: false }).unknown).toContain('next_booking_on')
})
it('the cross-check nulls the counts when a fresh counter is off by two', () => {
  const dayStartMs = Date.parse('2026-12-11T00:00:00Z')
  const base = { attended_7d: 1, attended_30d: 5, attended_prev_30d: 4, attended_90d: 12, unknown: [] }
  const off = crossCheck(base, { ownAttended30d: 5, platformAttended30d: 8, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs })
  expect(off.attended_30d).toBeNull()
  expect(off.unknown).toEqual(expect.arrayContaining(ATTENDANCE_COUNTS))
  expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: 6, platformCounterAt: '2026-12-10T04:00:00Z', dayStartMs }).attended_30d).toBe(5)
  expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: 9, platformCounterAt: '2026-12-01T04:00:00Z', dayStartMs }).attended_30d).toBe(5) // stale counter: not compared
  expect(crossCheck(base, { ownAttended30d: 5, platformAttended30d: null, platformCounterAt: null, dayStartMs }).attended_30d).toBe(5)
})
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/attendance-facts.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the three functions**

`loadBookings` reads `class_bookings` columns `contact_id, starts_at, status, attended` with `selectAllByKeys` on `contact_id`, filtered by `location_id` and the time range, ordered by `id`.

- [ ] **Step 4: Run and commit**

Run: `npx vitest run src/lib/retention/attendance-facts.test.js`
Expected: PASS.

```bash
git add src/lib/retention/attendance-facts.js src/lib/retention/attendance-facts.test.js
git commit -m "RETAIN.2 — attendance facts for a member on a day"
```

---

### Task 4: One row per person

**Files:**
- Create: `src/lib/retention/person-rollup.js`
- Test: `src/lib/retention/person-rollup.test.js`

**Interfaces:**
- Consumes: `MemberBase` rows (defined here, produced by Tasks 5 and 6):

```js
/** @typedef {object} MemberBase
 * @property {string} contact_id
 * @property {'active'|'paused'|'behind'} standing
 * @property {string|null} leaving_on        'YYYY-MM-DD'
 * @property {string|null} plan_name
 * @property {number|null} monthly_value_cents
 * @property {number|null} cycle_months
 * @property {string|null} period_end        'YYYY-MM-DD'
 * @property {string|null} member_since      the platform's own start day, else null
 * @property {number|null} platform_attended_30d
 * @property {string|null} platform_counter_at  ISO
 * @property {string|null} person_group_id
 * @property {string[]} unknown */
```

- Produces:

```js
/** contacts.person_group_id for every contact in these groups, and each group's primary. Throws on a failed read. */
export async function loadPersonGroups(db, groupIds)
// → Map<groupId, { primary_contact_id: string|null, contact_ids: string[] }>

/** One row per person. Each result is a MemberBase plus attendance_contact_ids (itself and every linked contact). */
export function rollUpPeople(bases, groups)
```

Rule: bases that share a `person_group_id` become one. It is keyed on the group's primary contact when the primary is one of them; otherwise on the best of them by standing (`active`, then `behind`, then `paused`), then higher `monthly_value_cents`, then lower `contact_id`. Its facts are that winner's. A base with no group passes through with `attendance_contact_ids: [contact_id]`.

- [ ] **Step 1: Write the failing tests**

```js
const base = (id, o = {}) => ({ contact_id: id, standing: 'active', monthly_value_cents: 9900, person_group_id: null, unknown: [], ...o })
const groups = new Map([['g1', { primary_contact_id: 'c1', contact_ids: ['c1', 'c2', 'c3'] }]])

it('two member accounts of one person make one row on the primary', () => {
  const out = rollUpPeople([base('c2', { person_group_id: 'g1' }), base('c1', { person_group_id: 'g1', standing: 'paused' })], groups)
  expect(out).toHaveLength(1)
  expect(out[0]).toMatchObject({ contact_id: 'c1', standing: 'paused' })
  expect(out[0].attendance_contact_ids.sort()).toEqual(['c1', 'c2', 'c3'])
})
it('when the primary is not a member, the member account keeps the row and still counts the linked accounts', () => {
  const out = rollUpPeople([base('c2', { person_group_id: 'g1' })], groups)
  expect(out[0].contact_id).toBe('c2')
  expect(out[0].attendance_contact_ids.sort()).toEqual(['c1', 'c2', 'c3'])
})
it('with no primary among them, active beats behind beats paused', () => {
  const g = new Map([['g2', { primary_contact_id: null, contact_ids: ['c5', 'c6'] }]])
  expect(rollUpPeople([base('c5', { person_group_id: 'g2', standing: 'behind' }), base('c6', { person_group_id: 'g2' })], g)[0].contact_id).toBe('c6')
})
it('an unlinked member passes through', () => {
  expect(rollUpPeople([base('c9')], new Map())[0].attendance_contact_ids).toEqual(['c9'])
})
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/person-rollup.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

`loadPersonGroups` reads `person_groups (id, primary_contact_id)` and `contacts (id, person_group_id)` by group id with `selectAllByKeys`, as `applyPersonRollup` in `src/lib/churn-radar-data.js` does.

- [ ] **Step 4: Run and commit**

Run: `npx vitest run src/lib/retention/person-rollup.test.js`
Expected: PASS.

```bash
git add src/lib/retention/person-rollup.js src/lib/retention/person-rollup.test.js
git commit -m "RETAIN.2 — linked accounts make one member row"
```

---

### Task 5: The Glofox adapter read

**Files:**
- Create: `src/lib/membership/billing-interval.js` (move `intervalMonths` out of `src/lib/churn-radar.js`, which then imports it)
- Create: `src/lib/membership/reads/glofox-member-days.js`
- Modify: `src/lib/membership/reads/glofox.js` (add `memberDayRows`), `src/lib/membership/reads/index.js` (`READ_KEYS` gains `'memberDayRows'`)
- Test: `src/lib/membership/reads/glofox-member-days.test.js`; extend `src/lib/membership/reads/index.test.js` and `glofox.test.js` for the new key

**Interfaces:**
- Consumes: `currentMemberIds(db, locationId, 'here')`; `loadTrialProducts(db, locationId)` (`src/lib/trial-products.js`); `glofox_plan_purchases.contract_end_at`, `contract_end_seen_at` (Task 1).
- Produces:

```js
export function intervalMonths(interval)            // '3 months' → 3, '1 year' → 12, unreadable → null
export const GLOFOX_STANDING = Object.freeze({ active: 'active', paused: 'paused', locked: 'behind' })
/** @returns {Promise<{ rows: MemberBase[], unrecognised: number }>}  Throws on any failed read. */
export async function glofoxMemberDayRows(db, locationId, { day, zone })
```

Where each fact comes from, per contact:

| Field | Source |
|---|---|
| who | `currentMemberIds` ids, then contacts with status `member` or `credit_member`, type `time`, and a state in `GLOFOX_STANDING`. Any other state on such a contact adds 1 to `unrecognised` and gives no row. |
| not a trial | `loadTrialProducts(db, locationId)` entries for platform `glofox`. A member whose purchase row (below) has `glofox_membership_id` equal to an entry's `product_id`, and the entry's `plan_code` when it has one, holds no row. A member with no purchase row is not judged a trial. |
| `leaving_on` | `glofox_plan_purchases` matched on `(location_id, user_membership_id = contacts.glofox_user_membership_id)`: the studio day of `contract_end_at`. No row, or `contract_end_seen_at` null: null and `'leaving_on'` in `unknown`. |
| `plan_name` | `glofox_membership_plan` |
| `cycle_months` | `intervalMonths(glofox_billing_interval)` |
| `monthly_value_cents` | `glofox_membership_price_cents / cycle_months`, rounded; null if either is unknown |
| `period_end` | the studio day of `glofox_membership_expiry`. (The spec names the event's `cycle.next_payment_date`; the contact's stored expiry is the same date and covers all 202 members where events cover 83.) |
| `member_since` | the studio day of the contact's latest `membership_transitions` row of kind `recurring_start` with no `recurring_cancel` after it; else null |
| `platform_attended_30d`, `platform_counter_at` | `contacts.total_attended_30d` and `contacts.glofox_synced_at` (the attendance refresh stamps it with the counter) |
| `person_group_id` | `contacts.person_group_id` |

- [ ] **Step 1: Write the failing tests** (with `createFakeDb`; ids are made up)

```js
it('a member whose home studio is the sister studio holds a row here; a sister-studio member on this list does not', async () => {
  // c1: location_id = HATCH, contact_studios row at STILLORGAN, Glofox member/time/active
  // c2: contact_studios row at STILLORGAN, no Glofox membership (a Hatch Street member on Stillorgan's list)
  const { rows } = await glofoxMemberDayRows(db, STILLORGAN, { day: '2026-12-11', zone: DEFAULT_TZ })
  expect(rows.map((r) => r.contact_id)).toEqual(['c1'])
})
it('maps the state to a standing, and counts a state it does not know', async () => {
  // active, paused, locked, and one member/time contact with state 'suspended'
  const { rows, unrecognised } = await glofoxMemberDayRows(db, STILLORGAN, opts)
  expect(rows.map((r) => r.standing).sort()).toEqual(['active', 'behind', 'paused'])
  expect(unrecognised).toBe(1)
})
it('class pack and pay-as-you-go holders hold no row', async () => { /* types num_classes, payg → rows [] */ })
it('a member on a plan from the studio\'s Trial products list holds no row', async () => {
  // settings.trial_products: [{ platform: 'glofox', product_id: 'm-trial' }]; c1's purchase row has glofox_membership_id 'm-trial'
  expect(rows.map((r) => r.contact_id)).toEqual(['c2'])
})
it('reads the end date, and says unknown when no event has been seen', async () => {
  // c1 purchase: contract_end_at 2027-01-14, seen. c2 purchase: seen, no end. c3: no purchase row.
  expect(byId.c1.leaving_on).toBe('2027-01-14')
  expect(byId.c2).toMatchObject({ leaving_on: null }); expect(byId.c2.unknown).not.toContain('leaving_on')
  expect(byId.c3.unknown).toContain('leaving_on')
})
it('a 3-month plan at 29700 cents is 9900 a month with a 3-month cycle; an unreadable interval is unknown', async () => {
  expect(byId.c1).toMatchObject({ cycle_months: 3, monthly_value_cents: 9900, period_end: '2027-01-03' })
  expect(byId.c2).toMatchObject({ cycle_months: null, monthly_value_cents: null })
})
it('member_since is the latest recurring start with no cancel after it', async () => {
  expect(byId.c1.member_since).toBe('2026-09-02')   // start 2 Sep, no cancel
  expect(byId.c2.member_since).toBeNull()            // no transition on record
})
it('throws when a read fails', async () => {
  const db = createFakeDb({ tables, errors: { glofox_plan_purchases: { select: { message: 'boom' } } } })
  await expect(glofoxMemberDayRows(db, STILLORGAN, opts)).rejects.toThrow()
})
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/membership/reads/glofox-member-days.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement, register the read, move `intervalMonths`**

In `glofox.js`: `memberDayRows: (...args) => glofoxMemberDayRows(...args)`.

- [ ] **Step 4: Run and commit**

Run: `npx vitest run src/lib/membership src/lib/churn-radar.test.js`
Expected: PASS, including the old scorer's tests (the move changed nothing).

```bash
git add src/lib/membership src/lib/churn-radar.js
git commit -m "RETAIN.2 — the Glofox read for the member record"
```

---

### Task 6: The un1t.online adapter read

**Files:**
- Create: `src/lib/membership/reads/un1t-online-member-days.js`
- Modify: `src/lib/membership/reads/un1t-online.js` (register `memberDayRows`; export what the new file needs, e.g. `loadBilling`)
- Test: `src/lib/membership/reads/un1t-online-member-days.test.js`

**Interfaces:**
- Consumes: `freshCutoff(db, 'un1t_subscriptions', locationId)`, `isActiveRecurring`, `pickLiveMembership`, the past-due rows `memberStanding` reads today (`loadBilling(db, locationId, null).pastDue`, keyed `un1tUserId ?? contactId`).
- Produces: `export async function un1tOnlineMemberDayRows(db, locationId, { day, zone, nowMs = Date.now() })` → `{ rows: MemberBase[], unrecognised: number }` (`unrecognised` counts live subscriptions with no linked contact).

Rules:

| Field | Source |
|---|---|
| who | fresh `un1t_subscriptions` with status `active`, `past_due` or `paused`, grouped by `contact_id`. A subscription whose `product_id` is a `un1t_online` entry of `loadTrialProducts(db, locationId)` is left out first. |
| `standing` | `behind` if the past-due read lists the member; else `active` if any subscription passes `isActiveRecurring`; else `paused` |
| plan | the subscription `pickLiveMembership` picks; when it answers null (only paused ones), the dearest by the same ranking |
| `leaving_on` | the studio day of that subscription's `current_period_end` when every live subscription has `cancel_at_period_end`; else null (known) |
| `cycle_months` | `billing_interval_count` for `month`, 12 times it for `year`, else null |
| `monthly_value_cents` | `price_cents / cycle_months`, rounded |
| `period_end` | the studio day of `current_period_end` |
| `member_since` | the studio day of the earliest `remote_created_at` among the member's rows |
| `platform_attended_30d`, `platform_counter_at` | the sum of `un1t_clients.bookings_30d_attended` over the contact's client rows at the studio (read separately, never joined), and their newest `synced_at` |

- [ ] **Step 1: Write the failing tests**

```js
it('a member who is billing and past due is behind only', async () => { expect(byId.c1.standing).toBe('behind') })
it('billing beats paused; only paused is paused', async () => { expect(byId.c2.standing).toBe('active'); expect(byId.c3.standing).toBe('paused') })
it('leaving_on is the period end only when every live subscription is set to cancel', async () => {
  expect(byId.c4.leaving_on).toBe('2026-12-28'); expect(byId.c5.leaving_on).toBeNull(); expect(byId.c5.unknown).not.toContain('leaving_on')
})
it('rows from before the freshness line are not members', async () => { expect(byId.stale).toBeUndefined() })
it('a subscription to a Trial products entry makes nobody a member', async () => { expect(byId.trialist).toBeUndefined() })
it('sums the counter across a contact with two client rows', async () => { expect(byId.c2.platform_attended_30d).toBe(7) })
it('a subscription with no contact is counted, not listed', async () => { expect(result.unrecognised).toBe(1) })
it('throws when the subscriptions read fails', async () => { await expect(run(failingDb)).rejects.toThrow() })
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/membership/reads/un1t-online-member-days.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement and register**

Import `un1t-online.js` helpers the way `un1t-online-radar.js` does (the two files already import each other; everything is used at call time).

- [ ] **Step 4: Run and commit**

Run: `npx vitest run src/lib/membership/reads`
Expected: PASS.

```bash
git add src/lib/membership/reads
git commit -m "RETAIN.2 — the un1t.online read for the member record"
```

---

### Task 7: Writing a day

**Order:** `diffMemberDays` (`src/lib/retention/member-changes.js` and its test, specified in Task 8) is built before this task, on its own. Task 8 then adds the cron.

**Files:**
- Create: `src/lib/retention/member-day-write.js`
- Test: `src/lib/retention/member-day-write.test.js`

**Interfaces:**
- Consumes: `READS_BY_SOURCE[source].memberDayRows` (Tasks 5, 6), `loadPersonGroups`, `rollUpPeople` (Task 4), `loadBookings`, `attendanceFacts`, `crossCheck` (Task 3), `diffMemberDays` (Task 8).
- Produces:

```js
/** The dates of open cancellation requests: kind 'cancellation', status 'pending' or 'approved'. → Map<contact_id, 'YYYY-MM-DD'> */
export async function loadCancelRequests(db, locationId, { zone })

/** Pure. Turns rolled-up bases into member_days rows for `day`.
 *  `platform` is 'glofox' or 'un1t_online'. With `backfilled` true: next_booking_on is unknown and no cross-check runs. */
export function shapeMemberDayRows({ bases, bookingsByContact, cancelRequests, prevRowsByContact, locationId, zone, platform, day, backfilled = false })

/** Writes one studio's day. Never throws.
 *  @param {{ id: string, timezone: string|null, source: string }} location   source: the membership source key, as READS_BY_SOURCE names it
 *  @returns {Promise<{ status: 'ok'|'failed'|'skipped', members?: number, with_unknown?: number, unrecognised?: number, changes?: number }>} */
export async function writeMemberDay(db, location, { day, nowMs = Date.now() } = {})
```

Rules the tests do not spell out:
- `day` defaults to the studio's today (`dayStrIn(nowMs, zone)`). A source with no `memberDayRows` answers `skipped` and writes nothing. `platform` is the source key (`glofox`, `un1t_online`).
- `member_since`: the base's own date (exact true); else the member's row on the last `ok` day before `day`, carried with its `member_since_exact`; else `day` with exact false.
- A re-run upserts the day's rows on the primary key, deletes that day's rows for contacts no longer in the set, replaces the run row, and replaces the changes whose `run_day` is `day`.
- On a thrown read: upsert the run row as `failed` with `error: 'read failed'`, log the cause with `logError`, and leave `member_days` and `member_changes` alone.

- [ ] **Step 1: Write the failing tests**

```js
it('writes one row per member with attendance, and an ok run', async () => {
  const out = await writeMemberDay(db, STUDIO, { day: '2026-12-11' })
  expect(out).toMatchObject({ status: 'ok', members: 2 })
  expect(db.tables.member_days.find((r) => r.contact_id === 'c1')).toMatchObject({ day: '2026-12-11', platform: 'glofox', standing: 'active', attended_30d: 3, backfilled: false })
  expect(db.tables.member_day_runs).toEqual([expect.objectContaining({ day: '2026-12-11', status: 'ok', members: 2 })])
})
it('a person training under a linked account is not shown as absent', async () => {
  // c1 is the member and has no bookings; c7 is linked to c1 and attended 4 classes in the last 30 days
  await writeMemberDay(db, STUDIO, { day: '2026-12-11' })
  expect(db.tables.member_days.find((r) => r.contact_id === 'c1').attended_30d).toBe(4)
})
it('an open cancellation request sets cancel_requested_on; a saved one does not', async () => {
  expect(row('c1').cancel_requested_on).toBe('2026-12-05'); expect(row('c2').cancel_requested_on).toBeNull()
})
it('a failed read writes a failed run and nothing else', async () => {
  // yesterday: ok run with 2 rows. Today the purchases read errors.
  const out = await writeMemberDay(failingDb, STUDIO, { day: '2026-12-11' })
  expect(out.status).toBe('failed')
  expect(failingDb.tables.member_days.filter((r) => r.day === '2026-12-11')).toEqual([])
  expect(failingDb.tables.member_days.filter((r) => r.day === '2026-12-10')).toHaveLength(2)
  expect(failingDb.tables.member_changes).toEqual([])
  expect(failingDb.tables.member_day_runs.find((r) => r.day === '2026-12-11')).toMatchObject({ status: 'failed', error: 'read failed' })
})
it('the day after a failed day compares with the last ok day, so nobody left', async () => {
  await writeMemberDay(db, STUDIO, { day: '2026-12-12' }) // 10 Dec ok, 11 Dec failed
  expect(db.tables.member_changes.filter((c) => c.kind === 'left')).toEqual([])
})
it('writing the same day twice leaves the same rows and changes', async () => {
  await writeMemberDay(db, STUDIO, { day: '2026-12-11' }); const first = snapshot(db)
  await writeMemberDay(db, STUDIO, { day: '2026-12-11' })
  expect(snapshot(db)).toEqual(first)
})
it('a member who has left since the first write is removed from that day on a re-run', async () => { /* rows for the day drop from 2 to 1 */ })
it('member_since carries from yesterday, and starts today (not exact) for a member with no start date and no earlier row', async () => {
  expect(row('c1')).toMatchObject({ member_since: '2026-08-01', member_since_exact: false }) // carried
  expect(row('c3')).toMatchObject({ member_since: '2026-12-11', member_since_exact: false })
  expect(row('c2')).toMatchObject({ member_since: '2026-09-02', member_since_exact: true })  // the platform's own
})
it('a studio with no membership platform is skipped', async () => { expect((await writeMemberDay(db, { ...STUDIO, source: 'none' })).status).toBe('skipped') })
```

`snapshot(db)` sorts and strips `created_at`, `ran_at` and generated ids.

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/member-day-write.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

`with_unknown` is the number of rows whose `unknown` is not empty. The cross-check passes `ownAttended30d` computed from the row's own contact's bookings only.

- [ ] **Step 4: Run and commit**

Run: `npx vitest run src/lib/retention`
Expected: PASS.

```bash
git add src/lib/retention/member-day-write.js src/lib/retention/member-day-write.test.js
git commit -m "RETAIN.2 — write a studio's member day"
```

---

### Task 8: Dated changes, and the cron

**Order:** this task is built in two parts. Part A, before Task 7: `member-changes.js` and its test only. Part B, after Task 7: the route, its test, the cron entry, the heartbeat name and migration 913.

**Files:**
- Create: `src/lib/retention/member-changes.js`, `src/app/api/cron/member-days/route.js`, `supabase/migrations/913_member_days_heartbeat.sql`
- Modify: `vercel.json` (crons), `src/lib/stamped-heartbeats.js`
- Test: `src/lib/retention/member-changes.test.js`, `src/app/api/cron/member-days/route.test.js`

**Interfaces:**
- Produces:

```js
/** Pure. `today`, `prev`, `prev2` are the rows of `day`, the last ok day before it, and the ok day before that (null when there is none).
 *  @returns {Array<{ contact_id: string, occurred_on: string, kind: string }>} */
export function diffMemberDays({ day, today, prevDay, prev, prev2 })
```

Rules:
- `joined`: in `today` and `prev`, not in `prev2`, and `prev2` is not null. `occurred_on` is `prevDay`.
- `left`: not in `today`, not in `prev`, in `prev2`. `occurred_on` is `prevDay`.
- For a member in both `today` and `prev`, dated `day`: standing to `paused` is `paused`; `paused` to `active` is `resumed`; standing to `behind` is `behind`; `behind` to `active` is `cleared`.
- `notice_given`: `leaving_on` or `cancel_requested_on` is set today and both were null in `prev`, and `'leaving_on'` is in neither day's `unknown`. `notice_withdrawn` is the reverse.

The cron: `GET = defineCron({ heartbeat: 'member-days' }, run)`, `maxDuration = 300`, schedule `30 4 * * *`. It lists active locations (`id, timezone`, `active = true`), resolves each one's source with `membershipStateForPage(db, loc.id)` exactly as `src/app/api/cron/membership-snapshot/route.js` does (a source that could not be read is logged and counted `skipped_unknown`, never written), and calls `writeMemberDay(db, { id, timezone, source })`. A failed locations read, or a tick where every eligible studio failed, answers 500 and stamps nothing; otherwise it stamps, with `ok: false` when any studio failed. The body carries ids and counts only.

- [ ] **Step 1: Write the failing tests**

```js
const r = (id, o = {}) => ({ contact_id: id, standing: 'active', leaving_on: null, cancel_requested_on: null, unknown: [], ...o })
const days = { day: '2026-12-11', prevDay: '2026-12-10' }

it('missing for one day only is neither a leave nor a join', () => {
  expect(diffMemberDays({ ...days, today: [r('a')], prev: [], prev2: [r('a')] })).toEqual([])
})
it('missing two ok days running is a leave dated the first day missing', () => {
  expect(diffMemberDays({ ...days, today: [], prev: [], prev2: [r('a')] })).toEqual([{ contact_id: 'a', occurred_on: '2026-12-10', kind: 'left' }])
})
it('present two days running after an absence is a join dated the first day present', () => {
  expect(diffMemberDays({ ...days, today: [r('a')], prev: [r('a')], prev2: [] })).toEqual([{ contact_id: 'a', occurred_on: '2026-12-10', kind: 'joined' }])
})
it('the first days of the record join nobody', () => {
  expect(diffMemberDays({ ...days, today: [r('a')], prev: [r('a')], prev2: null })).toEqual([])
  expect(diffMemberDays({ ...days, today: [r('a')], prev: null, prev2: null })).toEqual([])
})
it('standing changes are dated today', () => {
  const kinds = (from, to) => diffMemberDays({ ...days, today: [r('a', { standing: to })], prev: [r('a', { standing: from })], prev2: [r('a')] }).map((c) => c.kind)
  expect(kinds('active', 'paused')).toEqual(['paused']); expect(kinds('paused', 'active')).toEqual(['resumed'])
  expect(kinds('active', 'behind')).toEqual(['behind']); expect(kinds('behind', 'active')).toEqual(['cleared'])
})
it('an end date appearing is notice given; an unknown end date is not', () => {
  const run = (t, p) => diffMemberDays({ ...days, today: [r('a', t)], prev: [r('a', p)], prev2: [r('a')] }).map((c) => c.kind)
  expect(run({ leaving_on: '2027-01-14' }, {})).toEqual(['notice_given'])
  expect(run({ leaving_on: '2027-01-14' }, { unknown: ['leaving_on'] })).toEqual([])
  expect(run({}, { cancel_requested_on: '2026-12-05' })).toEqual(['notice_withdrawn'])
})
```

Route test, in the shape of `src/app/api/cron/membership-snapshot/route.membership-source.test.js`: every studio fails → 500 and no stamp; one of two fails → 200, `ok: false`, stamped; a `none` studio is counted as skipped.

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/member-changes.test.js src/app/api/cron/member-days/route.test.js`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement the diff and the route; add the cron entry and the heartbeat name**

Add `{ "path": "/api/cron/member-days", "schedule": "30 4 * * *" }` to `vercel.json`, and `'member-days'` to `STAMPED_HEARTBEATS` in order. Migration 913 seeds the `cron_heartbeats` row in the shape of mig 905: `expected_interval_seconds` 86400, `grace_seconds` 43200, born healthy. Its header says to apply it right after the code deploys, not before.

- [ ] **Step 4: Run everything for the PR**

Run: `npx vitest run src/lib/retention src/lib/membership src/app/api/cron/member-days tests/stamped-heartbeats.test.js && npm run build`
Expected: PASS, and the build lists `/api/cron/member-days`.
Then the CI mirror from `CLAUDE.md`.
Expected: all pass.

- [ ] **Step 5: Commit, open PR 2, and after it deploys**

```bash
git add src/lib/retention src/app/api/cron/member-days vercel.json src/lib/stamped-heartbeats.js supabase/migrations/913_member_days_heartbeat.sql
git commit -m "RETAIN.2 — the daily member record and its cron"
```

After the merge deploys (Richard's word for each): apply 913, then call the cron once by hand and check with `execute_sql`:

```sql
select r.location_id, r.day, r.status, r.members, r.with_unknown, r.unrecognised,
       (select count(*) from member_days d where d.location_id = r.location_id and d.day = r.day) as row_count
from member_day_runs r order by r.ran_at desc limit 4;
```

Expected: one `ok` row per studio, `row_count` equal to `members`; Stillorgan near 200 and Hatch Street near 36 (fewer by linked duplicates), `unrecognised` 0.

---

### Task 9: The business brief counts the same members (RETAIN.3)

The spec's "One definition": `memberStanding` becomes a count of the adapter's own rows.

**Files:**
- Modify: `src/lib/membership/member-standing.js` (`glofoxMemberStanding`), `src/lib/membership/reads/un1t-online.js` (`memberStanding`)
- Test: extend `src/lib/membership/reads/un1t-online.test.js`; create `src/lib/membership/member-standing.test.js`

**Interfaces:**
- Consumes: `glofoxMemberDayRows`, `un1tOnlineMemberDayRows`, `loadPersonGroups`, `rollUpPeople`.
- Produces: unchanged signatures, `memberStanding(db, locationId) → Promise<{ active, paused, behind }>`, still throwing on a failed read. `glofoxMemberWeekFlows` and `memberWeekFlows` are not touched.

- [ ] **Step 1: Write the failing tests**

```js
it('Glofox: counts a member whose home studio is the sister studio', async () => { expect((await glofoxMemberStanding(db, STILLORGAN)).active).toBe(2) })
it('Glofox: two linked member accounts count once', async () => { expect(await glofoxMemberStanding(db, STILLORGAN)).toEqual({ active: 1, paused: 0, behind: 0 }) })
it('un1t.online: billing and past due is behind only', async () => { expect(await un1tOnlineReads.memberStanding(db, HATCH)).toEqual({ active: 0, paused: 0, behind: 1 }) })
it('a failed read throws', async () => { await expect(glofoxMemberStanding(failingDb, STILLORGAN)).rejects.toThrow() })
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/membership`
Expected: the new tests FAIL (the first answers 1, the third `{ active: 1, behind: 1 }`).

- [ ] **Step 3: Rewrite both functions**

Each calls its adapter's rows for the studio's today, rolls up people, and counts by `standing`.

- [ ] **Step 4: Run, then compare with live before the PR**

Run: `npx vitest run src/lib/membership src/lib/studio-agents/business-brief src/app/api/cron/membership-snapshot`
Expected: PASS (update any fixture that relied on the bare location filter).

With `execute_sql`, read each studio's latest `membership_snapshots` row (`active_recurring`, `paused`, `behind`) and the newest `member_day_runs` day's counts by standing. Put both sets of numbers in the PR description so Richard sees how far the brief's numbers move.
Expected: Stillorgan within a handful (crossover members added, linked duplicates removed); Hatch Street's active lower by the members who are also past due.

- [ ] **Step 5: Commit**

```bash
git add src/lib/membership
git commit -m "RETAIN.3 — member standing counts the member record's own rows"
```

---

### Task 10: The backfill (RETAIN.4)

**Files:**
- Create: `src/lib/retention/backfill.js`, `scripts/backfill-member-days.mjs`
- Test: `src/lib/retention/backfill.test.js`

**Interfaces:**
- Consumes: `shapeMemberDayRows`, `rollUpPeople`, `loadBookings`, `diffMemberDays`, `GLOFOX_STANDING`, `intervalMonths`.
- Produces:

```js
export const BACKFILL_START = Object.freeze({ glofox: '2026-08-01', un1t_online: '2026-10-16' })

/** Pure. A contact's Glofox status, type and state at an instant: the `prev_*` of the first transition after it, else the current values. */
export function glofoxTripleAt(atIso, current, transitions)

/** Pure. MemberBase rows for a past Glofox day. */
export function glofoxBasesOn(day, { zone, contacts, transitionsByContact })

/** Pure. MemberBase rows for a past un1t.online day. */
export function un1tBasesOn(day, { zone, subscriptions, endedByContact })

/** Rebuilds [from, to] for one studio. Skips any day that already has a run that is not backfilled.
 *  @returns {Promise<{ days: number, rows: number, changes: number, skipped: number }>} */
export async function backfillMemberDays(db, location, { from, to, apply = false })
```

Rules:
- Glofox contacts are the studio's relationship rows (`contactsAtStudio(db, locationId)`), never `membership_transitions.location_id`. `current` is the contact's status, type and state today.
- A past Glofox row: standing from the state that day. `leaving_on` and `period_end` are null and named in `unknown` (no history of either). `plan_name` is the contact's current plan while they still hold a row today, else null and unknown. `cycle_months` and `monthly_value_cents` come from the same contact columns, or for someone who has left from the `price_cents` and `billing_interval` on their last transition. `member_since` is the latest `recurring_start` on or before the day (exact), else left to the carry rule.
- A past un1t.online row: a subscription created on or before the day, for a contact whose `contact_studios.membership_ended_at` is null or after the day. Standing is `behind` when `past_due_at` is on or before the day, `paused` when `paused_at` is, else `active`. `'standing'` is added to `unknown` for every such row: a pause or debt that has since ended is not on record.
- Every backfilled row: `backfilled: true`, `next_booking_on` unknown (`upcomingKnown: false`), no cross-check, `cancel_requested_on` rebuilt from `agent_membership_requests` (created on or before the day, and either still open or decided after it).
- Days are written oldest first so `member_since` carries and `diffMemberDays` sees the two days before. Each day gets a run row with `backfilled: true`.
- After the rebuilt days are written, the changes of the first two days the cron wrote are worked out again with `diffMemberDays` (their two earlier days are now rebuilt days) and replaced by `run_day`. Without this, someone who left on the day the record went live is never recorded as leaving.
- Last, for the studio's rows that are not backfilled: any `member_since_exact` false is reset to the first day of that member's unbroken run of rows.

- [ ] **Step 1: Write the failing tests**

```js
const t = (at, prev, next) => ({ occurred_at: at, prev_status: prev[0], prev_type: prev[1], prev_state: prev[2], new_status: next[0], new_type: next[1], new_state: next[2] })

it('before a change the triple is that change\'s "before"', () => {
  const tr = [t('2026-09-10T08:00:00Z', ['member', 'time', 'active'], ['member', 'payg', 'active'])]
  expect(glofoxTripleAt('2026-09-01T00:00:00Z', { status: 'member', type: 'payg', state: 'active' }, tr)).toEqual({ status: 'member', type: 'time', state: 'active' })
  expect(glofoxTripleAt('2026-09-11T00:00:00Z', { status: 'member', type: 'payg', state: 'active' }, tr)).toEqual({ status: 'member', type: 'payg', state: 'active' })
})
it('someone who cancelled in September is a member on 1 Sep and not on 1 Oct', () => {
  expect(glofoxBasesOn('2026-09-01', input).map((b) => b.contact_id)).toContain('leaver')
  expect(glofoxBasesOn('2026-10-01', input).map((b) => b.contact_id)).not.toContain('leaver')
})
it('a past paused or locked state is the standing that day', () => {
  expect(glofoxBasesOn('2026-09-15', input).find((b) => b.contact_id === 'pauser').standing).toBe('paused')
})
it('a past Glofox day does not claim an end date or a next charge', () => {
  expect(glofoxBasesOn('2026-09-01', input)[0].unknown).toEqual(expect.arrayContaining(['leaving_on', 'period_end']))
})
it('a past un1t.online day marks standing as not certain', () => {
  expect(un1tBasesOn('2026-11-01', un1tInput)[0].unknown).toContain('standing')
})
it('never overwrites a day the cron wrote', async () => {
  const out = await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-11', apply: true }) // 11 Dec has a live run
  expect(out).toMatchObject({ days: 2, skipped: 1 })
  expect(db.tables.member_days.filter((r) => r.day === '2026-12-11').every((r) => r.backfilled === false)).toBe(true)
})
it('a dry run writes nothing', async () => {
  await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10' })
  expect(db.tables.member_days).toEqual([])
})
it('someone in the rebuilt days and missing from the first two live days is recorded as leaving', async () => {
  // rebuilt 9 and 10 Dec hold c4; the cron's 11 and 12 Dec do not, and wrote no change for c4 at the time
  await backfillMemberDays(db, STUDIO, { from: '2026-12-09', to: '2026-12-10', apply: true })
  expect(db.tables.member_changes).toContainEqual(expect.objectContaining({ contact_id: 'c4', kind: 'left', occurred_on: '2026-12-11', run_day: '2026-12-12' }))
})
it('resets a live row\'s "since at least" date to the first day of the rebuilt run', async () => {
  expect(liveRow('c1')).toMatchObject({ member_since: '2026-08-01', member_since_exact: false })
})
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/backfill.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the module and the script**

`node scripts/backfill-member-days.mjs --location <id> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--apply]`. `--from` defaults to `BACKFILL_START` for the studio's platform, `--to` to the day before the first live run. It prints one line per week (days, rows, changes) and totals; ids and counts only.

- [ ] **Step 4: Run the tests, dry-run against live, then apply with Richard's word**

Run: `npx vitest run src/lib/retention/backfill.test.js`
Expected: PASS.
Run: `node scripts/backfill-member-days.mjs --location a0000000-0000-0000-0000-000000000001`
Expected: about 130 days from 1 Aug, 185 to 215 rows a day, and between 30 and 45 `left` changes (36 cancellations were on record to 10 Dec).
After `--apply` for both studios, check with `execute_sql`:

```sql
select location_id, count(*) days, min(day), max(day), round(avg(members)) avg_members
from member_day_runs where backfilled and status = 'ok' group by 1;
```

Expected: Stillorgan from 2026-08-01, Hatch Street from 2026-10-16, no gaps.

- [ ] **Step 5: Commit**

```bash
git add src/lib/retention/backfill.js src/lib/retention/backfill.test.js scripts/backfill-member-days.mjs
git commit -m "RETAIN.4 — rebuild the member record back to August"
```

---

### Task 11: The candidate signals (RETAIN.5)

**Files:**
- Create: `src/lib/retention/signals.js`
- Test: `src/lib/retention/signals.test.js`

**Interfaces:**
- Produces:

```js
export const SIGNAL_KEYS = Object.freeze(['leaving', 'absent', 'renewal_due', 'no_show', 'new_not_settling', 'low_use', 'dropped'])
export const DEFAULT_THRESHOLDS = Object.freeze({
  leavingWithinDays: 45, absentMinMemberDays: 30, renewalWithinDays: 30, renewalMaxAttended: 3,
  noShowMin: 3, newMinDays: 14, newMaxDays: 42, lowUseMin: 1, lowUseMax: 3, droppedPrevMin: 6,
})
/** Pure. The keys that match this member_days row, in SIGNAL_KEYS order. Empty unless standing is 'active'. */
export function signalsFor(row, thresholds = DEFAULT_THRESHOLDS)
```

The rules are the spec's Signals table, read against the row's own `day`. A count that is null trips nothing. `absent`'s "no upcoming booking" clause is skipped when `'next_booking_on'` is in `unknown`. `new_not_settling` needs `member_since_exact`, and "under one class a week since" is `attended_30d` (or `attended_90d` past day 30) below the whole weeks since joining.

- [ ] **Step 1: Write the failing tests**

```js
const row = (o = {}) => ({ day: '2026-12-11', standing: 'active', leaving_on: null, cancel_requested_on: null, cycle_months: 1, period_end: '2026-12-20',
  member_since: '2026-03-01', member_since_exact: true, attended_30d: 8, attended_prev_30d: 8, attended_90d: 24, noshow_30d: 0, next_booking_on: null, unknown: [], ...o })

it('a regular member trips nothing', () => { expect(signalsFor(row())).toEqual([]) })
it('leaving: an end date inside 45 days, or an open request; not one 46 days out', () => {
  expect(signalsFor(row({ leaving_on: '2027-01-25' }))).toContain('leaving')     // 45 days
  expect(signalsFor(row({ leaving_on: '2027-01-26' }))).not.toContain('leaving') // 46 days
  expect(signalsFor(row({ cancel_requested_on: '2026-12-05' }))).toContain('leaving')
})
it('absent: no class in 30 days, a member 30 days or more, nothing booked', () => {
  expect(signalsFor(row({ attended_30d: 0 }))).toContain('absent')
  expect(signalsFor(row({ attended_30d: 0, next_booking_on: '2026-12-13' }))).not.toContain('absent')
  expect(signalsFor(row({ attended_30d: 0, member_since: '2026-11-20' }))).not.toContain('absent')
  expect(signalsFor(row({ attended_30d: 0, member_since: '2026-08-01', member_since_exact: false }))).toContain('absent')
})
it('absent on a rebuilt day ignores the booking clause', () => {
  expect(signalsFor(row({ attended_30d: 0, unknown: ['next_booking_on'] }))).toContain('absent')
})
it('renewal_due: a cycle over a month, the charge inside 30 days, under 4 classes; never a monthly plan', () => {
  expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-03', attended_30d: 3 }))).toContain('renewal_due')
  expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-03', attended_30d: 4 }))).not.toContain('renewal_due')
  expect(signalsFor(row({ cycle_months: 1, period_end: '2026-12-20', attended_30d: 0 }))).not.toContain('renewal_due')
})
it('no_show: 3 or more and above classes attended', () => {
  expect(signalsFor(row({ noshow_30d: 3, attended_30d: 2 }))).toContain('no_show')
  expect(signalsFor(row({ noshow_30d: 3, attended_30d: 3 }))).not.toContain('no_show')
})
it('new_not_settling: joined 14 to 42 days ago on an exact date, under one class a week', () => {
  expect(signalsFor(row({ member_since: '2026-11-20', attended_30d: 1 }))).toContain('new_not_settling') // 3 weeks, 1 class
  expect(signalsFor(row({ member_since: '2026-11-20', attended_30d: 3 }))).not.toContain('new_not_settling')
  expect(signalsFor(row({ member_since: '2026-11-20', member_since_exact: false, attended_30d: 1 }))).not.toContain('new_not_settling')
})
it('low_use is 1 to 3; dropped is half or less of 6 or more', () => {
  expect(signalsFor(row({ attended_30d: 3 }))).toContain('low_use')
  expect(signalsFor(row({ attended_30d: 4, attended_prev_30d: 8 }))).toEqual(['dropped'])
  expect(signalsFor(row({ attended_30d: 3, attended_prev_30d: 5 }))).not.toContain('dropped')
})
it('unknown attendance trips no attendance signal', () => {
  expect(signalsFor(row({ attended_30d: null, attended_prev_30d: null, noshow_30d: null, unknown: ['attended_30d', 'attended_prev_30d', 'noshow_30d'] }))).toEqual([])
})
it('a paused or behind member trips nothing', () => {
  expect(signalsFor(row({ standing: 'behind', attended_30d: 0 }))).toEqual([])
  expect(signalsFor(row({ standing: 'paused', leaving_on: '2026-12-20' }))).toEqual([])
})
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/signals.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `signalsFor`**

Day differences are whole calendar days between two `'YYYY-MM-DD'` strings (no zone needed).

- [ ] **Step 4: Run and commit**

Run: `npx vitest run src/lib/retention/signals.test.js`
Expected: PASS.

```bash
git add src/lib/retention/signals.js src/lib/retention/signals.test.js
git commit -m "RETAIN.5 — the candidate warning signs, as rules"
```

---

### Task 12: The replay and its report

**Files:**
- Create: `src/lib/retention/replay.js`, `scripts/retention-replay.mjs`
- Test: `src/lib/retention/replay.test.js`
- Output: `docs/superpowers/reports/<date>-retention-replay.md`

**Interfaces:**
- Consumes: `signalsFor`, `SIGNAL_KEYS`, `DEFAULT_THRESHOLDS`.
- Produces:

```js
export const BAR = 2            // times the base rate
export const FOLLOW_DAYS = 60
export const LEAD_MIN_DAYS = 14

/** Pure.
 * @param {{ rowsByDay: Map<string, object[]>, okDays: string[], leftOn: Map<string, string[]>, thresholds?: object }} input
 *        okDays ascending; leftOn: contact_id → the days of its 'left' changes
 * @returns {{ mondays: string[], base: { memberWeeks, left, rate, lost, lostRate },
 *   signals: Array<{ key, judgedWeeks, flagged, perMonday, left, hitRate, timesBase, lost, verdict }>,
 *   reach: { leavers, flaggedInTime } }} */
export function replay(input)
export function renderReport(result, { studioName, from, to, generatedOn })  // → markdown string
```

Definitions:
- A Monday counts when it has an `ok` run and at least `FOLLOW_DAYS` of `ok` record after it. Its population is that day's rows with standing `active`.
- `left`: the member has a `left` change dated after the Monday and no more than 60 days after it. `lost`: left, or `behind` on every `ok` day of some 30-day span that starts within 30 days after the Monday.
- `hitRate` is `left / flagged`; `timesBase` is `hitRate / base.rate`.
- `judgedWeeks`: the Mondays on which the signal could be judged at all. `no_show` is not judged on a Monday whose rows name `noshow_30d` unknown; `renewal_due` and `leaving` are not judged where `period_end` or `leaving_on` is unknown on every row (rebuilt Glofox days).
- `verdict`: `'not judged'` when `judgedWeeks` is 0 or `flagged` is under 20; else `'opens a flag'` when `timesBase` is at least `BAR`; else `'second reason'`. `leaving` is always `'opens a flag (not subject to the bar)'`.
- `reach`: of the members with a `left` change in the window, how many were flagged by any signal on a Monday between 60 and 14 days before it.

- [ ] **Step 1: Write the failing tests**

Build the record with a small helper, `record({ regulars, absentees, lowUsers = 0 })`: every day from `2026-08-03` (a Monday) to `2026-12-06` is an `ok` day. Regulars (`attended_30d` 8, `attended_prev_30d` 8) and low users (`attended_30d` 2, `attended_prev_30d` 2) hold an `active` row every day. Absentees (`attended_30d` 0, `attended_prev_30d` 0, a member since March) hold a row up to `2026-08-23` and have a `left` change dated `2026-08-24`. `result` is `replay(record({ regulars: 8, absentees: 2 }))`: ten Mondays are judged (3 Aug to 5 Oct), so 8 x 10 + 2 x 3 = 86 member-weeks, and each absentee's three weeks all end in a leave inside 60 days (6).

```js
it('only Mondays with 60 days of record after them are judged', () => {
  expect(result.mondays).toHaveLength(10); expect(result.mondays.at(-1)).toBe('2026-10-05')
})
it('the base rate is leavers over member-weeks', () => { expect(result.base).toMatchObject({ memberWeeks: 86, left: 6 }) })
it('absent clears the bar and opens a flag once 20 member-weeks are flagged', () => {
  const absent = result.signals.find((s) => s.key === 'absent')
  expect(absent).toMatchObject({ flagged: 6, left: 6, hitRate: 1 }); expect(absent.timesBase).toBeGreaterThanOrEqual(BAR)
  expect(absent.verdict).toBe('not judged')   // 6 flagged: under 20
  expect(replay(record({ regulars: 8, absentees: 8 })).signals.find((s) => s.key === 'absent').verdict).toBe('opens a flag') // 24 flagged
})
it('a signal under twice the base rate is a second reason', () => {
  const low = replay(record({ regulars: 8, absentees: 8, lowUsers: 3 })).signals.find((s) => s.key === 'low_use')
  expect(low).toMatchObject({ flagged: 30, left: 0, verdict: 'second reason' })
})
it('no_show is not judged on days that name it unknown', () => {
  // the same record with noshow_30d null and named in unknown on every row
  expect(replay(noShowUnknown).signals.find((s) => s.key === 'no_show')).toMatchObject({ judgedWeeks: 0, verdict: 'not judged' })
})
it('reach counts leavers flagged 14 to 60 days before, not the week before', () => {
  expect(result.reach).toEqual({ leavers: 2, flaggedInTime: 2 })   // flagged on 3 and 10 Aug, 21 and 14 days before
  // lateFlag: one member, regular until 16 Aug, attended_30d 0 from 17 Aug, left on 24 Aug: first flagged 7 days before
  expect(replay(lateFlag).reach).toEqual({ leavers: 1, flaggedInTime: 0 })
})
it('a member behind for 30 days running counts as lost but not as left', () => {
  // locked: one member, active to 9 Aug, behind every day from 10 Aug to 30 Sep, active again from 1 Oct, never leaves.
  // In the population on 3 Aug and 5 Oct only; the 3 Aug week is lost (behind from 10 Aug for 30 days and more).
  expect(replay(locked).base).toMatchObject({ memberWeeks: 2, left: 0, lost: 1 })
})
it('a paused or behind member is not in the population', () => {
  // one member, paused on every day of the record
  expect(replay(pausedOnly).base.memberWeeks).toBe(0)
})
it('the report has counts and no contact id', () => {
  const md = renderReport(result, { studioName: 'Studio A', from: '2026-08-03', to: '2026-10-12', generatedOn: '2026-12-20' })
  expect(md).toContain('| absent |'); expect(md).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
})
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run src/lib/retention/replay.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `replay`, `renderReport` and the script**

`node scripts/retention-replay.mjs --location <id> [--out <path>]` reads the studio's `member_day_runs` (`ok` days), `member_days` and `member_changes` (`left`) with `selectAll`, runs `replay`, writes the report and prints its summary table. The report, in order: what was measured and over which dates; the base rate; one row per signal (flagged per Monday, left within 60 days, times the base rate, lost, verdict); reach; then "What this run cannot say" (no-shows before 1 Sep, renewals and end dates on rebuilt days, Hatch Street's standing, the booking clause skipped on rebuilt days).

- [ ] **Step 4: Run against live and sanity-check against the spec's rough run**

Run: `npx vitest run src/lib/retention && node scripts/retention-replay.mjs --location a0000000-0000-0000-0000-000000000001`
Expected: tests PASS. The Stillorgan report shows a base rate between 6% and 11%, `absent` at 2 times the base rate or better, `low_use` and `dropped` below `absent`, and `no_show`, `renewal_due` and `leaving` as "not judged" for most or all Mondays. The spec's rough run gave 8.3%, 2.6, 1.5 and 1.8; it left paused and behind members in, so the numbers will differ somewhat. A base rate far outside that range means the backfill is wrong: stop and check Task 10 before going on.

Run it for Hatch Street too (`28c78d6b-f7b3-4edf-8c7c-840bd047b3f4`); with 7 leavers every verdict there should read "not judged".

- [ ] **Step 5: Commit the code and both reports, open PR 5**

```bash
git add src/lib/retention/replay.js src/lib/retention/replay.test.js scripts/retention-replay.mjs docs/superpowers/reports
git commit -m "RETAIN.5 — replay the warning signs against who left"
```

- [ ] **Step 6: Stop for Richard**

Give Richard the Stillorgan report. The next plan (the list) is written only after he has read it and agreed which signals open a flag and at what numbers.
