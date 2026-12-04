# Staff writes from an agent (MCPWRITES.1) — design

Status: approved by Richard, 29 Nov 2026 ("approved, go ahead and build it"). Branched off `origin/main`
at `ffc08203a`. Builds on
[`2026-11-01-mcp-server-design.md`](2026-11-01-mcp-server-design.md) (MCP.1)
and [`2026-11-10-mcp-access-decouple-design.md`](2026-11-10-mcp-access-decouple-design.md).

This is the first of three pieces Richard asked for on 29 Nov 2026. The other
two get their own designs and pull requests: the email gaps (MCPWRITES.2) and
class bookings (MCPWRITES.3).

## Why

The staff MCP server has been live since 1 Nov 2026. Outside email, Claude can
make three writes: a shift, a contact, a task. Richard wants staff to be able
to do the everyday follow-through from Claude too: fix a contact's details,
move a pipeline card, tick a task off, and ask for or decide time off.

## Decisions Richard made (29 Nov 2026)

| Question | Decision |
|---|---|
| Order of the three pieces | Staff writes, then email gaps, then class bookings; one pull request each |
| Do these writes act at once | Yes, under the CRM's own rules, as the three existing writes do. Claude is told to check with the person in chat first |
| Time off | A request made from Claude still needs approval like any other. Whoever holds the approval permission can approve or reject it from Claude or from the CRM |

## Goals

- Six new tools through the existing MCP door (`runTool`: rate limit,
  `resolveStudio` on `mcp_access`, the organisation switch, one
  `mcp_tool_calls` row).
- Each tool is allowed for exactly the people the CRM's own button is allowed
  for at that studio, or fewer. Never more.
- Each tool runs the same code as the CRM's button, so validation, side
  effects (sequence triggers, notifications, audit rows, the allowance
  trigger) and refusals are the same.

## Non-goals

- Anything the CRM itself has no button for: editing, reassigning or deleting
  a task; moving a card on an automatic (derived) board.
- Consent, marketing preferences, a contact's home studio, merging or deleting
  a contact. Those are separate logged routes and stay in the CRM.
- Deciding a manager's request to cancel their own approved leave, taking
  someone else's approved leave out of force, or reopening a decided request.
  Those stay on the Time Off page.
- Unassigning the shifts that clash with approved leave. The tool reports the
  clashes; the person fixes the roster in the CRM (or with `create_shift`).
- The in-app assistant. None of the six is added to `BRIDGED_TOOL_NAMES`.
- Class bookings and email (the next two pieces).

## Anti-goals

- A tool that lets someone do from Claude what the CRM would refuse them.
- A second copy of a rule that can drift from the CRM's.
- A write that reports success when nothing was written, or failure when
  something was (the time-off "recorded as pending but approval failed" case
  must be reported as exactly that).
- Anyone deciding their own time off.

## Approaches

1. **Tools call the CRM's own code (chosen).** Where a route's logic is
   already a lib helper, the tool calls it. Where it is inline in a route
   handler, it moves into a lib function that returns a plain result, and the
   route becomes a thin wrapper that turns the result into its existing
   response. One copy; route behaviour and messages unchanged, pinned by the
   routes' existing tests.
2. **Tools re-implement the writes.** Less refactoring now, but two copies of
   the time-off and contact rules, which have each been fixed many times. This
   is what MCP.1 said not to do and what MCPEMAIL.1 undid for sends.
3. **Tools call the routes over HTTP.** The routes authenticate by session
   cookie and the proxy refuses an OAuth token everywhere but `/api/mcp`, on
   purpose. Ruled out.

Richard handed over the how; this is Claude's pick.

## The tools

All in `src/lib/agent-tools/`, `defineTool`, optional `studio_id`,
`writes: true`, listed in `index.js`. Every description says "confirm with the
user first and never retry on your own". A target that is missing, at another
studio, or in another organisation answers the same `not_found`.

### 1. `update_contact`

Input: `contact_id`, and any of `name`, `first_name`, `last_name`, `email`,
`phone`, `label`, `lead_source`, `add_tags`, `remove_tags`. At least one
field.

- Gate: a manager at the studio (`isManagerAt`) with the Contacts permission
  there.
- In `run`: the contact must be readable through `ctx`
  (`contactReadableAt`), **and** be at this studio (its home studio is this
  studio, or it has a `contact_studios` row here), checked directly as
  `create_activity` does, for everyone, a master included. Then
  `canEditContact` must pass. So a manager acting at Hatch cannot edit a
  Stillorgan-only contact by naming Hatch.
