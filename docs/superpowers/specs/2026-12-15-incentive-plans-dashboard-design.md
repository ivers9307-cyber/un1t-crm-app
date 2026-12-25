# Incentive plans dashboard (INCPLAN.1)

Date: 15 Dec 2026. Asked for by Richard: "how do we build dashboard that allows the staff to track their performance against their plan and kpi's". Status: approved by Richard, 15 Dec 2026. Moved from the archived repository the same day and changed to read the daily member record (RETAIN.2) instead of a new nightly table, with his agreement.

This repository is public. Names, pay, tier thresholds, KPI targets and member counts are not written here or in any migration, test or fixture. They live in the two private plan documents (head coach, general manager) and are typed into the settings screen.

## Why

Two people have an incentive plan from 1 January 2027: the head coach and the general manager. Each needs to see, at any time, which pay tier they are on, what the next one takes, and how each KPI stands. Richard needs one place to enter the figures the CRM cannot know, sign off the judged KPIs, and fix each month's result.

## Goals

- A person opens one page and knows where they stand against their own plan.
- The numbers behind pay are counted by the plan's own definitions, and a closed month never changes.
- Adding a plan for another employee later is data entry, not code.

## Not in this change

- Paying anyone. The page shows what the plan says is due; payroll stays where it is.
- Plans for other coaches (none exist yet), team leaderboards, forecasts.
- Reading profit, debt or bills from Xero: one studio has no Xero connection, and the other's does not grant access to reports.

## Anti-goals

- Anyone seeing pay they should not see.
- A guess shown as a number. What cannot be measured says "not tracked yet"; what waits on a person says "awaiting sign-off". Neither is ever zero.

## Approaches

1. **A "My plan" tab in the CRM's dashboard (chosen).** Staff already sign in there, and it holds the member, class, trial and event data for both studios.
2. A spreadsheet. Quickest to start, but someone retypes it every month and it cannot be limited to one person's rows.
3. More cells on the existing Studio scorecard. Rejected: the scorecard is shared, uses a rolling 28 days and fixed targets; a plan is private, monthly and quarterly, with its own targets.

## Who sees and does what

Richard's rule: the owner sees all the incentive plans for the studio, any other employee sees only their own, and contractors do not have plans.

| | Own plan | Others' plans | Enter figures, sign off, edit, lock |
|---|---|---|---|
| Organisation admin or master | yes | yes | yes |
| Owner | yes | yes, see below | no |
| Any other employee | yes | no | no |
| Contractor | has none | no | no |

