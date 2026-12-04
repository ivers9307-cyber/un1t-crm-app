# Email gaps from an agent (MCPWRITES.2) — design

Status: approved by Richard, 30 Nov 2026 ("Approved, build it"). Branched off `origin/main`
at `e4991f4a4`. Builds on
[`2026-11-12-mcp-email-campaigns-design.md`](2026-11-12-mcp-email-campaigns-design.md)
(MCPEMAIL.1), [`2026-11-13-mcp-email-campaigns-2-design.md`](2026-11-13-mcp-email-campaigns-2-design.md)
(MCPEMAIL.2) and [`2026-11-29-mcp-staff-writes-design.md`](2026-11-29-mcp-staff-writes-design.md).
Second of three pieces; class bookings (MCPWRITES.3) follows.

## Why

Richard asked for what Claude still cannot do with email that the CRM can.
Several items were non-goals or anti-goals in the two earlier designs. This
document reverses some of them, each on Richard's explicit say, and keeps the
one that matters most.

## What does not change

**No tool sends or schedules a campaign.** Release is only the signed-in press
on the approve page, for the content, audience and timing that were tested.
Richard, 29 Nov 2026: "not a fan of reversing the decision for approval in the
inbox." Every change below that alters what a campaign will send voids its
approval and returns it to draft, as today. The same idea is carried to
sequences: no tool makes a sequence send.

## Decisions Richard made (29–30 Nov 2026)

| Question | Decision | Reverses |
|---|---|---|
| Who received, opened, clicked | Yes: names with masked emails | MCPEMAIL.1 non-goal "recipient-level data"; MCPEMAIL.2 anti-goal stays in force for FULL addresses and phones |
| Pictures not yet in the library | An upload link to a signed-in CRM page; the file is dropped there from Mac or phone | MCPEMAIL.1 "no uploads from Claude" (still true: Claude never carries the file) |
| A body built in the CRM's visual editor | Claude may read its text and, when asked, REPLACE the whole body with its own blocks. No in-place edits | MCPEMAIL.2 non-goal "editing a CRM-built body" |
| Templates | Claude may create one, and edit one only when no sequence uses it | MCPEMAIL.2 non-goal |
| Sequences | Claude may read them and their numbers and build or change a DRAFT with email steps. Switching one on, and changing a live one, stay in the CRM | MCPEMAIL.1 non-goal |

Stated to Richard and not objected to (30 Nov): a subject A/B test may be set
up from Claude and is shown on the test email and approve page; a segment may
be deleted only when no sequence starts from it; host campaigns stay out.

## Goals

- Each new ability goes through the MCP door and the `email` permission gate
  the existing email tools use, plus the CRM's own extra gate where it has one.
- Nothing here lets an email reach a member without a signed-in person's press
  in the CRM: the approve page for campaigns, the builder's publish for
  sequences.
- Addresses stay masked and phones stay out, everywhere.

## Non-goals

Host campaigns. WhatsApp or SMS steps in a sequence. Enrolling anyone in a
sequence. Activating, pausing, archiving or deleting a sequence. Deleting a
template. In-place edits to a visual-editor design. Full email addresses. The
in-app assistant (none of these tools is bridged).

## Anti-goals

- A tool call that causes a send: a campaign released, a sequence activated or
  published, a live sequence's content changed (directly, or through a
  template it reads).
- A body whose saved visual design and sent HTML disagree after Claude touched
  it.
- A member receiving raw `{{placeholders}}`.
- A file reaching the library without the CRM's size and type checks.

## Approaches

1. **Reuse the CRM's code, fence in lib modules (chosen).** Reads and writes
   on `email_*` and sequence tables live in lib files outside
   `src/lib/agent-tools/` (the guard forbids those tables in tool files, and
   that stays). Where a route's write is inline it moves into a shared lib
   function, as MCPWRITES.1 did.
2. **Open the guard's table rule to the tools.** Fewer files, but the guard is
   the floor that kept recipient data out; widening it by pattern invites
   drift.
3. **One big PR.** Rejected for size: three PRs (A, B, C below), each usable
   alone.

Richard handed over the how; this is Claude's pick.

## Part A — results, A/B, segments, rewrite (PR 1, no migration)

