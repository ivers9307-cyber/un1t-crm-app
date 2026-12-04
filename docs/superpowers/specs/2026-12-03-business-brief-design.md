# Weekly business brief (BIZBRIEF.1)

Date: 3 Dec 2026. Asked for by Richard on 2 Dec 2026: "a studio business brief that shows studio performance and business changes week over week, pauses, delinquencies, active membership base and how member numbers are changing". He approved the proposed layout with two changes: no names (quantities, and whether each is up or down), and no revenue.

## Why

The morning sales brief says who to speak to today. Nothing tells the owner, once a week, how the studio itself moved: whether the member base grew, how many are paused, how many are behind on payment.

## Goals

- One brief per studio per week (the job's day and time are the owner's; Monday morning is the intent) on the existing rails: the CRM page, the email and the phone screen.
- Each number as it stands against the week before, with "up", "down" or "no change".
- Counts only. No name, no contact detail, no money.

## Not in this change

- Revenue or money owed (Richard: leave it out).
- Class pack sales and trial conversion as events (pack holders are shown as a standing count; trials bought on the website as a count).
- Fill rate, per-coach numbers, lead sources, ads.
- A chart. The four-week trend is a line of four numbers.

## Anti-goals

- A number that is a guess. A read that fails has no line and no tile, and the brief says something could not be read. Unknown is never zero.
- A comparison with a week nobody recorded: it says "no figure for last week yet".
- The model stating a cause, a forecast or advice.

## Approaches

1. **A new job kind and one new read-only tool on the studio agents rails (chosen).** Reuses the schedule, the list of readers, the page, the email, the push and the cost ceilings. The numbers come from one tool, `get_business_metrics`, which an owner's own agent can also call.
2. A new cron and its own email. Rejected: a second scheduler, recipient list and renderer for the same kind of thing.
3. Extend the existing morning briefing (`morning-briefing.js`). Rejected: that is daily, per person and already long; week over week is a different question.

## Design

**Definitions.** Three counts that do not overlap, by the studio's own platform (never its name):

| | Glofox studio | un1t.online studio |
|---|---|---|
| Active | recurring member, state `active` | a subscription that is billing (`isActiveRecurring`) |
| Paused | recurring member, state `paused` | a paused subscription and none billing |
| Behind on payment | recurring member, state `locked` | the past-due read (`pastDue`) |

Glofox "behind" is the membership's locked state, never `glofox_invoices` (stale for what is owed).

**Week.** "This week" is the seven local days that end yesterday; "last week" the seven before. On a Monday that is Monday to Sunday.

**Standing numbers** (active, paused, behind, pack holders): now is read live; a week ago is the nightly `membership_snapshots` row dated seven days before today. Migration 898 adds `paused` and `behind` to that table and the nightly cron records them, so their history starts the night it is applied. Until a week of it exists those two say "no figure for last week yet".

**Flows** (joined, cancelled, pauses started and ended, fell behind, cleared): Glofox from `membership_transitions`; un1t.online from first `sub_initial` sales, `contact_studios.membership_ended_at`, `paused_at` and `past_due_at`. un1t.online keeps no record of a pause or a debt that has ended, so "back from a pause" and "cleared" have no line there, and "started" and "fell behind" see only what is still running.

**Activity**: attended class bookings, classes run (not cancelled), trials paid for on the website (`trial_purchases`), new `contact_studios` rows.

**The document.** A report: groups of tiles and lines, no people. `layout.report: true` makes the doc never empty and never "the plain list", stores `report: true`, gives the push its headline, and lets the runner ask the model with the groups' own lines. The model writes the summary only.

**Permission.** The tool is gated on the Business dashboard permission at the studio. A studio agent whose role is Staff does not have it by default: the owner ticks it on the agent's Permissions before adding the job.

## Tasks

1. Migrations 897 (kind) and 898 (snapshot columns). Apply both BEFORE the deploy.
2. Seam reads `memberStanding`, `memberWeekFlows` for both platforms; the nightly cron records paused and behind.
3. `loadBusinessMetrics`, the tool, the job kind.
4. Report support in the doc, the runner and the push.
5. Tests, docs, checks, PR. No `shared/` or `mobile/` change: no OTA.