- **Owner means owner at every studio the plan covers.** Both plans cover both studios, and one plan holder is an owner at one studio and head coach at the other. Judged studio by studio, that person would see the other's pay. (My call.)
- **Owners view, they do not edit.** Both plan holders hold an owner role somewhere, so an owner who could edit could change their own targets or sign off their own KPIs. (My call.)
- A plan can be given only to an active employee (`employment_type` `fte`). If that person becomes a contractor, the plan ends on that date: they stop seeing it, and admins and owners see it as ended.
- One function, `canSeePlan(user, plan)`, makes the decision for every page and route. A plan the caller may not see answers 404. It reads the role at each studio, never `user.role` (the active studio's).
- No new permission key: the tab appears for anyone with at least one plan they can see.

## The page

```
[Plan holder]'s plan                          Quarter 1 · month to date
Pay now            KPI bonus this year        Next tier
Base               starts after first quarter  +[amount]

Base  |  Tier 1  |  Tier 2  |  Tier 3         (current tier outlined)
Studio A   ======|-------------|------|       n members · x to Tier 1
Studio B   ==============|-----|------|       n members · y to Tier 1

KPI                    Studio A       Studio B       Status
Class attendance       n%             n%             Below threshold
Coaching standards     -              -              Awaiting sign-off
```

- Someone who can see several plans gets a list first (person, tier, pay, bonus so far), then the same page for each.
- The GM's page adds debt milestones and the condition on the base rise.
- Admins also get "Needs you": sign-offs due, figures missing, months ready to lock.
- Status is an icon and words, never colour alone: on target, earning half, below threshold, not tracked yet, awaiting sign-off.

## Measures

| Measure | Source | Rule |
|---|---|---|
| Members for a tier | the daily member record (`member_days`, `member_changes`, mig 912) on the month-end day | standing `active` (not paused, not behind), member for 60 days or more |
| Monthly churn | `left` changes in the month (`member_changes`) ÷ `active` members on the 1st (`member_days`) | quarter = mean of its three months |
| Trial conversion | a new dated read: trials started in the period (`trial_purchases`, `glofox_trial_claims`, and the studio's Trial products list, free trials included) | became a recurring member within 30 days of the trial starting; a trial counts in the quarter its 30 days end |
| Class attendance | attended `class_bookings` ÷ `class_occurrences.capacity`, cancelled classes out | over the quarter |
| Payment arrears | `member_days` on the month-end day | behind ÷ active, as the plan words it; quarter = mean of three months |
| Event margin | event sales in the CRM, less costs an admin enters | the studio's own events only (no outside host); threshold needs every event to break even, target and stretch are the mean margin of the quarter's events |
| Cost control | admin enters bills paid on time (%), and ticks late ones flagged, staff costs within plan | quarterly |
| Coaching standards, communication | admin sign-off, pass or fail | communication shows the month's churn beside the tick, because its limit is part of the KPI |
| Cleanliness | admin enters a monthly score per studio | quarter = mean |
| Profit gate | admin enters the quarter's minimum and combined result | a quarter that misses it scores nothing |
| Debt | admin enters the opening balance and each later balance, and ticks the plan's three conditions (accountant confirmed, no new borrowing or moving debt, cash reserve kept) | one milestone per 10% cleared; once confirmed, a milestone is kept even if debt later rises (my call) |
| Base-rise condition (GM) | admin ticks it delivered, with the date | the raise starts the month after |

**60 days.** Leaving and rejoining starts the 60 days again; coming back from a pause does not. The daily member record (RETAIN.2, mig 912) already keeps this: a member's current run starts at their latest `joined` change in `member_changes`, else at `member_days.member_since` (a pause or a debt is not a `joined` change). The record has run every day at both studios since 13 December 2026, so nothing new is stored and nothing is seeded.

**Month end.** The month-end figure is the record for the month's last studio day. A day is used only when `member_day_runs` says `ok`; a day that failed, or a value named in that row's `unknown`, is never rebuilt or guessed: the month shows it missing, and an admin enters it with a reason before the month can lock (my call).

## Scoring

- A KPI's share is its weight times the plan's bonus maximum. Each KPI earns none of its share below threshold, half at threshold, all at target, 120% at stretch. Nothing in between. A pass-or-fail KPI earns all or none.
- **Head coach: each studio is scored separately and counts for half of each KPI** (Richard, 15 Dec 2026). A coaching sign-off is given per studio.
- **GM: scored on both studios combined, as that plan says**, except the two KPIs it shares with the head coach (trial conversion, events), which use the half-each score so both people get the same result. (My call.)
- A studio with no event in a quarter passes its half to the other; if neither has one, events are left out and the other weights scale up. (My call.)
- Year's score = mean of four quarters, capped at the plan's maximum, paid in January.

## Tiers

- The tier is the highest one both studios have reached at month end, and it sets the next month's pay.
- It drops one tier after two month ends in a row below the current one; after one low month the current tier is still paid.
- Held through two calendar quarters in a row, half that tier's supplement locks into the base. A later, higher tier's lock replaces the earlier one, never adds to it (my call). The locked part is inside the tier's total pay, never added on top, and stays if the tier later drops.

## Data

Four new tables, closed to client sessions, read and written only through service-role routes using `withAuth`, with changes audited (not the entered figures: see below). Member counts come from the existing daily member record, not from a table of this feature's own:

- `incentive_plans`: person, organisation, studios covered, start, end, status.
- `incentive_plan_versions`: the terms (base, conditions, tiers, KPIs, caps) as validated JSON with an effective date. A change of terms is a new version, so past months keep the terms they were earned under.
- `incentive_inputs`: each figure or sign-off, its period, who entered it and when. A correction adds a row; it never overwrites.
- `incentive_month_results`: the month's counts, scores, tier and pay. Provisional until an admin locks it. A locked month changes only by an admin reopening it with a reason.

Scoring is a pure module in `shared/`, so the web page, the lock and the phone app give the same answer.

## Build order

1. **Before 1 January:** tables, the access rule, plan entry, and the page with tiers, churn, attendance, arrears and trial conversion.
2. **January:** "Needs you", sign-offs, event costs, cost control, cleanliness, profit and debt, and the bonus total.
3. **Before the first month is locked in February:** month lock and pay due. Then the phone screen. **Done (INCPLAN.3, stage 3).**

## Tests

- Access: every row of the table above, plus an owner at one of two studios, a person turned contractor, and a plan in another organisation.
- Scoring: each level's edge, half-each with one studio missing, a missed profit gate, the cap.
- Tiers: one studio short, one month below, two months below, lock-in then a drop.
- A failed read shows "not tracked", never zero, and a month with one cannot be locked.

## Left to the builder

Component layout within the CRM's own UI primitives, route names, the JSON schema's shape, and copy.

## Open

Answered by the owner on 2026-12-16:

- Class-pack users do not count as members; the stage 1 count stands (no approved-list of exceptions).
- The profit minimum is not decided yet. It is entered on the profit gate form when decided; until then the gate is "not entered" and pay that depends on it is unknown.
- The opening debt figure is entered on the debt form once the accountant confirms the 31 December 2026 figure.
- The six owner calls are confirmed.
- A debt milestone is due the month after it is confirmed.
- One lock covers a period for every plan of the organisation.
- The year bonus appears in pay due once the plan's quarters for that year are locked; no payout month is named.
- A part-year plan's year bonus is the mean of the quarters it covered in that year.
