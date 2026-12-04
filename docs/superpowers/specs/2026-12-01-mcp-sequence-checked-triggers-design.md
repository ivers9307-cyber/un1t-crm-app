# MCP sequence drafts: checked triggers (MCPSEQTRIGGER.1)

1 Dec 2026. Follows `2026-11-30-mcp-email-gaps-design.md`, part C.

## Why

`create_email_sequence_draft` and `update_email_sequence_draft` always left a
draft on the manual trigger, because the engine has no per-type check of a
trigger's config and a wrong one is silent (the sequence goes live and enrols
nobody). Richard, 1 Dec 2026, chose "simple checked triggers": Claude may set
one of a short FIXED list on a DRAFT, each checked against the studio's real
data. He rejected "any trigger the CRM offers". The sequence still stays a
draft until a person switches it on in the CRM.

## Richard's two calls (1 Dec 2026)

1. All four proposed triggers are in (plus manual, the default).
2. A pipeline stage that already has a follow-up: **save and warn**, naming it.

## The fixed list

One shape, used for input and returned by `get_email_sequence`:

| `trigger` | Engine `trigger_type` / `trigger_config` | Checked at this studio | Enrolment, as the runner does it |
|---|---|---|---|
| `{ type: "manual" }` | `manual` / `{}` | nothing | nobody, until a person enrols them |
| `{ type: "tag_added", tag }` | `tag_added` / `{ tag }` | `tag` is in the studio's tag vocabulary (`studioTagVocabulary`: a live tag on a contact there, or a built-in tag) | `triggerSequencesForTagsAdded`: the exact tag is added to a contact whose home studio this is |
| `{ type: "pipeline_stage_change", to_stage, from_stage? }` | `pipeline_stage_change` / `{ to_status, from_status? }` | each slug is a live stage on a switched-on board here (`loadStageCoverage`); `to_stage` is required | `triggerSequencesForPipelineStageChange`: the contact's stage moves to that slug. A person created straight onto a board's first stage has not moved |
| `{ type: "contact_created" }` | `contact_created` / `{}` | nothing to choose | `triggerSequencesForContactCreated`: staff, the website form, the assistant, Glofox's new-lead webhook; never an import or the nightly sync |
| `{ type: "paid_trial_purchased" }` | `paid_trial_checkout_purchased` or `un1t_paid_trial_purchased` / `{}` | the studio has exactly one kind of switched-on paid-trial board (`pipelines.module` `paid_trial` or `paid_trial_un1t`); the kind picks the engine type, as `ENTRY_TRIGGERS_BY_MODULE` does | the purchase sweeps (`trial-checkout-purchase-sweep.js`, `un1t-paid-trial-purchases.js`) |

Everything else the CRM offers stays out: its config is free text or its
enrolment has consequences this path cannot check (audience match's mass
enrolment and start confirmation, the webhook token, segments, bookings,
anniversaries, inactivity, races, orders, achievements, the abandoned checkout,
the un1t.online welcome).

## Rules

- Anything not on the list, a missing or unknown tag or stage, or an extra
  field: `invalid_input`, with a sentence naming the valid choices (and, for a
  tag or stage, the studio's real ones). Nothing is written.
- A failed read of the studio's tags or boards fails the call. It is never
  "unknown, so allowed".
- The tools never write `status`. The insert is `'draft'`; the update stays
  pinned to `status = 'draft'` in the write itself. A sequence that is active,
  paused or archived is refused as before, and so is a board's own follow-up.
- A draft whose trigger was set in the CRM to something outside the list is
  not changed here (`conflict`): its config is something this tool cannot
  express. `get_email_sequence` shows it as `{ type: "set_in_crm", crm_trigger }`.
- The trigger lives on the row (`trigger_type`, `trigger_config`); the publish
  route never writes it. When the draft has an unpublished graph, its
  `trigger` is kept in step.
- The library refuses to write a trigger type outside the list even if a
  caller skipped the check (`AGENT_TRIGGER_ENGINE_TYPES`).
- A stage that already has a follow-up (the board's own, in any state, or a
  live sequence aimed at it), or a slug that is on more than one board: saved,
  with a `warnings` list in the answer.
- Both doors (MCP `runTool`, the assistant's `tool-bridge.js`) run the same
  tool body; the studio comes from `ctx`.

## Where the code goes

- `src/lib/sequence-triggers-for-agents.js` (new): the list, `resolveAgentTrigger`
  (check and translate to engine columns), `describeAgentTrigger` (engine
  columns back to the agent shape).
- `src/lib/sequences-for-agents.js`: the insert and the pinned update accept an
  already-resolved trigger; the source-pinning test is updated to say so.
- The three tools, `list_email_sequences` (same type names), docs, changelog.

No migration.