### `list_email_recipients` `{ campaign_id, show?: 'all'|'opened'|'clicked'|'not_opened'|'bounced' }`

Up to 50 rows for a campaign at the studio: the contact's name as the CRM's
sent page shows it, the email through `maskEmail` (`src/lib/audience-preview.js`),
sent time, opened, clicked, bounced. No contact id, no phone, no full address.
Says it is capped and gives the totals beside it (from
`loadCampaignRecipientStats`, as `get_email_campaign` does). The read lives in
a new `src/lib/campaign-recipients-for-agents.js`, called only after the
campaign is resolved at the studio (`loadCampaignAtStudio`), and reads
`campaign_recipients` joined to `contacts(name, email)`; it does not read
`email_sends`.

### Subject A/B test

`create_email_draft` / `update_email_draft` gain
`ab_test: { subject_b, test_pct, wait_hours } | null` with the CRM's own
bounds (`src/lib/campaign-session-schemas.js`: 5–50 %, 1–24 h); `subject_b` is
validated like a subject. `agentReleaseBlocker` stops blocking A/B. The test
email banner, the approve page and its button say it in one sentence
(`abSummary`, beside `resendSummary`): "Tests two subjects on N % of the
audience, then sends the better one to the rest after H hours: A "…" / B "…"."
The three `ab_*` fields are already in `APPROVAL_CONTENT_FIELDS`. If the CRM
refuses A/B together with a resend, so do the tools; otherwise both summaries
show. `get_email_campaign` reports the test and, once decided, the winner.

### `delete_email_segment` `{ segment_id }`

Gate `canWriteSegmentsAt`. Refused when `countSequencesUsingSegment` is above
zero, and refused (never "zero") when that count cannot be read. The delete
moves from `DELETE /api/contacts/segments/[id]` into a lib function both call;
the route keeps its looser rule. Campaigns copied the filter at save, so none
changes.

### Rewrite a CRM-built body

- `get_email_campaign` returns `body_text` for a body Claude cannot edit: the
  HTML reduced to plain text (headings, paragraphs, link targets), capped at
  20,000 characters, so Claude can rewrite it faithfully.
- `update_email_draft` accepts `blocks` on such a campaign only with
  `replace_body: true`. It renders the blocks, writes `html_content` and
  `agent_blocks`, and sets `design_json` to null in the same write, so the
  CRM opens it in code view and no stale design can overwrite it. The result
  says the designed layout was dropped. Without the flag the existing refusal
  stands, now naming the flag. The description tells Claude to say what will
  be lost and get a yes first.

## Part B — pictures and templates (PR 2, one migration)

### `request_email_image_upload` `{}`

