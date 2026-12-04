# Plan: checked triggers for MCP sequence drafts (MCPSEQTRIGGER.1)

Spec: `docs/superpowers/specs/2026-12-01-mcp-sequence-checked-triggers-design.md`.
Each step is test first.

1. **`src/lib/sequence-triggers-for-agents.js`** + test.
   - `AGENT_TRIGGER_TYPES`, `AGENT_TRIGGER_ENGINE_TYPES`, `AGENT_TRIGGER_HELP`.
   - `resolveAgentTrigger(db, locationId, trigger)` returns
     `{ ok: true, trigger_type, trigger_config, warnings }` or
     `{ ok: false, message }`; throws when a studio read fails.
   - `describeAgentTrigger(row)` for the read side.
   - Tests: each type's happy path and config; unknown type, extra field,
     unknown tag, unknown or archived stage, no paid-trial board, both kinds of
     board; stage clash and two-board warnings; unreadable boards and tags throw.
2. **`src/lib/sequences-for-agents.js`**: `createDraftSequenceForAgent` and
   `saveDraftSequenceForAgent` take an optional resolved `trigger`; a type
   outside `AGENT_TRIGGER_ENGINE_TYPES` throws; `listSequencesForAgent` names
   the trigger as the tools do. Update the source-pinning test: still one
   insert and one update, still no status but `'draft'`, the update still
   pinned to `status = 'draft'`.
3. **Tools**: `create_email_sequence_draft` and `update_email_sequence_draft`
   accept `trigger`; the update refuses a CRM-set trigger outside the list and
   keeps `draft_graph.trigger` in step; `get_email_sequence` returns the same
   shape. Tests in `email-sequence-tools.test.js`.
4. **Docs**: `docs/rules/data-access.md`, `CLAUDE.md` one-liner,
   `docs/architecture/INTEGRATIONS.md`, the note in the 30 Nov spec, changelog
   entry.
5. **Verify**: targeted tests, `tests/agent-tools-guard.test.js`, the CI
   mirror, `npm run build` (a new import). Open the PR; do not merge.
