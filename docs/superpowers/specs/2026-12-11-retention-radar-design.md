# Retention radar (RETAIN.1)

Date: 11 Dec 2026. Asked for by Richard on 11 Dec 2026: review the Churn Radar against how member data now reaches the platform, then say what a rebuild from scratch would do differently. He chose a rebuild that does one job, retention, with money-chasing and win-back moved to their own homes.

## Why

The Churn Radar was built in May 2026 for one Glofox studio. Since then Hatch Street opened on un1t.online, a contact became one row per organisation with a relationship row per studio, and the platform gained single definitions of a member, a pack holder, a trial and attendance at a studio. The radar kept its May definitions. Hatch Street's rows are renamed into Glofox's column names so the old scorer can read them, and about twenty other screens read the radar's numbers.

Measured on live on 11 Dec 2026 (counts only; Stillorgan unless said):

- **Win-back tab.** 103 rows: 78 pay-as-you-go accounts (23 of them recorded cancellations since 29 Jul, the rest it cannot tell from drop-ins), about 22 members who still pay, and none with the `ex_member` label the tab was built on (no contact carries it).
- **Paying, not attending.** 13 active subscribers have not trained for 45 days or more. "Gone quiet" stops at 45 days, so 5 of them trip no signal.
- **Renewal cliff.** 16 of 19 flags are rolling monthly plans, whose next charge is always inside 30 days. It is a low-attendance flag whose severity follows the billing date.
- **Renewals it cannot see.** 84 of 202 live subscribers are on a 3, 6 or 12-month plan, charged once a term and rolled into the next. Of 7 locked memberships in Glofox's recent events, 6 are on a 3-month plan. The radar cannot tell that renewal from a monthly charge.
- **Payment slipping.** 8 flags, 6 of them more than 30 days late (one 244) on members who are not locked and have no failed invoice. `last_payment_at` is written only by the invoice webhook.
- **Use.** 52 to 57 people are flagged every week, about a quarter of the base. 59 radar actions since May at Stillorgan, none at Hatch Street.
- **Against real leavers.** Of 36 recorded subscription cancellations (3 Aug to 10 Dec), gone quiet, disengaging and no-show would have flagged 10 two weeks before. 18 had no class in their last 30 days. A small sample: directional.
- **What is sound.** The stored attendance counters agree with the booking history (1 of 181 active subscribers differs by 2 or more) and both studios' syncs are current.

The radar's rules were changed about a dozen times to correct an assumption about the data (the status label, locked against invoices, the €50 line, payment retries, pending charges, trial plan names, duplicate accounts). Each rule was chosen by reasoning about a field and then patched. Nothing ever measured a rule against who left.

## Goals

- One short list per studio of recurring members who are likely to leave, each with a reason in plain words and the next step.
- Every rule on the list is measured against who left before it ships, and its record is shown on the page.
- One record of each member's standing at a studio on a day, in the platform's own terms, that every screen can read.
- An outcome for every flag (back training, left, still flagged), whether or not anyone spoke to the member.
- The same behaviour at a Glofox studio and a un1t.online studio. No Glofox name on un1t.online data.

## Not in this change

- Collections. The Overdue, Unpaid charges and Awaiting authorization tabs and payment reminders move to their own page as they are. Their faults are listed at the end for the project that owns them.
- A win-back screen. Win-back becomes an audience fact (below); sequences and copy are the studio's.
- Class pack holders. The sales brief already lists a holder with 2 or fewer credits.
- A fitted model. 36 leavings is too few; the rules are thresholds on three or four facts.
- The phone app's radar screen beyond keeping it working (see Left to the builder).

## Anti-goals

- A number that is a guess. A fact that could not be read is unknown, on the row and on the page. A day whose read failed has no rows and is never read as "everyone left".
- A flag nobody can act on. A list longer than the studio works in a week is a report, not a list.
- A rule kept because it sounds right. One that does not beat the base rate in the replay opens no flag.
- A second definition. Member, behind on payment, trial and attendance at a studio each have one definition in the platform; this reads them and adds none.
- A message to someone who cannot or must not be messaged.
- Anything permanent done with one click. No "not a member" that hides a person for ever.

## Constraints

