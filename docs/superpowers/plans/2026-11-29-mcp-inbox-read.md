# Inbox catch-up tools (MCPINBOX.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three read-only MCP tools that list inbox conversations, read one thread and return a period's WhatsApp and Instagram traffic at one studio.

**Architecture:** Every query on the message tables lives in one fenced, read-only module, `src/lib/inbox-for-agents.js`; three thin `defineTool` files call it. Queue rules come from `shared/inbox-queues.js`. No migration.

**Tech Stack:** Next.js 16, supabase-js (service role), zod 4, vitest, `createFakeDb`.

**Spec:** `docs/superpowers/specs/2026-11-29-mcp-inbox-read-design.md`

## Global Constraints

- Gate for all three: `hasPermissionForLocation(user, studioId, 'whatsapp')` (web key only).
- No write of any kind; `unread_count` never changes.
- No full phone, BSUID, `ig_user_id` or full Instagram handle in any result. WhatsApp address `maskPhone` → `•••• 4567`; BSUID-only thread → `address: null, number_hidden: true`; Instagram handle → first two characters + `•••`.
- Conversations filtered `.eq('location_id', studio.id)`; messages and requests by `.in('conversation_id', ids)` (chunks of 100); named columns; contact only as the embed `contacts!contact_id(id, name, first_name, wa_phone)`.
- Tool files name no `whatsapp_*` / `instagram_*` table and import no send helper.
- Caps: list 50; thread page 50; catch-up 7 days, 60 threads, 30 messages a thread, 1,000 characters a message, 1,000 messages read per channel.
- Not in `BRIDGED_TOOL_NAMES`.
- `uuidLike`, never `z.string().uuid()`. Dates through `@/lib/location-time` only.

## Review Focus

- A thread addressed only by a BSUID: no address leaks, the tool still answers.
- A message at 23:30 the day before `start` on the studio's clock is outside the catch-up.
- A thread whose only traffic in the period is a broadcast or an automated send is not in the catch-up.
- A failed Approvals or staff-name read does not fail the call; the result names it in `partial`.
- An Instagram reply typed in the Instagram app (`source: 'instagram_app'`) reads as staff.

---

### Task 1: The fenced module and its guard

**Files:**
- Create: `src/lib/inbox-for-agents.js`
- Create: `tests/inbox-for-agents-guard.test.js`
- Modify: `tests/agent-tools-guard.test.js` (new rule: no tool imports `@/lib/whatsapp`, `@/lib/agent/instagram`, `@/lib/agent/core`, `@/lib/inbox-state`; header note)

**Interfaces — Produces:**
- `INBOX_QUEUES = ['needs_reply','mia_help','waiting','pending_approval','all']`, `INBOX_CHANNELS = ['whatsapp','instagram','all']`
- `listInboxForAgent(db, { locationId, queue, channel, nowMs, zone }) → { counts, conversations, truncated, partial }`
- `readInboxThreadForAgent(db, { locationId, conversationId, beforeIso, nowMs, zone }) → { conversation, messages, has_older, partial } | null`
- `readInboxCatchupForAgent(db, { locationId, start, end, channel, nowMs, zone }) → { period, totals, queues_now, conversations, truncated, partial }`
- `maskHandle(handle)`, `classifySender(channel, row)` (exported for tests)

- [ ] Write `tests/inbox-for-agents-guard.test.js`: source scan per the spec's "Guards and tests" (no insert/update/upsert/delete/rpc; banned imports; conversation chains carry `.eq('location_id'`; message/request chains carry `.in('conversation_id'`; no `*`; table allowlist).
- [ ] Add the import rule and a self-test to `tests/agent-tools-guard.test.js`.
- [ ] Implement the module. Run both guards: `npx vitest run tests/inbox-for-agents-guard.test.js tests/agent-tools-guard.test.js` → pass.
- [ ] Commit.

### Task 2: The three tools and their tests

**Files:**
- Create: `src/lib/agent-tools/_inbox.js` (shared gate `inboxGate`, description sentences; add to the guard's `NOT_TOOLS`)
- Create: `src/lib/agent-tools/list-inbox-conversations.js`, `get-inbox-conversation.js`, `get-inbox-catchup.js`
- Modify: `src/lib/agent-tools/index.js`
- Test: `src/lib/agent-tools/inbox-tools.test.js` (createFakeDb, through `runTool`)

**Interfaces — Consumes:** Task 1's three functions.

- [ ] Write the tests named in the spec plus the five Review Focus cases: gate matrix; foreign id → `not_found` (same message as a random uuid); no seeded phone/BSUID/handle/ig_user_id anywhere in `JSON.stringify(result)`; `unread_count` unchanged and no write call recorded in `db.calls`; `from` for each source; queue filter and counts equal `filterByQueue`/`queueCounts` over the same rows; catch-up caps and `truncated`; day boundary; broadcast-only thread excluded; `partial` on a failed Approvals read; tools absent from `BRIDGED_TOOL_NAMES`.
- [ ] Run → fail. Implement the tools. Run → pass.
- [ ] Run `npx vitest run src/lib/agent-tools src/lib/assistant tests/agent-tools-guard.test.js src/lib/mcp` → pass (fix any tool-count pins).
- [ ] Commit.

### Task 3: Docs, changelog, checks, PR

- [ ] `CLAUDE.md` one-liner, `docs/rules/data-access.md` bullet, `docs/architecture/INTEGRATIONS.md` § Staff MCP server, and the MCP.1 guard comment.
- [ ] `git merge origin/main`; resolve `index.js` / guard `NOT_TOOLS` if siblings landed.
- [ ] CI mirror once (not beside the build), then `npm run build`.
- [ ] Push, open the PR (no customer names), add `docs/changelog/entries/<PR>.md`, push again. Do not merge.
