# Staff writes from an agent (MCPWRITES.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six new staff MCP tools (edit a contact, move a pipeline card, mark a lead Cold, change a task's status, request time off, decide time off), each running the CRM route's own code.

**Architecture:** Each route's write logic moves into a lib function that returns a plain result; the route becomes a wrapper that turns the result into its existing response, and a `defineTool` module in `src/lib/agent-tools/` calls the same function with the studio and person from `ctx`. No migration, no new permission key.

**Tech Stack:** Next.js 16 route handlers, supabase-js (service role), zod 4, vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-mcp-staff-writes-design.md`

## Global Constraints

- Tools: `export default defineTool({ … })`, `studio_id: uuidLike.optional()`, `writes: true`, listed once in `index.js`; description says "confirm with the user first and never retry on your own" and never says "AI Assistant".
- Studio, person and contact reach come from `ctx`; no tool reads `mcp_access` or the org switch.
- Every `.from()` in a tool file carries `.eq/.in('location_id'|'contact_id', …)` or `.in('id', […])`; named columns on `profiles`, `locations`, `contacts`.
- A target that is missing, at another studio or in another organisation answers one `not_found`.
- Route moves are moves: existing route tests pass unedited (import paths aside); route messages and status codes unchanged.
- Lib functions take `user` in the `getCurrentUser()` shape, never read `user.activeLocation`, cookies or the request.
- Writes awaited, `error` destructured, rows touched judged. `uuidLike`, `isRealCalendarDate`.
- No tool is added to `BRIDGED_TOOL_NAMES`.
- Commit trailer: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Commit subjects start `MCPWRITES.1 — `.

## Review Focus

1. A request approved between the tool's check and the write: `decide_time_off` must answer `conflict`, never cancel or reject approved leave (Task 5 test).
2. `add_tags` and `remove_tags` naming the same tag, or a tag already present/absent: no duplicate tags, no trigger for a tag that was already there (Task 1 test).
3. A manager acting at studio B editing a contact that lives only at studio A, master included: `not_found` (Task 1 test).
4. `move_pipeline_card` with a stage from another board at the same studio: `invalid_input`, nothing written (Task 2 test).
5. On-behalf leave where the approving write fails after the insert: `conflict` carrying the request id, not `tool_failed` (Task 5 test).

---

### Task 1: `update_contact`

**Files:**
- Create: `src/lib/contact-update.js`, `src/lib/agent-tools/update-contact.js`, `src/lib/agent-tools/staff-write-tools.test.js`
- Modify: `src/app/api/contacts/[id]/route.js` (PUT calls the lib), `src/lib/agent-tools/index.js`

**Interfaces:**
- Produces: `updateContact(db, { id, oldRow, updates, glofoxLinkInBody }) → { ok: true, data } | { ok: false, code: 'duplicate_email' | 'update_failed' }`. `oldRow` carries `tags, location_id, email, email_status, glofox_member_id`. It applies `emailStatusResetForAddressChange`, updates, fires `triggerSequencesForTagsAdded` for `updates.tags` minus `oldRow.tags`, and the search-only `findOrCreateGlofoxMember` when the email changed and no Glofox link exists. Logs `update_failed` itself.
- Tool input: `contact_id`, optional `name, first_name, last_name, email, phone, label, lead_source, add_tags, remove_tags`; refine: at least one.

- [ ] Step 1: failing tests in `staff-write-tools.test.js` (harness copied from `contact-tools.test.js`: `auth()`, `makeDb()` extended with `update`/`maybeSingle`/`single`): manager at DUB edits name → `updateContact` called with `{ name }`, result ok; `add_tags: ['vip','x'], remove_tags: ['x','old']` on tags `['old','keep']` → `updates.tags` equals `['keep','vip']`; contact homed at SIB with no row at DUB → `not_found`; same for `isMaster: true`; reception role → `forbidden`; lib answers `duplicate_email` → `conflict`; no fields → `invalid_input`.
- [ ] Step 2: run `npx vitest run src/lib/agent-tools/staff-write-tools.test.js` → FAIL (module missing).
- [ ] Step 3: move the PUT's lines from `emailStatusReset` to the Glofox dup check into `updateContact`; the route keeps auth, the old-row read, `canEditContact`, and maps `duplicate_email` → its 409, `update_failed` → its 400.
- [ ] Step 4: write the tool. Gate `isManagerAt && hasPermissionForLocation(user, studioId, 'contacts')`. Run: `contactReadableAt`; home-or-`hasRelationshipAt` at `studio.id` (as `create-activity.js`); read old row with `.in('id', [id])`; `canEditContact({ user, contact, relationshipStudioIds: [studio.id] })`; compute tags; call lib; return `id, name, first_name, last_name, email, phone, label, lead_source, tags`.
- [ ] Step 5: run the tool test and `npx vitest run 'src/app/api/contacts/[id]/route.test.js'` → PASS.
- [ ] Step 6: commit.

### Task 2: `move_pipeline_card` and `list_pipeline` mode

**Files:**
- Create: `src/lib/deal-stage-move.js`, `src/lib/agent-tools/move-pipeline-card.js`
- Modify: `src/app/api/deals/[id]/stage/route.js`, `src/lib/agent-tools/list-pipeline.js` (select `mode`; each stage gains `pipeline_mode`), `index.js`, the tool test file

**Interfaces:**
- Produces: `moveDealStage(db, { deal, stageId, actor, request? }) → { ok: true, moved: boolean, stage: { id, slug } } | { ok: false, code: 'unknown_stage_for_pipeline' | 'pipeline_is_derived' | 'write_failed', message? }`. `deal` is `{ id, location_id, contact_id, stage_id, pipeline_id }`, already authorised by the caller. Does the stage-on-board read, the mode fence, the same-stage no-op, the update, the sequence trigger and the audit event.

- [ ] Step 1: failing tests: happy move → `moved: true`, lib called with the deal read at the studio; deal at another studio → `not_found`; lib `pipeline_is_derived` → `conflict` naming `set_pipeline_cold`; `unknown_stage_for_pipeline` → `invalid_input`; no `pipeline` permission → `forbidden`; `list_pipeline` stages carry `pipeline_mode`.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: move the route body from the stage read down into `moveDealStage`; route keeps auth, the deal read, the location and permission checks and maps codes to its existing responses.
- [ ] Step 4: tool: gate `pipeline`; read the deal `.in('id', [deal_id]).eq('location_id', studio.id).maybeSingle()`; call lib with `actor: { id, full_name, email }`.
- [ ] Step 5: run tool test and `npx vitest run 'src/app/api/deals/[id]/stage/route.test.js'` → PASS.
- [ ] Step 6: commit.

### Task 3: `set_pipeline_cold`

**Files:**
- Create: `src/lib/pipeline-cold.js`, `src/lib/agent-tools/set-pipeline-cold.js`
- Modify: `src/app/api/contacts/[id]/pipeline-status/route.js`, `index.js`, the tool test file

**Interfaces:**
- Produces: `setPipelineCold(db, { contact, boardLocationId, cold, actor, request? }) → { ok: true, data: { cold, pipeline_dismissed_at, deal, board_pass } } | { ok: false, code: 'not_on_board' | 'read_failed' | 'write_failed', message? }`. `contact` is the `SNAPSHOT_COLS` row (export `PIPELINE_SNAPSHOT_COLS` from the lib). Does the away-from-home open-deal check, the stamp, the re-place, the board pass, the trigger, the timeline line and the audit event.

- [ ] Step 1: failing tests: cold at home studio → ok, lib called with `boardLocationId: studio.id`; contact unreadable → `not_found`; `not_on_board` → `not_found`; no `pipeline` → `forbidden`.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: move the route body after its permission check into the lib; route maps `not_on_board` → 404, failures → 500 with the message.
- [ ] Step 4: tool: gate `pipeline`; `contactReadableAt`; read the snapshot `.in('id', [contact_id])` with the named `PIPELINE_SNAPSHOT_COLS`; call lib. Returns `cold`, `deal_action`, `board_pass`.
- [ ] Step 5: run tool test and the pipeline-status route test if one exists → PASS.
- [ ] Step 6: commit.

### Task 4: `update_task_status`

**Files:**
- Modify: `src/lib/activity-web-writes.js` (add `setTaskStatus`), `src/app/api/activities/tasks/[id]/status/route.js`, `index.js`, tool test file
- Create: `src/lib/agent-tools/update-task-status.js`

**Interfaces:**
- Produces: `setTaskStatus(db, { taskId, locationId, status }) → { ok: true, task: { id, status } } | { ok: false, code: 'write_failed' | 'gone' }` (the pinned update on `kind` and `location_id`).

- [ ] Step 1: failing tests: `done` on a task at the studio → ok; zero rows → `not_found`; no Tasks permission → `forbidden`; bad status → `invalid_input`.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: add the lib function; route calls it and keeps its two messages.
- [ ] Step 4: tool: gate `canWriteActivitiesAt`; call `setTaskStatus(db, { taskId, locationId: studio.id, status })` (the pin is the studio fence; no separate read).
- [ ] Step 5: run tool test and `npx vitest run src/app/api/activities/tasks/task-web-writes.test.js` → PASS.
- [ ] Step 6: commit.

### Task 5: time off

**Files:**
- Create: `src/lib/time-off-request.js`, `src/lib/agent-tools/request-time-off.js`, `src/lib/agent-tools/decide-time-off.js`, `src/lib/agent-tools/time-off-write-tools.test.js`
- Modify: `src/app/api/schedule/time-off/route.js` (POST), `src/app/api/schedule/time-off/[id]/route.js` (PUT), `src/lib/agent-tools/get-time-off.js` (`status?` filter, `can_decide`), `tests/leave-readers-availability-guard.test.js` (EXEMPT entry moves to the lib file; keep the `[id]` route's entry only if it still reads), `src/lib/assistant/tool-bridge.test.js` if it pins `get_time_off`'s schema, `index.js`

**Interfaces:**
- Produces:
  - `fileTimeOffRequest(db, user, { type, start_date, end_date, reason, location_id, profile_id }) → { status: number, body: object }`. `location_id` is required here (the route resolves `user.activeLocation` and the membership guard first). Includes `approveRecordedLeave`, returning `{ status, body }` too; its two "recorded as pending" bodies gain `code: 'recorded_pending'`.
  - `decideTimeOffRequest(db, user, id, { status, review_note, cancel_request_note }, { expectStatus? }) → { status: number, body: object }`. With `expectStatus`, a row read in any other status returns the existing 409 "This leave changed a moment ago…" before any gate. `requestOwnLeaveCancel` moves with it; its `after()` import stays (the MCP route is a route handler too, and the tools never reach it).
  - Route wrappers: `const r = await fn(…); return NextResponse.json(r.body, { status: r.status })`.
- Tool mapping (shared helper in `request-time-off.js`'s sibling `_time-off-result.js`, added to the guard's `NOT_TOOLS`): 2xx → data; 400 with a message from the CRM's own sentences → `invalid_input`; 403 → `forbidden`; 404 → `not_found`; 409 → `conflict`; 500 with `code: 'recorded_pending'` → `conflict` with the sentence and `request_id`; any other 500, and a 400 whose body came from an insert/update error (lib marks these `raw: true`) → throw.

- [ ] Step 1: failing tests (mock `@/lib/time-off-request` for the tools; the lib itself is covered by the two route test files): own request → lib called with `location_id: studio.id`, no `profile_id`, result shows `status: 'pending'`; `profile_id` of someone else → passed through; `type: 'unavailable'` → `invalid_input`; lib 500 `recorded_pending` → `conflict` with `request_id`; `decide` approve on a pending request filed at the studio by someone else, caller manager + permission → lib called with `{ status: 'approved' }` and `{ expectStatus: 'pending' }`; request filed at another studio → `not_found`; own request approve → `forbidden`; non-pending → `conflict`; approver permission without manager tier → `not_found`; `cancel` on someone else's → `forbidden`; `cancel` own approved → `conflict` pointing to the Time Off page; lib 409 → `conflict`. `get_time_off` with `status: 'pending'` adds `.eq('status','pending')` and returns `can_decide`.
- [ ] Step 2: run → FAIL.
- [ ] Step 3: move the POST and PUT bodies into the lib, replacing each `NextResponse.json(x, { status })` with `{ status, body: x }`; add `expectStatus`; mark raw-text 400s. Routes keep `getCurrentUser`, `validateBody`, the id check, `location_id`/`activeLocation` resolution.
- [ ] Step 4: run `npx vitest run src/app/api/schedule/time-off` → PASS with the test files unedited.
- [ ] Step 5: write the tools. `request_time_off` gate `() => true`; type enum `holiday|sick|unpaid|other`. `decide_time_off` gate `() => true`; reads the request `.in('id',[id]).eq('location_id', studio.id)` (`id, profile_id, status`); refusals in the order: not found; cancel (own + pending only); approve/reject (own → forbidden; not manager → not_found; no permission → forbidden; not pending → conflict); then the lib.
- [ ] Step 6: run the tool tests, `tests/leave-readers-availability-guard.test.js`, `tests/agent-tools-guard.test.js`, `src/lib/assistant/tool-bridge.test.js` → PASS.
- [ ] Step 7: commit.

### Task 6: registry matrix, docs, changelog, CI mirror

**Files:**
- Modify: `src/lib/agent-tools/registry.test.js` or the matrix test that lists tools per role (extend for the six), `whoami` expectations if it lists tools, `CLAUDE.md` (one line under data access), `docs/rules/data-access.md` (the MCP bullet), `docs/architecture/INTEGRATIONS.md` § Staff MCP server (tool list)
- Create: `docs/changelog/entries/<PR>.md` after the PR number is known

- [ ] Step 1: extend the gate matrix; run the whole `src/lib/agent-tools` folder and `tests/agent-tools-guard.test.js` → PASS.
- [ ] Step 2: docs lines.
- [ ] Step 3: CI mirror from `CLAUDE.md` once (not beside the build), then `npm run build`.
- [ ] Step 4: commit, merge `origin/main`, push, open the PR, add the changelog entry, push.