- A member belongs to the studio the membership is held at, found through the studio's relationship rows (the door is `currentMemberIds(db, locationId, 'here')` in `audience-fact-loaders.js`), never a bare `contacts.location_id` filter. Today that filter misses 2 Stillorgan members whose home studio is Hatch Street.
- A day is the studio's calendar day (`locations.timezone`).
- The un1t.online reader calls `freshCutoff`. `un1t_clients` is not unique per contact and is never joined into a list.
- A no-show is platform-specific: at Glofox a past `BOOKED` row that was not attended; at un1t.online only `NO_SHOW` (a past `BOOKED` there is undecided).
- New tables are closed to client sessions and read through service-role routes scoped in code. Reads page past 1,000 rows. The cron uses `defineCron` with its heartbeat row.
- A new permission key needs a phone decision, so this adds none: everything stays under `churn_radar`.
- The repository is public: counts in docs and tests, never a person.

## Approaches

1. **A daily member record, a replay, and a retention-only list (chosen).** History makes the rules testable, gives trends and outcomes without a snapshot table, and gives the other screens one thing to read. More to build first: nothing visible changes until the record and the replay exist.
2. **Patch the present radar.** Fix the wrong signals and the Win-back population in place. Cheapest. Rejected: it keeps the Glofox-named row contract, the second set of definitions and no history, so the next wrong assumption is found the same way as the last dozen.
3. **Rebuild all six tabs on the new record.** One screen, as now. Rejected by Richard: retention, collections and win-back are different jobs with different owners, and two of the three money tabs cannot be drawn at a un1t.online studio at all.

## Design

### The member record

`member_days`: one row per studio, person and day, for each person who holds a recurring membership at that studio that day.

**Who holds a row.**

| | Glofox studio | un1t.online studio |
|---|---|---|
| Holds a row | `currentMemberIds` at the studio (relationship row, status `member` or `credit_member`, type `time`) whose state is `active`, `paused` or `locked` | A fresh subscription that is billing, paused or past due, grouped to its contact |
| `standing` | `active`, `paused`, or `behind` for `locked` | `behind` if the past-due read lists the member, else `active` if a subscription is billing, else `paused` |

- Stillorgan today: 181 active, 7 paused, 14 behind. No other state exists on a time membership. A state outside the three holds no row and the run counts it as not recognised, so a new Glofox state cannot make members vanish silently.
- Class pack and pay-as-you-go holders hold no row. Nor does anyone whose plan is on the studio's Trial products list. Neither studio has a list today and no live subscriber is on a trial-named plan, so the old plan-name test (`isRealMembershipPlan`) is not carried over.
- **One row per person.** 47 of the 181 are in a group of linked accounts (`person_groups`), and for 5 of them a linked account attended in the last 30 days. Attendance is combined across a person's linked contacts at the studio, and two member accounts of one person make one row on the group's primary contact, as `applyPersonRollup` does today.
- **One definition.** The seam read below is the per-member form of the business brief's rules. `memberStanding` (three counts) is rewritten to count its rows, which also removes that function's bare `contacts.location_id` filter. At un1t.online a member who is both billing and past due is `behind` only; today the brief counts them in both.

**Columns.**

| Column | Meaning |
|---|---|
| `location_id`, `contact_id`, `day` | The studio the membership is held at; the studio's calendar day. Unique together. |
| `platform` | `glofox` or `un1t_online`: who wrote the row. |
| `standing` | `active`, `paused` or `behind`. |
| `leaving_on` | The date the membership is due to end, when the platform says so. |
| `cancel_requested_on` | The date of the member's open request to cancel, when the CRM holds one. |
| `plan_name`, `monthly_value_cents`, `cycle_months`, `period_end` | `period_end` is the next charge. With `cycle_months` over 1 it is a term renewal; at 1 it is shown and never a signal. |
| `member_since`, `member_since_exact` | The platform's start date where it gives one. Otherwise the first day of the member's unbroken run of rows, with `member_since_exact` false: "a member since at least". |
| `last_attended_on`, `attended_7d`, `attended_30d`, `attended_prev_30d`, `attended_90d`, `noshow_30d` | At this studio, from `class_bookings` (`attended`, as `attendedBetweenIds` reads it). |
| `next_booking_on` | The earliest upcoming booking at this studio. |
| `unknown` | The names of the facts that could not be read for this row. Null in any column above is unknown, never zero. |
| `backfilled` | True for a row rebuilt from history (below). |