- Write: a new `updateContact(db, { id, oldRow, updates })` in
  `src/lib/contact-update.js`, moved out of `PUT /api/contacts/[id]`: the
  email-status reset on an address change, the update, the duplicate-email
  answer (`conflict`: "a contact with this email already exists in your
  organisation", no id), the tag-added sequence trigger, and the search-only
  Glofox duplicate check. The route calls the same function.
- Tags are add and remove, never "replace the list": the tool reads the
  current tags and computes the new array, so an agent cannot wipe tags it did
  not see. (Claude's call.)
- Not editable from Claude: `glofox_member_id`, `trial_credits_remaining`,
  `automations_exempt`, `hr_leaderboard_opt_out`. They change who a member is
  linked to, what they are owed, or what automation they receive. (Claude's
  call.)
- Returns the fields `get_contact` shows for the contact's identity, by named
  columns.

### 2. `move_pipeline_card`

Input: `deal_id`, `stage_id` (both from `list_pipeline`).

- Gate: the `pipeline` permission at the studio.
- The deal must be at this studio. The stage must be on the deal's own board.
  The board must be `mode = 'manual'`; an automatic board answers `conflict`
  with "this board places its own cards; use set_pipeline_cold to take a lead
  off it". Moving to the stage it is already in succeeds with `moved: false`
  and writes nothing.
- Write: a new `moveDealStage(db, { deal, stageId, actor })` in
  `src/lib/deal-stage-move.js`, moved out of `POST /api/deals/[id]/stage`: the
  update, the `triggerSequencesForDealPlacement` call and the
  `pipeline.manual_move` audit event with the person as actor.
- `list_pipeline` gains each pipeline's `mode` on its stages
  (`pipeline_mode: 'manual' | 'derived'`) so Claude knows which lever applies.

### 3. `set_pipeline_cold`

Input: `contact_id`, `cold` (true takes the lead off the board, false returns
it).

- Gate: the `pipeline` permission at the studio.
- The contact must be readable through `ctx`. The studio the tool acts at is
  the board's studio (the route's `location_id`), with the route's own rule
  that a studio other than the contact's home needs an open deal there.
- Write: the body of `POST /api/contacts/[id]/pipeline-status` moved into a
  lib function (`setPipelineCold` in `src/lib/pipeline-cold.js`) that the
  route and the tool both call: the dismissal stamp, the immediate re-place,
  the timeline line and the audit event.

### 4. `update_task_status`

Input: `task_id` (from `list_tasks`), `status`: `todo`, `in_progress`, `done`
or `cancelled`.

- Gate: the web task rule at the studio, `canWriteActivitiesAt` (Tasks and
  Contacts). This is the status route's own gate; it is not manager-only,
  because the CRM lets anyone with Tasks tick a task off. (`create_activity`
  stays manager-only, as it is today.)
- The task must be `kind = 'task'` at this studio. The update is pinned to
  `kind` and `location_id`, and zero rows touched is `not_found`.
- Write: a new `setTaskStatus(db, { taskId, locationId, status })` beside the
  existing helpers in `src/lib/activity-web-writes.js`; the route calls it.

### 5. `request_time_off`

Input: `type` (the requestable types; `unavailable` is refused as the CRM
refuses it), `start`, `end`, `reason?`, `profile_id?`.

- Gate: any member of the studio (the CRM lets every staff member ask).
- Without `profile_id` it is the caller's own request: filed at the tool's
  studio, **pending**, and the approvers are notified as usual.
- With someone else's `profile_id` it is "record leave for a colleague": the
  caller must hold the time-off approval permission at this studio
  (`canDecideTimeOff` judged at this studio only), the person must be on this
  studio's staff, and the leave is recorded approved, exactly as the CRM's
  form does. The person is notified.
- Every CRM rule applies unchanged: at most a year, no overlap with an
  existing request, contractors' types, working days only, the holiday
  balance including pending days, one row per calendar year.
- Write: the body of `POST /api/schedule/time-off` (with
  `approveRecordedLeave`) moved into `fileTimeOffRequest(db, user, input)` in
  a new `src/lib/time-off-request.js`, returning
  `{ status, body }`; the route sends it as its response, the tool maps it
  (201 → result; 400/409 → `invalid_input`/`conflict` with the CRM's
  sentence; 403 → `forbidden`; 404 → `not_found`; 500 → a thrown error,
  except the "recorded as pending, approval failed" case, which is returned
  as a `conflict` carrying that sentence and the request id).
- Returns the request(s) created, the working days charged, the status, and
  for a recorded leave any roster clashes.

### 6. `decide_time_off`

Input: `request_id` (from `get_time_off`), `decision`: `approve`, `reject`, or
`cancel`; `note?` (approve and reject only).

- Gate: any member of the studio; the real decision is in `run`, because it
  depends on whose request it is.
- The request must be filed at this studio (`location_id = studio.id`), else
  `not_found`. This is tighter than the CRM, which also lets an approver at
  another of the requester's studios decide; from Claude the person names
  that studio instead. (Claude's call: a tool acts at one studio.)
- `approve` / `reject`: only on a **pending** request, only by someone who is
  manager tier at this studio **and** holds the approval permission here (the
  CRM's route asks for both: manager tier first, answered as `not_found`, then
  the permission), never on their own request
  (`forbidden`, the CRM's sentence). Expired requests, contractors and the
  allowance seeding are handled by the shared code. The requester is notified.
  Approval returns the roster clashes.
- `cancel`: only the caller's **own pending** request. A manager's own
  approved leave is not cancelled from Claude; the answer says to ask on the
  Time Off page, where an owner decides.
- Write: the body of `PUT /api/schedule/time-off/[id]` moved into
  `decideTimeOffRequest(db, user, id, input)` in the same new lib file,
  returning `{ status, body }`. The tool refuses the transitions listed under
  Non-goals before calling it, and also passes `expectStatus: 'pending'`: the
  shared function answers its existing 409 ("this leave changed a moment
  ago") when the row it reads is in any other status, so a request approved
  between the tool's check and the write can never fall into the
  cancel-approved-leave paths. The route does not pass it.
- `get_time_off` gains an optional `status` filter (so "what is waiting for
  me" is one call) and reports `can_decide` for the caller at the studio
  (manager tier and the approval permission). `get_time_off` is bridged to
  the in-app assistant, so these two read-only additions reach it too;
  accepted, and `tool-bridge.test.js` is extended.

## Constraints the builder must hold

- Two-doors rule: studio, person and contact reach come from `ctx`; no tool
  reads `mcp_access` or the organisation switch itself.
- `tests/agent-tools-guard.test.js` passes unchanged in spirit: every
  `.from()` in a tool file is fenced by studio or contact; named columns on
  `profiles`, `locations`, `contacts`. Most table access here lives in the lib
  functions, which the routes' tests already cover.
- The route refactors are moves, not rewrites. The existing route tests
  (`src/app/api/contacts/[id]/route.test.js`,
  `src/app/api/deals/[id]/stage/route.test.js`,
  `src/app/api/activities/tasks/task-web-writes.test.js`, the time-off tests)
  must pass without being edited, apart from import paths.
- The lib functions take `user` in the `getCurrentUser()` shape, which the MCP
  door already supplies. They must not read `user.activeLocation`: the tool
  always passes the studio. They must not read the request or cookies
  (`logAuditEvent`'s `request` is optional and passed only by the routes).
- `after()` in the time-off cancel-ask path stays in the route's branch; the
  tools never reach it.
- Service-role writes: awaited, `error` destructured, rows touched judged.
- Zod ids are `uuidLike`; dates go through `isRealCalendarDate`.
- No migration. No new permission key (so nothing for `check:mobile-parity`).
- `mcp_tool_calls` records tool name and outcome only, as today.
- `CLAUDE.md`, `docs/rules/data-access.md` and `INTEGRATIONS.md` § Staff MCP
  server gain a line each naming the new writes and the "same code as the
  route" rule.

## Tests

- Registry gate matrix extended for the six tools (master, owner, manager,
  head coach, reception, staff).
- Per tool: happy path; another studio's id and a random uuid give the same
  `not_found`; the role or permission refusal; the specific refusals above
  (derived board, own request, non-pending request, duplicate email, tags
  add/remove arithmetic, on-behalf by a non-approver).
- The route tests unchanged and green.
- CI mirror from `CLAUDE.md`, the full suite once.

## Known limits

- An approver at studio A deciding a request filed at studio B by someone who
  also works at A must do it in the CRM, or name studio B if they hold access
  there.
- `update_contact` cannot move a contact between studios or change consent.
- Claude confirming in chat is an instruction to the client, not something
  the server enforces. That is the same as the three existing writes.

## Corrections after the reviewer read the design (29 Nov 2026)

- Deciding time off needs manager tier as well as the approval permission, as
  the CRM's route does. Recording leave for a colleague needs only the
  permission, as the CRM's form does.
- There are two "recorded as pending" failures in the on-behalf path
  (allowance preparation, and the approving write); both are returned as a
  `conflict` carrying the request id.
- A 400 from the CRM code that carries raw database text is answered with a
  generic sentence by the tool, never passed on.
- `tests/leave-readers-availability-guard.test.js` lists the file that holds
  the overlap read; its entry moves with the code.
- The web POST keeps its `user.activeLocation` fallback in the route, before
  the shared function is called.

## Calls Claude made (change if wrong)

1. Tags are add/remove from Claude, never replace.
2. Four contact fields are not editable from Claude (Glofox link, trial
   credits, automations exempt, leaderboard opt-out).
3. `set_pipeline_cold` is included as the hand lever on automatic boards.
4. `update_task_status` follows the CRM's rule (Tasks and Contacts), not
   manager-only.
5. From Claude a time-off decision is approve, reject, or cancel-your-own-
   pending only, and only on requests filed at the studio the tool acts at.
6. None of the six is bridged to the in-app assistant.

## Left to the builder

File and function names, output shapes beyond what is listed, the exact
refusal wording where the CRM has none, test layout.

## Rollout

No migration. Ships switched on for anyone holding `mcp_access` and the
matching CRM permission. First use at Test Studio: edit a test contact, move a
card on the manual "69 trial" board, complete a task, file a one-day holiday
as Richard and have a second approver decide it.
