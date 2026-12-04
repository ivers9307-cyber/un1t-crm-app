# Per-location communication preferences (LOCCOMMS.1)

**Date:** 2026-08-06
**Status:** Design approved, not yet built
**Origin:** Fallout from LEADCAP.1 (PR #1229) — see "Why this exists"

---

## Why this exists

Hatch Street is a **standalone business** that happens to share an organisation with
Stillorgan. Today the CRM cannot express that. Marketing consent lives in
`contact_preferences`, keyed on `contact_id` **alone** — one set of preferences per
person for the entire estate. A person is either subscribed to "UN1T" or not.

Two concrete failures made this urgent.

**1. Consent cannot be scoped, so restoring it over-grants.** Recovering leads lost to
LEADCAP.1 meant restoring the email consent two people gave on the Hatch Street waitlist
form. Because preferences are global, flipping `email_marketing` re-subscribed them to
**Stillorgan** as well — which they had opted out of in May. The consent they actually
gave was *"hear from UN1T about the Hatch Street launch"*: specific to one business. The
schema had no way to record that, and `applyFormMarketingConsent` would have done the
identical thing had the form worked. There was no correct state available: global-on
over-grants Stillorgan, global-off drops them from the launch they asked for.
(Both were reverted to their pre-change state on 2026-08-06 pending this work; their
Hatch Street `hatch-founding-member` tags were retained as the evidence of intent.)

**2. Location lists silently under-deliver.** `buildAudienceQueryAsync` (`postmark.js`)
and its WhatsApp equivalent hard-filter `.eq('location_id', locationId)` on **contacts**.
So a Hatch Street campaign reaches only people whose *contact row* sits at Hatch. Measured
2026-08-06:

| Metric | Count |
|---|---|
| Contacts tagged `hatch-founding-member` (all Hatch-scoped) | **81** |
| …whose contact row is at Hatch Street | 58 |
| …whose contact row is elsewhere (Stillorgan) → **silently unreachable** | **23** |

19 of those 23 were tagged **8–21 June**, before PR #709 removed the cross-location
fallback — i.e. this gap predates the LEADCAP.1 incident and has been quietly shrinking
the launch list ever since. **28% of the founding-member audience would receive nothing,
with no error and no warning.**

Both failures are the same root error as LEADCAP.1 itself: **location is the wrong axis.**
A contact belongs to an organisation; a *communication relationship* belongs to a location.

### Trap: `contact_preferences.location_id` already exists and is a decoy

The table **already has a `location_id` column**, populated on 8,476 of 8,557 rows,
indexed, with an FK to `locations`. Do not mistake this for a working per-location model
and do not try to repurpose it. The table carries a hard **`UNIQUE (contact_id)`**
constraint, so it structurally cannot hold more than one row per person — verified live:
8,557 rows across 8,557 distinct contacts, zero extras. The column is a denormalised copy
of `contacts.location_id`, not a second key.

Nothing in `src/` reads it (verified 2026-08-06). Dropping the unique constraint to
repurpose the table was considered and rejected: `applyFormMarketingConsent` upserts with
`onConflict: 'contact_id'` and `unsubscribe_token` is unique per contact, so both would
need reworking under a composite key — more risk than an additive new table, for no gain.

### Live baseline (measured 2026-08-06)

| Fact | Count | Consequence for the backfill |
|---|---|---|
| `contacts` | 8,558 | Target row count for the new table |
| `contact_preferences` rows | 8,557 | Source for the three booleans |
| Contacts with **no** preferences row | **1** | Must still get a row, defaulting true — see migration step 2 |
| Contacts with **NULL** `location_id` | **3** | Cannot be given a location row. They are already unreachable by every campaign (`buildAudienceQueryAsync` filters `.eq('location_id', …)`), so skipping them preserves behaviour exactly — but the migration must skip them **explicitly and assert the count**, never silently. |

### Prior art in this repo

Hosts already solve exactly this problem: `host_contacts` (membership of that sender's
list) plus `host_email_suppressions` (unsubscribe from that sender only), both independent
of global `contact_preferences`. This design generalises that proven idea to locations,
rather than inventing a new mechanism.

---

## Decisions taken

Recorded so implementers do not relitigate them.

| # | Decision | Rationale |
|---|---|---|
| 1 | **Per-location is authoritative; global keeps reputation only.** | A bounce is a fact about an email *address* and is true everywhere. Consent is a fact about a *relationship with one business*. Splitting them lets Hatch mail its own list even when that person left Stillorgan. |
| 2 | **Explicit opt-in per location. No auto-seeding from the org.** | A location's list contains only people who actively joined it. Launch marketing to the existing base is **a Stillorgan campaign about Hatch** — those people did consent to hear from Stillorgan. No new concept needed and no reliance on soft opt-in for cold leads. |
| 3 | **One-click unsubscribe removes the sending location only, then shows all lists.** | Satisfies the Gmail/Yahoo bulk-sender one-click mandate, makes the per-location model self-service, and gives an easy global exit so nobody reaches for the spam button — complaints damage the sending domain every location shares. |
| 3b | **A later opt-out beats an earlier location opt-in — unless it was an administrative correction rather than a customer decision.** (Richard, 2026-08-07) | Without an explicit rule the outcome is decided by the incidental location of the contact row: a tag-holder already at the location keeps their opt-out, an identical person at a sibling location gets seeded opted-in. Same evidence, opposite consent. The carve-out exists because the only post-tag opt-outs in the data are `leadcap1_scope_correction` — an administrative fix applied on 2026-08-07, not a withdrawal. The strict reading would have dropped the two people the recovery was for. Implemented as a **denylist**, so unknown sources count as genuine and fail safe. |
| 4 | **Single `contact_location_preferences` table** (over mirroring the two host tables, or a general `subscriber_lists` abstraction). | Same *shape* as today's `contact_preferences`, so the consent helper, sync triggers, `consent_log`, audience filter and both send paths translate by adding a location key rather than being rewritten. Covers all three channels uniformly. A general list abstraction is the eventual direction if Repset needs it — migrating working host code now is risk for no gain (YAGNI). |

---

## The model

```sql
create table contact_location_preferences (
  contact_id         uuid not null references contacts(id)  on delete cascade,
  location_id        uuid not null references locations(id) on delete cascade,
  email_marketing    boolean not null default true,
  sms_marketing      boolean not null default true,
  whatsapp_marketing boolean not null default true,
  subscribed_at      timestamptz not null default now(),
  source             text not null,   -- waitlist_form | class_booking | event_signup | operator | migration
  unsubscribed_at    timestamptz,
  updated_at         timestamptz not null default now(),
  primary key (contact_id, location_id)
);
```

**Semantics — the single most important paragraph in this document:**

- **Row absent = not on that location's list.** That location may never send to them.
  This is what makes Decision 2 real.
- Row present, channel `true` = mailable on that channel by that location.
- Channels default `true` *within a row* because **creating the row is the opt-in act**.
  A row with every channel false is meaningful history: "joined, then unsubscribed",
  distinguishable from "never joined".
- `unsubscribed_at` is set when the last channel goes false; cleared on re-subscribe.

The `contacts` row itself stays **shared and unmodified**. Nobody's `location_id` moves.
This matters: two of the five recovered people are current *Stillorgan* members, and
relocating them would misfile them out of the studio they actually train at.

### What stays global on `contacts`

| Field | Fate | Why |
|---|---|---|
| `email_status` | Narrows to `active \| bounced \| complained`. The value `unsubscribed` **retires**. | Bounce/complaint are address-level reputation. "Unsubscribed" is consent and moves per-location. |
| `email_suppressed_at` | Stays global | Inactivity suppression (mig 395) is an address-level hygiene fact. |
| `email_administrative` | **Stays global and person-level** | Booking confirmations and reminders. You cannot unsubscribe from a receipt, and it follows the transaction's location naturally. Explicitly called out so nobody assumes it moved. |

`consent_log` gains a nullable `location_id` (null = historical/global-era row).

---

## Read path (sends)

`buildAudienceQueryAsync` in `src/lib/postmark.js` and the equivalent in
`src/lib/whatsapp.js` currently open with:

```js
db.from('contacts').select(...).eq('location_id', locationId).eq(consentField, true)
```

> **SUPERSEDED 2026-08-07 — do NOT join.** `buildAudienceQuery` carries the CLASSIFY.1
> note: the codebase already tried inner-joining `contact_preferences` and moved to a
> denormalised column because of *"a long line of PostgREST embedded-resource bugs in the
> count path"* — `head:true` counts silently returning wrong numbers. `CLAUDE.md` records
> the same trap. A wrong count in the send path is a campaign that under- or over-sends
> with no error: the exact failure this programme exists to eliminate.
>
> Resolving ids and using `.in('id', …)` is closed too — that is the tag-filter pattern,
> deliberately bounded by `MAX_EXCLUSION_IDS` with a comment about *"blowing the
> URL-length limit"*. Stillorgan's membership is ~8,500 ids.
>
> **Decision (Richard, 2026-08-07): use a database VIEW.**
> `contact_location_audience` = `contacts` ⋈ `contact_location_preferences`, exposing every
> `contacts` column plus the **location's** channel flags under the *same names* and the
> row's `location_id`. Send paths keep doing **single-table filtering** — the very thing
> CLASSIFY.1 protects — just against the view:
> ```js
> db.from('contact_location_audience').eq('location_id', locationId).eq('email_marketing', true)
> ```
> No embeds, so the count-path bugs cannot recur. No id lists, so no URL limit. Every
> existing `applyAudienceFilter` filter works untouched because the column names are
> identical. `security_invoker = on`, matching `cron_health` / `tenant_cron_health`.
>
> **Three call sites**, not two: `postmark.js` (`buildAudienceQuery` AND
> `buildAudienceQueryAsync`), `whatsapp.js`, and `sms.js` — which still uses a
> `contact_preferences!inner(...)` embed, the shape email already abandoned.

The original (rejected) approach was to join the preference row directly:

- join `contact_location_preferences` on `contact_id`, `location_id = <sending location>`
- require the relevant channel `true`
- keep `email_status not in ('bounced','complained')` and `email_suppressed_at is null`

This single change makes lists genuinely per-location **and** fixes the 23 unreachable
people as a consequence — rather than by widening every campaign's audience to the org,
which was considered and rejected as it would silently broaden unrelated sends.

Tag filtering in `audience-filter.js` (`contactIdsForTag`) already scopes
`contact_tags.location_id` correctly and needs no change.

---

## Write path (capture)

`applyFormMarketingConsent` (`src/lib/marketing-consent.js`) gains a required
`locationId` and upserts the per-location row instead of the global one. Every caller
already knows its location:

- `/api/public/leads` — the studio resolved from `public_path`
- `/api/public/class-booking` — the class's location
- `/api/public/events/[slug]/register` — the event's location
- `/api/public/host-list/[slug]/subscribe` — leave on the host mechanism; unchanged

Upsert is idempotent: resubmitting a form re-subscribes **that location only** and clears
`unsubscribed_at`. It must never touch another location's row.

The ClassPass short-circuit (permanently opted out, mig 151) is preserved as-is.

---

## Unsubscribe and the preference centre

- The unsubscribe token carries `(contact_id, location_id)`.
- `List-Unsubscribe-Post` one-click sets **that location's** channels false and stamps
  `unsubscribed_at`. It must not touch other locations.
- The response redirects to `/preferences/[token]`, which lists **every location list the
  person is on**, each with per-channel toggles, plus one "unsubscribe from everything"
  control that writes false across all their rows.
- Email footers must name the business:
  *"You're receiving this because you joined the UN1T Hatch Street list."*
  Generic "you subscribed to UN1T" wording is what generates complaints under a
  per-location model.

---

## Migration and backfill

Forward-only, applied via Supabase MCP against `iyvtbjjxdggiadzwwvdj`, `get_advisors`
after DDL. **Day one must be a zero-behaviour-change event for Stillorgan.**

1. Create `contact_location_preferences`; add `consent_log.location_id`. Nothing reads it.
2. **Backfill**: one row for **every contact**, at that contact's current
   `contacts.location_id`, `source='migration'`.
   - Contact **has** a `contact_preferences` row → copy its three marketing booleans and
     use its timestamp for `subscribed_at`.
   - Contact has **no** preferences row → default all three to `true`, `subscribed_at` =
     `contacts.created_at`. This is not a widening: `applyFormMarketingConsent` already
     treats a missing row as opted-in (`const current = pref ? !!pref[ch] : true`), so
     copying that default preserves today's behaviour exactly. Backfilling only the
     contacts that happen to have a row would silently make everyone else unreachable —
     the same class of failure this whole programme exists to fix.
3. **Retire the `unsubscribed` status — in PR 3, NOT PR 1.** The backfill *reads*
   `email_status='unsubscribed'` to derive per-location consent but must leave the column
   alone, because `email_status` is a hard suppressor in code the send-path analysis
   missed: `/api/contacts/[id]/email` gates manual staff sends on
   `BLOCKED_EMAIL_STATUSES` and **never fetches `email_marketing` at all**, so
   `email_status` is its only consent check. The "email blocked" badge on the contact
   page and in `ContactDrawer`, plus `booking-confirmations.js` and
   `event-attendee-reminders.js`, read it too. Flipping 2,680 rows before those readers
   change would silently un-block manual sends to everyone who unsubscribed. The flip
   ships in the same deploy as the readers that stop consuming it, and
   `bounced`/`complained` stay untouched throughout.
4. **Seed Hatch Street** from evidence already in the database: for every holder of an
   active `hatch-founding-member` tag scoped to Hatch, insert a Hatch row with
   `source='waitlist_form'` and `subscribed_at = contact_tags.added_at`. This covers all
   81, including the 23 whose contact row is elsewhere.
5. `contact_preferences` stays on disk, stops being read, is `COMMENT`-marked
   `DEPRECATED (mig N)`, and drops in a later migration — per the repo's deprecation
   convention, so code can roll back without DB action.

**Eden Example and Drew Sample resolve correctly and automatically**: step 2 gives
each a Stillorgan row with `email_marketing=false` (their real May opt-out), step 4 gives
each a Hatch row opted in (their real July waitlist consent). Opted into Hatch, not
Stillorgan — derived from recorded evidence rather than anyone's judgement. No manual
fix-ups needed, and none should be applied ahead of the migration.

---

## Sequencing

Five PRs. Each ships independently and leaves the system working.

| PR | Scope | Risk |
|---|---|---|
| 1 | Schema, backfill, `consent_log.location_id`. No reads. | Low — additive |
| 2 | Capture path writes per-location (dual-write; global still authoritative) | Low |
| 3 | **Send paths cut over to per-location** (view + reconcile). **`email_status` is NOT touched** | **High — see below** |
| 4 | Unsubscribe token, one-click, preference centre, `List-Unsubscribe` headers, **and the `email_status` retirement** | Medium |
| 5 | Audience builder + `AUDIENCE_FIELDS`; deprecate `contact_preferences` and the denormalised columns | Medium |

### Scope correction 2026-08-07 — the `email_status` retirement moves to PR 4

PR 3 was going to bundle the send-path cutover *and* the retirement of
`email_status='unsubscribed'`. Enumerating the readers showed that is too much for one
PR, and the two are separable concerns:

- **PR 3** changes who receives a *broadcast*. Read path only.
- The `email_status` retirement changes who can receive a *manual staff email*, and it
  touches five readers (`/api/contacts/[id]/email`, the contact page and `ContactDrawer`
  badges, `booking-confirmations.js`, `event-attendee-reminders.js`) plus four writers.

Bundling them means one PR that can break both broadcast **and** manual sends at once.
Worse, the retirement is only *coherent* once unsubscribe is per-location: today
`email_status='unsubscribed'` is ambiguous under the new model — unsubscribed from
*which* business? — so it belongs with the PR 4 work that makes that question answerable.

Leaving it in place through PR 3 is safe: it is a redundant belt-and-braces guard that
blocks manual sends to people who opted out, which is the conservative direction.

### PR 3 is the sharp edge

A backfill that misses anyone means campaigns **silently under-send** — precisely the
failure mode of the incident that prompted this work. Gate the cutover on:

- row-count parity: every contact **with a non-null `location_id`** has ≥1 location row —
  assert `count(distinct contact_id) == count(contacts where location_id is not null)`
  (8,555 as of 2026-08-06), and assert the 3 null-location contacts are the only omissions
- **audience-count parity**: for every existing campaign/segment, compute the audience
  under the old and new query and require an **exact match**, except the Hatch Street
  list, which must grow by exactly the 23 known cases
- a per-location isolation check: opt out of A, assert still reachable from B

Do not merge PR 3 on green unit tests alone; these are live-data assertions.

### The drift window — PR 3 MUST re-reconcile before cutover

PR 1 backfills a snapshot. Until PR 2 ships dual-writes, every opt-out still goes
**only** into `contact_preferences` via the existing `applyFormMarketingConsent` path.
Those people are then invisible to `contact_location_preferences`, so a straight cutover
at PR 3 would **re-subscribe everyone who unsubscribed during the window** — silently,
and at a scale set by however long the window lasts. On current volumes there are ~5,110
email opt-outs on file, and the rate is not zero.

The same applies to contacts *created* during the window: they get a
`contact_preferences` row from the mig 005 trigger but no location row, so they would
become unreachable — the mirror-image failure.

**PR 3 must therefore begin by re-reconciling, and `ON CONFLICT DO NOTHING` will not do
it.** The mig 488 inserts leave every pre-existing row exactly as it was — which is
precisely the population that needs correcting — so re-running them is a no-op for their
entire target. The reconcile must be `ON CONFLICT ... DO UPDATE`, and it must be
**one-directional: it may only turn channels OFF, never on**, or it will clobber the
per-location opt-ins PR 2 has been capturing. Roughly:

```sql
on conflict (contact_id, location_id) do update
   set email_marketing = contact_location_preferences.email_marketing and excluded.email_marketing
```

Only then cut the read path over, with the parity assertions running *after* the delta.
Treat this as a hard requirement of PR 3, not an optimisation — it is the single most
likely way for this programme to lose someone's consent.

**Strictly better alternative worth costing first:** ship a
`sync_contact_location_preferences` trigger on `contact_preferences` in PR 2, mirroring
the existing mig 155 trigger. That closes the window outright rather than reconciling
after the fact, and removes the need to get the one-directional merge exactly right.

Note also that until PR 2 lands, `applyFormMarketingConsent` keeps writing
`email_status='unsubscribed'`, so that value will reappear after mig 487 retires it.
That is expected and harmless (nothing reads it for consent once PR 3 lands), but it
means the "no `unsubscribed` remains" assertion proves state at migration time only.

---

## Known wrinkles

- **`contacts.email_marketing` / `whatsapp_marketing` / `email_administrative`** are
  denormalised columns maintained by triggers on `contact_preferences`
  (`sync_contacts_email_marketing_trigger` et al). They are read by audience filters and
  the 1,000-row pagination patterns. Per-location they become meaningless. Keep them
  during transition with the meaning "opted into **any** location", then drop in PR 5
  along with their triggers.
- **`AUDIENCE_FIELDS`** exposes `email_marketing` as a filterable field. Under the new
  model the field must resolve against the audience's own location, not the contact.
- **Sequences and automations** that check consent must resolve it for the sequence's
  location.
- **Host lists are out of scope.** They keep their own mechanism.

---

## Testing

- Backfill parity: row counts plus spot-diffs on a sample including opted-out contacts
- Audience-count parity old-vs-new per existing campaign (the PR 3 gate)
- Isolation: opt out of location A → still reachable from B; and the converse
- One-click unsubscribe touches exactly one location's row
- Reputation is still global: a `bounced` address is excluded from **every** location
- `email_administrative` unaffected by any per-location opt-out
- Form resubmission is idempotent and never touches a sibling location

---

## Out of scope

- Generalising hosts and locations into one `subscriber_lists` abstraction (Approach 3).
  Revisit if Repset multi-tenancy needs it.
- An org-level "UN1T Group" list. Decision 2 makes it unnecessary: brand announcements go
  to the relevant location's list.
- Changing `contacts_email_unique`. One email still means one contact row estate-wide;
  this design deliberately works **with** that constraint rather than against it.