`member_day_runs`: one row per studio and day with a status, the member count and how many rows carry an unknown. A day with no `ok` run is skipped by every reader.

`member_changes`: one row per dated change, written by comparing a day with the last `ok` day before it: `joined`, `left`, `paused`, `resumed`, `behind`, `cleared`, `notice_given` (an end date or a request appears on a membership that had none), `notice_withdrawn`.

**Writer.** One daily cron, `member-days`, in the early morning, for every studio whose source provides memberships. Each adapter on the membership read seam gains one read, `memberDayRows(db, locationId, { day })`, that answers rows in this shape from its own tables. Attendance columns are computed in shared code from `class_bookings` for both. A re-run for the same day rewrites that day.

**Attendance is cross-checked.** `class_bookings` is kept current by the booking webhooks and the member sync, not by a nightly job, so no order of crons makes it complete. Each adapter also hands over the platform's own 30-day attended count (the contact's counter at Glofox, the summed `un1t_clients` counter at un1t.online). When a counter refreshed in the last two days differs from the `class_bookings` count by 2 or more, the row's attendance is marked unknown and the run counts it. A feed that fails quietly then shows as unknowns, not as a studio that stopped training.

**Glofox no-shows are clean only from 1 Sep 2026.** Before GLOFOXCANCEL.1 a cancelled booking stayed `BOOKED`: August shows 380 booked-and-not-attended rows against about 100 a month since, and no cancelled row exists before September. `noshow_30d` is unknown on any Glofox day whose 30-day window starts before 1 Sep 2026.

**Dates at Glofox.** The membership webhook event carries three dates the radar confused, and nothing reads the first today (`parseMembershipPause` reads only the pause). Seen in the memberships with a stored event in the 60 days to 11 Dec 2026:

| Event field | What it is | Filled on |
|---|---|---|
| `contract.end_date` | The date a live membership is due to end | 1 of 51 live; all 3 expired |
| `contract.conclusion_date` | The date it did end | All 10 ended; no live one |
| `cycle.next_payment_date` | The next charge. The cycle is about 30, 91, 182 or 365 days by plan | Every live time membership |

- `leaving_on` at Glofox is `contract.end_date` on the live membership. The webhook writes it to a new column on `glofox_plan_purchases`, and a one-off fill reads the events on file. `glofox_webhook_events` keeps one row per membership and is purged after 90 days, so the column and the fill are the first thing built. A member with no event on file has `leaving_on` unknown, never "not leaving".
- `period_end` is `cycle.next_payment_date`, and `cycle_months` the cycle's length. A 3, 6 or 12-month plan carries no contract end: it renews.
- At un1t.online `leaving_on` is the period end when every live subscription has `cancel_at_period_end`; `period_end` and the cycle are the subscription's own.

**Requests to cancel.** `cancel_requested_on` is the date of a `cancellation` request in `agent_membership_requests` that is `pending` or `approved` while the member still holds a row. A request marked `saved` clears it. Stillorgan has had 6 since June: 2 pending today, 2 approved, 2 saved. Glofox's own planned end date never comes back through the CRM, because `glofox_auto_cancel_memberships` is off at both studios.

### History and the replay