Returns a link to a new signed-in page, `/communications/email-images/upload`
with the studio in the query. It is not on any public allowlist: a signed-out
visitor goes through `/login` and back. No token: the page judges the session.
The page shows the studio name and one drop zone; it accepts png, jpeg and
webp up to 5 MB each, uploads through the existing direct-to-Storage signed
flow (`src/lib/landing-media-upload.js`, bucket `branding`) into the studio's
library so `list_email_images` returns it, and lists what was just added.
Gate for the tool, the page and its route: the `email` permission at that
studio (Claude's call: the people who send email may add its pictures). The
new writer is added to `tests/branding-bucket-guard.test.js`'s list. The tool
never receives or returns a file.

### Templates

- `create_email_template` `{ name, description?, category?, subject?, blocks }`:
  a studio template rendered from blocks, `design_json` null. Category may not
  be `transactional` or `reminder`. Merge tags are checked as for a campaign.
- `update_email_template` `{ template_id, name?, description?, subject?, blocks?, replace_body? }`:
  only a template `list_email_templates` would show (so never a booking,
  reminder or purchase template), and only when **nothing automatic reads
  it**: no `sequence_steps.template_id`, and no email node in any sequence's
  `graph` or `draft_graph`, at this studio, whatever the sequence's status.
  An unreadable check refuses. A body Claude did not write needs
  `replace_body: true`, as for campaigns.
- New column `email_templates.agent_blocks jsonb` (nullable), the same shape
  as `campaigns.agent_blocks`, so "edited in the CRM since" is detected the
  same way. The table is closed to clients (mig 683); the migration states
  that no grant is added. **Richard is asked before it is applied.**
- `list_email_templates` reports `editable_from_claude` and, when not, why.
- Reads and writes live in `src/lib/email-templates-for-agents.js`; the web
  routes' inline insert and update move into shared functions there or beside
  it. `TemplateCreateSchema` gains `subject` only if the route already
  ignores it harmlessly; otherwise the tool writes it through the lib alone.

## Part C — sequences (PR 3, no migration expected)

All table access in a new `src/lib/sequences-for-agents.js`.

- `list_email_sequences` `{ status? }`: id, name, status, trigger in plain
  words, step count, enrolment totals. Gate: `email` and `canBuildSequencesAt`.
- `get_email_sequence` `{ sequence_id }`: the published steps (type, wait,
  subject, body as text) and, if there is one, the unpublished draft; the
  trigger and audience; and for manager tier (the stats route's own rule) the
  numbers the CRM shows: enrolled, active, completed, exited, and per step
  sent, opened, clicked, bounced. The stats computation moves from
  `GET /api/sequences/[id]/stats` into a shared function. Counts only: no
  per-person rows.
- `create_email_sequence_draft` `{ name, description?, trigger? }`: the web
  route's own insert (moved to lib), status `draft`. `trigger` is validated by
  the route's schema; it does nothing until a person switches the sequence on.
- `update_email_sequence_draft` `{ sequence_id, name?, description?, trigger?, steps? }`:
  only when `status = 'draft'`, and never a follow-up-owned or retired
  sequence. `steps` is the whole ordered list and replaces the draft: each is
  `{ wait: { days?, hours? } }` or `{ email: { subject, blocks } | { subject?, template_id } }`.
  It is compiled to a linear graph and written to `draft_graph` only, through
  the graph route's own validation (`parseGraphShape`). Email bodies are
  rendered by `renderAgentEmail`; merge tags are checked (stricter than the
  CRM, which does not check them on this path). A draft that already holds
  something the tool cannot express (a WhatsApp or SMS step, a branch, a goal
  node) is refused with "edit this one in the CRM", never flattened.
- **What no tool does:** call `publishSequence` or the
  `publish_sequence_steps` RPC, write `email_sequences.status` to anything but
  `'draft'` on insert, write `sequence_steps`, or enrol anyone. A new rule in
  `tests/agent-tools-guard.test.js` pins the first, second and fourth by name,
  and a test on the lib pins that its only writes are the insert and
  `draft_graph`/name/description/trigger on a row filtered to `status 'draft'`.
- The result of every write says the sequence is a draft and is switched on in
  the CRM's sequence builder.

## Constraints

- Two-doors rule; studio, person and reach from `ctx`. Same `not_found` for
  another studio's id and a random uuid.
- `tests/agent-tools-guard.test.js` keeps its forbidden-table rule; the new lib
  files are outside the scanned folder and each gets its own test that every
  query carries the studio.
- Guard rule 6 (campaign status only `'draft'`, no `releaseCampaign`) passes
  unchanged. `APPROVAL_CONTENT_FIELDS` is unchanged.
- Route moves are moves: existing route tests pass unedited.
- Named columns, awaited and judged writes, `uuidLike`, 1,000-row paging on
  the in-use scans.
- CLAUDE.md, `docs/rules/data-access.md` and `INTEGRATIONS.md` are updated:
  the MCPEMAIL.1/.2 sentences that say "no recipient-level data", "A/B tests
  are never released from an approval" and "no tool deletes a segment" are
  rewritten to what is now true.

## Known limits

- A recipient list is 50 rows; the CSV export stays in the CRM (owners).
- After a rewrite the campaign or template no longer opens in the visual
  editor.
- Claude cannot switch a sequence on, so a sequence built in Claude always
  ends with a visit to the CRM.
- The upload page is one extra tap; Claude cannot see a picture land until it
  calls `list_email_images` again.

## Corrections after the reviewer read the design (30 Nov 2026)

Where these differ from the text above, these win.

1. **Template names.** The purchase, trial and app sign-in emails find their
   template BY NAME at the studio (`EXCLUDED_TEMPLATE_NAMES`). Creating or
   renaming a template to one of those names would make it an automatic email
   with no press. `create_email_template` and a rename refuse any such name
   (trimmed, case-insensitive).
2. **Template editor.** `TemplateEditor.jsx` always opens the visual canvas,
   so saving a Claude-written template in the CRM would wipe its body. PR 2
   gives it the campaign editor's rule (no design means code view), with a
   test.
3. **Pictures.** The library Claude lists is the landing-page media folder,
   which needs the `landing_page` permission to read. So uploading needs
   `email` AND `landing_page` at the studio (Claude's call: never wider than
   today's library). A direct upload cannot be size-checked beforehand, so the
   page's confirm step reads the stored object and deletes it if it is not a
   png, jpeg or webp of at most 5 MB; only image extensions are minted.
4. **A/B test.**
   - The tests that pin "A/B is refused" and the exact "edited in the CRM"
     sentence are edited to the new behaviour; "existing tests pass unedited"
     applies to the route moves only.
   - With A/B on and no resend subject, the resend sentence says "the winning
     subject".
   - Under 3 people there is no test (the sender sends A at once); the summary
     is worded from the tested audience count and says so. The rollout test
     uses at least 3 test contacts.
   - The outcome is reported with `decideAbOutcome` (a winner of "a" can also
     mean inconclusive), and `ab_winner` joins `CAMPAIGN_COLS`.
5. **Sequence trigger.** It lives on the row, not the graph. The tool writes
   `trigger_type` / `trigger_config` on a draft row, mirrors them into
   `draft_graph.trigger`, validates the config with the builder's per-type
   rules (`src/lib/sequences/graph/validate.js`), and does not offer the
   `webhook` trigger (it mints a token).
6. **Guard.** `campaign_recipients`, `sequence_steps` and
   `sequence_enrollments` join the guard's forbidden-table rule, so "lib only"
   is enforced. Every tool, including those shown with `{}`, takes the
   optional `studio_id`.
7. The doc sentences to rewrite are in `docs/rules/data-access.md` and
   `docs/architecture/INTEGRATIONS.md`.

## Changed while building part C (30 Nov 2026)

- **Claude does not set a sequence's trigger.** The design said it could (call
  4, correction 5), validated by "the builder's per-type rules". Those rules do
  not exist: `validate.js` checks steps, not trigger config, and the engine
  silently skips a sequence whose config is wrong. So a draft made from Claude
  always has the `manual` trigger, and the person chooses what starts it in the
  builder when they switch it on. This is narrower than what Richard was shown;
  it is flagged to him with the pull request. **Superseded 1 Dec 2026:** Richard
  chose a fixed, checked list; see
  `2026-12-01-mcp-sequence-checked-triggers-design.md`.
- `get_email_sequence` and `GET /api/sequences/[id]/stats` share
  `loadSequenceStats` (`src/lib/sequences/stats.js`).
- An email step written as blocks keeps its blocks in the node's config
  (`agent_blocks`), which the graph schema passes through.

## Calls Claude made (change if wrong)

1. Recipient rows show the contact's full name as the CRM's sent page does.
2. Pictures may be uploaded by anyone with the `email` and `landing_page`
   permissions at the studio; png, jpeg, webp; 5 MB.
3. A template is "in use" if any sequence at the studio references it, in any
   status, published or draft.
4. Claude may set a draft sequence's trigger; it has no effect until a person
   publishes.
5. Sequence steps from Claude are a straight line of emails and waits; steps
   are replaced as a whole list, not edited one by one.
6. Sequence numbers are shown to manager tier only, as in the CRM.
7. Three PRs: A, B, C in that order.

## Left to the builder

Names, output shapes, page layout, wording of new refusals, how plain text is
derived from HTML, whether sequence email nodes keep their blocks in node
config (if the graph schema passes it through) or only the rendered HTML.

## Rollout

Part B's migration before its deploy, after Richard's yes. First use at Test
Studio or on Richard's own contact only: list recipients of the 13 Nov test
campaign; an A/B test to Richard alone; upload one picture from a phone;
save a template and edit it; build a two-step draft sequence and open it in
the builder.
