# Morning sales brief, second layout (SALESBRIEF.2)

Date: 2 Dec 2026. Approved by Richard from the mock-up `docs/mockups/sales-brief-email-v2.html` ("Yes, build it").

## Why

The first brief (MCPAGENT.3) lists, class by class, the booked people worth a sales conversation. Two days of real briefs showed four problems:

1. It only sees people booked in today. A person on a trial who has nothing booked, or who missed their first class, drops out of sight on the day they most need a message.
2. A trial card does not say what staff manage a trial by: which day of the trial it is, when it ends, whether another class is booked.
3. Most of the email is empty headings (seven of eight classes "Nobody to flag" at Stillorgan on 2 Dec).
4. It flagged pack customers as sales leads: two people holding class packs as "Tried a trial before", and one who bought a 30 class pack two days earlier as on the trial.

## Goals

- Staff can see, each morning, who to speak to in the room, who to message because they are not booked in, and what happened to the people on the last brief.
- A person who holds a class pack with credits to spare is not on the brief.
- Every new line is a fact code read from the CRM. The model still supplies only one line of advice per person and the summary.

## Not in this change

- The "Offer" panel from the mock-up (which live offer to name for which person). Mia's rule applies: a price or an end date only from the live offers reader. Its own piece.
- The progress bar on a trial card (the trial line says the same in words).
- A second run later in the day for late bookings.
- Boards, audience filters and Mia reading any of this.

## Anti-goals

- A reason, a date or a count that is a guess. A read that fails leaves its line off and is named in `unknown_reads`, as today.
- A member, a sister-studio member or an aggregator visitor on any section.
- A customer's name in the push or the subject line.

## Approaches

1. **Extend the one tool and the one snapshot pass (chosen).** `list_conversion_targets` also answers who to chase and, when handed the last brief's people, what happened to them. One read of each table for everyone concerned, one door call, one place that decides who is a member.
2. A second tool for chase and a third for outcomes. Cleaner names, but three snapshot passes over mostly the same people and three places for the membership floor to drift.
3. Compute "yesterday" by classifying yesterday's roster again. Rejected: facts are read as of now, so a person who joined yesterday is a member today and vanishes, which is the one thing the section must count.

## Design

### Accuracy fixes (classifier and snapshots)

- `past_trialist` needs `is_pack_holder !== true`. A pack holder is described by their pack: `pack_low` when it is low, otherwise no reason.
- un1t.online: a paid class pack bought on or after the day a landing-page or platform trial started means the person has converted. The snapshot carries `converted: { on }`; the classifier gives a converted person no trial reason and no `past_trialist`. (At a Glofox studio a pack cannot be dated against a trial; unchanged.)

### New facts on a person

- `Trial: day N, ends Fri 4 Dec` (either half alone when the other is unknown), first among the facts, for a person on a trial.
- `Booked after today: N classes` when N > 0.
- Alerts (amber chips, apart from the neutral reason chips): `Nothing booked after today` (only for a person on a trial or at their first ever class, and only when the count is a known zero), and the two urgent reasons (`Trial ends ...`, `Final trial class`) move from neutral to amber.

### Chase today

People not booked into any class today, with nothing booked later, who are worth a message. Candidates: anyone with a live booking at the studio in the last `CHASE_LOOKBACK_DAYS` (14) days, and anyone with a paid `trial_purchases` row at the studio in that time. Members (here or at a sister studio) are dropped before any per-person read. A candidate is listed when the ordinary classifier flags them and they are either on a trial today or have never attended a class. Alerts: `Missed first class, Tue 1 Dec` (they were booked, the class has attendance recorded, they are not marked attended), `No class attended yet`, `Nothing booked`. Fact: `Last class: Tue 1 Dec 07:00 HAUL` with `came`, `missed` or nothing. At most 15, the rest counted. If the later-bookings read fails the section is left out and the read is named. With nobody to chase the section is left out and the count on top says 0.

Limit, stated: a trial sold at the desk or in the app to someone who has never booked is not seen until they book once.

### Last brief

`runAgentJob` hands a kind declared `usesPrevious: true` the people on the job's previous stored brief (class items only). The tool answers, by person: came, missed, attendance not recorded, became a member since, a note written since. Shown as four counts and up to two lines of names (`Missed: ...`, `No note yet: ...`). A count whose read failed is left out.

### The document

Generic additions to `BriefDoc`, all optional, all code-built:

- `headline` (the subject line's opening, counts only), `stats: [{ value, label }]` (the tiles),
- `sections: [{ id, title, sub }]`; a group names its section with `section_id`,
- a group may carry `stats` and `lines` (the last-brief block),
- an item may carry `alerts: string[]` and `contact_id` (the name links to `/contacts/<id>` on the web page and in the email; never on a model-written string).

`briefSections` (shared) returns the same fields as before plus `headline`, `stats` and `sections`, each with its shown groups and one folded line for classes with nobody to flag (`Nobody to flag: 06:00 HAUL, 07:00 HAUL`). The email, the web page and the phone screen render from `sections`. A brief stored before this change reads as one untitled section.

## Tasks

1. Classifier and snapshot accuracy fixes, with tests.
2. Later-booking counts, trial line, alerts.
3. Recent roster reader, chase candidates, chase classifier, tool output.
4. Previous-brief outcomes: runner read, tool input and output.
5. Doc model, shared view, email, web page, phone screen.
6. Job kind: sections, headline, stats, model instructions.
7. Docs (rules, changelog), checks, PR. Merging publishes an OTA (shared/ and mobile/ change): Richard's word only.