**Backfill.** A one-off script rebuilds past days, marked `backfilled`: Stillorgan from 1 Aug 2026, Hatch Street from 16 Oct 2026 (the mirror's cancel tracking start, subscription start dates, `contact_studios` ended dates).

- `membership_transitions` holds the status, type and state before and after every change since 29 Jul 2026, so a past day's standing is known, paused and behind included.
- A Glofox studio's members are found through the relationship rows. `membership_transitions.location_id` is the contact's home studio and is not used to scope.
- Attendance comes from `class_bookings` (from 16 Jun 2026). A window that reaches before the history is unknown.
- Plan, value and cycle are the latest known.
- Backfilled rows feed the replay and the leavings audience and nothing else.

**Replay.** For every Monday in the record, apply a rule set to that day's `active` rows, then look 30 and 60 days on. Per signal it reports: people flagged, how many left within 60 days (hit rate), the rate for all members that week (base rate), and of everyone who left, how many were flagged at least 14 days before (reach). "Left" is no longer holding a row. It also reports "left, or behind for 30 days running": a member whose renewal charge fails and who never pays is lost without cancelling. It writes a counts-only report to `docs/superpowers/reports/`.

**The bar.** A signal opens a flag only if its hit rate is at least twice the base rate on Stillorgan's record. Thresholds are set from the report. Richard sees the report before the list is built. Hatch Street has 7 ended memberships, so it starts on Stillorgan's thresholds.

**A first rough run, to check the bar can be cleared** (SQL on live, 11 Dec 2026; nine Mondays from 17 Aug to 12 Oct, about 194 members each, rebuilt from `membership_transitions`; paused and behind members not removed, one member counts once per Monday, and "left" is a recorded cancellation):

| Rule on the Monday | Flagged per Monday | Left within 60 days | Against the base rate (8.3%) |
|---|---|---|---|
| No class in 30 days | 30 | 22% | 2.6 times |
| Attendance halved from 6 or more | 19 | 15% | 1.8 times |
| 1 to 3 classes in 30 days | 20 | 13% | 1.5 times |
| 4 to 7 classes | 43 | 8% | about the same |
| 8 or more classes | 100 | 4% | under half |
| No-shows: 3 or more, and more than classes attended | 2 | 29% | Not reliable: these windows count August's cancelled bookings |

Of the 28 members who left in that window, 21 were flagged by one of the rules between 14 and 60 days before, 19 of them by the two attendance-count rules alone. So the bar can be cleared: by absence on this run, not by low use or a drop on their own. Absence alone flags three times what the list shows, so the order within a reason matters as much as the rules.

### Signals

Candidates, judged on members whose standing is `active`. The replay decides which open a flag and at what numbers.

| Key | Reason shown | Starting rule |
|---|---|---|
| `leaving` | "Membership ends on 14 Jan" or "Asked to cancel on 5 Dec" | `leaving_on` inside 45 days, or `cancel_requested_on` set. Always first; not subject to the bar. |
| `absent` | "No class in 34 days" | `attended_30d` is 0, a member for 30 days or more (exact or "at least"), no upcoming booking. No upper limit. |
| `renewal_due` | "3-month plan renews on 3 Jan, 1 class this month" | `cycle_months` over 1, `period_end` inside 30 days, `attended_30d` under 4. |
| `no_show` | "5 no-shows, 2 classes attended in 30 days" | `noshow_30d` is 3 or more and above `attended_30d`. Judged on clean history only. |
| `new_not_settling` | "Joined 3 weeks ago, 1 class so far" | An exact `member_since` 14 to 42 days ago and under one class a week since. |
| `low_use` | "2 classes in the last 30 days" | `attended_30d` is 1 to 3. |
| `dropped` | "4 classes this month, 10 the month before" | `attended_prev_30d` is 6 or more and `attended_30d` is half of it or less. |

- A reason that clears the bar opens a flag. One that does not is a second reason: shown beneath the headline on a row that is already flagged, and used to order.
- A row whose attendance is unknown trips no attendance signal and is counted on the page as "could not be read".
- There is no summed score. The headline is the first opening reason that matches, in the replay's order of hit rate. Order within a reason: a renewal inside 30 days first, then monthly value (unknown last), then the longer absence.

### The list

`/dashboard/churn-radar` keeps its address and the `churn_radar` permission.

```
Retention · Stillorgan                          Data as of today 05:20
181 active · 7 paused · 14 behind on payment · 3 could not be read

Track record: 8 of the 12 members who left in the last 90 days were
on this list at least two weeks before.

This week (10 of 31)
  [name]   Month to Month       Asked to cancel on 5 Dec
           Last spoken to: never           [Message] [Spoke to] [Snooze]
  [name]   3 Month Membership   No class in 34 days · renews 3 Jan
           Spoke to 2 Dec: "away till Jan"  [Message] [Spoke to] [Snooze]
  ...
  Show all 31

Earlier flags (opened 30 to 120 days ago)
  Spoken to (9):      6 back training · 2 left · 1 still flagged
  Not spoken to (22): 9 back training · 8 left · 4 still flagged · 1 other
```

- Ten rows by default, a number the studio can change (5 to 30).
- The track record line appears once 20 flags have closed at the studio, and counts only days that were not backfilled.
- No euro total. "Revenue at risk" mixed monthly prices with whole pack prices and is dropped; value only orders the list.
- **Message** sends an approved utility WhatsApp template of the studio, as now, through the marketing gate: WhatsApp marketing on for this member at this studio, a number, and not opted out, blocked or undeliverable (what `applyWhatsAppReachability` asks of `contact_location_audience`). A check-in is not a message the member triggered, so by `transactional-consent.js` it is not administrative. 158 of Stillorgan's 181 active subscribers pass today; 173 would on the hard signals alone. For the rest the button is off and says why.
- **Spoke to** logs the touch with an optional note and what they said (staying, leaving, could not reach).
- **Snooze** hides the row for 14 days (60 at most) with a reason.
- **Not at risk** closes this flag. The same headline reason does not reopen it for 90 days; a different one can.
- **Assign task** names the task from the reason, due on the studio's own date.
- No payment reminder here.

### Flags and outcomes

`retention_flags`: at most one open flag per member at a studio, holding its headline reason and every reason seen. `churn_radar_actions` stays the action log and gains a nullable `flag_id`.

- **Opens** the first day an opening reason matches for an `active` member with no open flag.
- **Stays open** while the member holds a row. If the member falls behind, the row stays on the list marked "behind on payment". No flag opens for a member who is already behind or paused: that is the money page's job.
- **Closes** as:
  - `left`: the member no longer holds a row.
  - `paused`: standing becomes paused.
  - `returned`: no reason of any kind matches, opening or second, and `attended_30d` is 4 or more. For `leaving`, the end date is removed or the request is marked `saved`. One class or one booking closes nothing; 4 is where the rough run's leaving rate falls to the base rate.
  - `dismissed`: "Not at risk".

The outcomes panel takes flags opened between 120 and 30 days ago, so each has had 30 days, and compares those someone acted on with those nobody did: back training, left, still flagged, other (paused or dismissed). Under 20 flags in a group it shows counts and no rate. It replaces the recovery rate, which counted anyone who attended once after a touch.

### The brief

A job kind `retention_brief` on the studio agents rails, weekly by default, with `readerPermission` `churn_radar`. Its facts come from one read-only tool, `list_retention_targets` (studio from `ctx`, names through `agentContactName`, no phone number). The order is code's; the model writes the short summary. It names people, so it is not shareable to WhatsApp and its push carries counts only.

### What moves out

- **Money.** The three arrears tabs, the Payment reminders card, "Send payment reminder" and "Refresh from Glofox" move as they are to a page of their own under the same permission, on the same routes and libraries, with their own "Not a member" button and dismissed filter unchanged. `detectPaymentSlipping` and `paymentTroubleKind` go with them.
- **Win-back.** The tab goes. Its replacement is one audience fact in `audience-fact-loaders.js`, "left a membership at this studio between two dates", read from `member_changes`. A win-back send is then an ordinary audience through `applyAudienceFilter`, with its consent checks.
- **Quarantine.** The tab goes. None of the 8 people it or "Not a member" hid at Stillorgan is a live subscriber today. Its action rows stay on disk, unread by the retention list.
- **The "Weekly email digest" card.** It sets who receives the daily owner briefing. It moves beside the studio's other notification settings under that name.

### Other readers

| Reader today | Reads after |
|---|---|
| Business page "Churn risk", daily owner briefing, today feed, Account Home "N at risk" | Open flags from `retention_flags`, live. Account Home stops reading last Monday's snapshot. |
| Contact profile chip, command centre | The contact's open flag and standing. "Payment overdue" stays with the money page's own read. |
| Studio page "At-risk saves" | The outcomes panel's counts. |
| Engagement page | Flagged ids from the record. |
| `/api/mobile/radar` | The same counts from the record. |
| Onboarding journey, Pulse journey touch route | Unchanged: they read and write `churn_radar_actions`, which stays. |
| Business "In arrears", `dunning.js` | Unchanged, reading from the money module. |

Most of these show "high risk" today. There are no tiers now: they show the number of open flags as "on the retention list". The number means something different and has no like-for-like comparison in its first weeks.

Retired once nothing reads them: the scorer's attendance signals, win-back, recovery and trend in `churn-radar.js`; the un1t.online radar row shape (with its import of `isRealMembershipPlan`) and the seam keys `radarMembers` and `winbackContacts`; `churn-winback.js`; the quarantine route; the two expected-JSON fixtures; the `churn-radar-snapshot` cron (its table stays on disk until a later migration).

## Phases

Each is its own pull request or short run of them, and each leaves the product working.

0. **Before this, as separate small changes (not designed here):** the consent gate on radar WhatsApp; no payment reminder offered on a "payment slipping" row; the digest card's label; the member's name out of the June overdue audit doc.
1. **The record.** First the Glofox contract end date: the column, the webhook write, the fill from events on file. Then the tables, the seam read on both adapters, `memberStanding` on the same read, the cron, the backfill. Nothing visible changes.
2. **The replay.** The report, then thresholds agreed with Richard.
3. **The list, beside the old one.** Flags computed daily and shown to owners as a preview while the present At Risk tab stays.
4. **The switch.** The new list is the page; old At Risk and Quarantine go; actions and outcomes.
5. **The moves.** The money page; the leavings audience fact; the Win-back tab goes.
6. **Other readers** switch; old code and the snapshot cron retire.
7. **The brief.**

## Left to the builder

- Column types, indexes, how long rows are kept, and the cron's time.
- When a missing person counts as left (a person gone one day and back the next is neither a leave nor a join; two `ok` days running is the suggestion).
- Whether the replay is a script or a route, and the thresholds it yields.
- How the preview in phase 3 is shown.
- Whether the phone screen keeps its present shape fed from the record or changes; the mobile rules apply either way.
- Whether the single-member Glofox read carries the `contract` object too. If it does, the member sync fills `leaving_on` for members with no event on file.

## Calls made here (Claude's, for Richard to check)

1. A retention WhatsApp needs the member's WhatsApp marketing consent at the studio. This changes today's behaviour: 15 reachable active subscribers lose the button.
2. A member's own request to cancel puts them at the top of the list, beside a known end date.
3. Signals are judged on active members only. Paused members are off the list. A member who falls behind after being flagged stays on it with a mark; being behind opens nothing.
4. "Back training" means 4 classes in 30 days, not one visit.
5. Pack holders are not on this list at all.
6. Ten rows by default. No euro totals on the page.
7. "Not at risk" holds for 90 days for the same reason. Nothing is dismissed for ever.
8. `leaving` opens 45 days before a known end date.
9. Linked accounts make one row per person, with attendance combined.
10. "Behind on payment" is the business brief's definition (the locked state at Glofox). At Hatch Street a member both billing and past due counts as behind only, so the weekly brief's Active number there falls by that overlap (1 subscription today).
11. A signal opens a flag at twice the base rate or better. Hatch Street starts on Stillorgan's thresholds.
12. The page keeps its address and permission; the money page shares the permission.
13. The brief is weekly.

## Recorded for the money page's own project

- Two definitions of behind on payment: 24 people by open past-due invoices, 21 by the locked state on 11 Dec, 11 on both. `docs/rules/integrations.md` says never to compute amounts owed from `glofox_invoices`; the Overdue tab, the Business "In arrears" card and the daily briefing do.
- 6 of 7 locked memberships in recent Glofox events are on a 3-month plan: the term renewal is where payment fails.
- 95 of 102 "awaiting authorization" rows are over 30 days old.
- "Refresh from Glofox" re-reads the member, not the invoices, so it cannot clear an Overdue row it says it clears.
- Any unpaid fee lights "Payment overdue" on the profile with the words "Membership locked in Glofox".
- "Payment slipping" reads a date only the invoice webhook writes, and a reminder sent from it has no invoice, so the pre-send check passes it without asking Glofox.
- The daily briefing labels the amount owed "per month at risk".
- The Payment reminders card names the Glofox reminder template at a un1t.online studio.
