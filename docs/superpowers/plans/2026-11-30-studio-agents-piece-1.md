# Studio agents, piece 1 (agent accounts) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organisation admin can create, edit, switch off and remove a named agent account for one studio on the Integrations hub, and that account is never listed as staff.

**Architecture:** The agent has a `profiles` row for identity only (`is_service_account`, `active false`, a banned password-less auth user) and no `profile_locations` row. Its studio, role and permission overrides live on `public.studio_agents`. `buildAgentUser` turns those rows into the user object the tool registry already reads; piece 2 (the runner) is its first caller.

**Tech Stack:** Next.js 16 App Router, Supabase (service-role routes), zod, vitest with `createFakeDb`.

**Spec:** `docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md` (Piece 1, sections 1.1 to 1.5).

## Global Constraints

- Agent roles: `staff`, `reception`, `head_coach`, `manager`. Never `owner`, `master`, org admin. Enforced by a DB CHECK and the route schema.
- One studio per agent; the studio never changes after creation and must belong to the agent's organisation.
- At most 5 live agents per studio; names unique per studio among live agents.
- `daily_spend_cap_cents` default 200. `may_read_pay` default false.
- The identity profile: `active false`, `role 'staff'`, `is_service_account true`; auth user has no password, no `invited_for` metadata, ban `AUTH_BAN_DURATION`, address `agent+<uuid>@agents.invalid`.
- No `profile_locations` or `profile_organizations` row may exist for a service account.
- Agent permissions = code role defaults + the agent's overrides; role templates are NOT applied; `mcp_access` is not relevant here (no MCP door for agents).
- Nothing is ever deleted: removal is `removed_at` + `enabled false`.
- Routes: `withAuth({ permission: null, location: false })`, then `isOrgAdminSomewhere` + `resolveAdminOrgId`; a foreign id answers 404; responses are `{ success, data?, error? }`; `uuidLike`, never `z.string().uuid()`.
- No change to `/api/mcp`, `src/proxy.js` or any file in `src/lib/agent-tools/`.
- Migration is written, NOT applied, until Richard says so; number = next free after syncing `origin/main` (880 when written).
- Every non-submit `<button>` in a form has `type="button"`. No function prop from a server page to a client component.
- Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. No staff or customer names in the PR body.

## Review Focus

1. A create that fails half-way (auth user made, profile or agent insert fails): no orphan auth user, no half agent; the admin sees an error and can retry with the same name.
2. Two admins create the sixth agent, or the same name, at once: the database (not only the route's count) refuses the second.
3. An agent whose studio was deactivated, or whose organisation was changed: `loadAgentUser` answers "cannot run" with a reason, never a user at the wrong organisation.
4. A permissions blob carrying a `mobile` sub-object, an unknown key or `mcp_access`: stored overrides contain known web keys only.
5. An existing staff-facing list that reads every profile (staff directory, impersonation pickers, app usage): shows no agent, including a removed one.

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/880_studio_agents.sql`
- Test: `tests/migration-880-studio-agents.test.js`
- Modify: `tests/role-access.test.js` only if it enumerates tables from a list that needs the new one (follow the file's own instructions).

**Interfaces:**
- Produces: `profiles.is_service_account boolean NOT NULL DEFAULT false`; table `public.studio_agents` with the columns in spec 1.1; unique index `studio_agents_live_name` on `(location_id, lower(name)) WHERE removed_at IS NULL`; trigger function `private.studio_agents_guard()` (studio in organisation, `location_id` and `organization_id` and `profile_id` immutable, at most 5 live per `location_id`, `profile_id` must be a service account); trigger function `private.refuse_service_account_membership()` on `profile_locations` and `profile_organizations` (INSERT or UPDATE of `profile_id`).

- [ ] **Step 1: Write the failing test** `tests/migration-880-studio-agents.test.js`, in the style of `tests/migration-733-org-settings-audit.test.js` (reads the SQL text): asserts the file adds `is_service_account`, creates `studio_agents` with `CHECK (role IN ('staff', 'reception', 'head_coach', 'manager'))`, `ENABLE ROW LEVEL SECURITY`, `REVOKE ALL ON public.studio_agents FROM anon, authenticated`, a `column-grant: withheld profiles.is_service_account` line, no `CREATE POLICY`, both trigger functions with `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`, and the `audit_mutation` trigger on `studio_agents`.
- [ ] **Step 2:** `npx vitest run tests/migration-880-studio-agents.test.js` → FAIL (file missing).
- [ ] **Step 3: Write the migration.** Header in the house style (WHY / WHAT / "NOT APPLIED when written"). The limit-of-5 check takes `pg_advisory_xact_lock(hashtext(NEW.location_id::text))` before counting so two concurrent inserts cannot both pass. Functions in `private` are `SECURITY DEFINER` with `SET search_path = ''` only if they must read across RLS; state the reason in a comment, and satisfy `tests/rls-active-staff-gate.test.js` (read its header first: a definer function that reads `profiles` needs the documented exemption or the active gate).
- [ ] **Step 4:** run the test → PASS; `npm run check:rls-restrictive && npm run check:select-columns && npm run check:schema-snapshot` → pass (the new file is reported as newer than the snapshot, not failed).
- [ ] **Step 5: Commit** `MCPAGENT.1 — migration 880: studio_agents and the service-account flag`.

### Task 2: Keep agents out of every all-profiles list

**Files:**
- Modify: `src/lib/staff-tombstone.js`, `src/lib/staff-tombstone.test.js`, `tests/staff-tombstone-readers.test.js`
- Modify (swap the helper): `src/app/settings/page.js:135`, `src/app/settings/staff/page.js:84` (and the `id, active` count read at `:92`), `src/app/settings/impersonate/page.js:29`, `src/app/api/impersonate/users/route.js:27`, `src/app/api/mobile/impersonate/users/route.js:35`, `src/lib/app-usage/scope.js:45`, `src/lib/inbox-assignment.js:149`, `src/lib/team-leave-balances.js:101`, `src/lib/invoices-queue/weekly-summary.js:164`

**Interfaces:**
- Produces: `excludeNonPeople(query)` → `query.is('deleted_at', null).eq('is_service_account', false)`; `isServiceAccount(profile)` → `profile?.is_service_account === true`.

- [ ] **Step 1: Failing tests.** Unit: `excludeNonPeople` applies both filters (fake builder records calls). Guard: in `tests/staff-tombstone-readers.test.js`, `WRAPPED` accepts `excludeNonPeople(` only; `excludeTombstones(` is accepted only for keys in a new `TOMBSTONE_ONLY` map with a reason each (`fleet-health`, `stale-job-watchdog`, `revolut-disputes`: masters only; `handled-by-name`: one row by id). Add a case that a fixture string using bare `excludeTombstones(` outside the map is reported.
- [ ] **Step 2:** run both → FAIL.
- [ ] **Step 3:** add the helpers; swap the nine sites; update the reader rule comment in `staff-tombstone.js`.
- [ ] **Step 4:** `npx vitest run tests/staff-tombstone-readers.test.js src/lib/staff-tombstone.test.js` plus the test file beside each swapped site → PASS. `npm run check:select-columns` → pass.
- [ ] **Step 5: Commit** `MCPAGENT.1 — all-profiles lists exclude service accounts`.

### Task 3: The agent's user object

**Files:**
- Create: `src/lib/studio-agents/agent-user.js`, `src/lib/studio-agents/agent-user.test.js`
- Create: `src/lib/studio-agents/constants.js` (`AGENT_ROLES`, `AGENT_EMAIL_DOMAIN = 'agents.invalid'`, `MAX_AGENTS_PER_STUDIO = 5`, `DEFAULT_DAILY_SPEND_CAP_CENTS = 200`, `STUDIO_AGENT_COLUMNS`)

**Interfaces:**
- Produces:
  - `sanitizeAgentPermissions(raw) → object`: `sanitizePermissionsBlob` then keep only `WEB_PERMISSION_KEYS`, drop `mobile` and `mcp_access`, booleans only.
  - `buildAgentUser({ agent, profile, studio, organization }) → user` (pure; shape in spec 1.2; `user.user = { id: profile.id, email: null }`).
  - `loadAgentUser(db, agentId) → { ok: true, user, agent } | { ok: false, reason: 'not_found' | 'removed' | 'switched_off' | 'studio_inactive' | 'identity_invalid' | 'org_mismatch' }`. Studio read with `USER_LOCATION_COLUMNS` through `toUserLocation`; active-location fields from `resolveActiveFields` (both from the modules `src/lib/auth.js` already imports them from).

- [ ] **Step 1: Failing tests.**
  - `hasPermissionForLocation(buildAgentUser(staffAgent), studio.id, 'contacts')` equals `DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.contacts`; a manager agent holds a key staff does not (pick one from the defaults table, asserted against the table, not a literal).
  - Override `{ contacts: false }` switches it off; `{ email: true }` on a staff agent switches it on.
  - `hasPermissionForLocation(user, otherStudioId, 'contacts') === false`; `user.locations.length === 1`; `user.isMaster === false`; `user.orgAdminOrgIds` is `[]`; `roleAt(user, studio.id)` is the agent's role.
  - A studio feature switched off (use the same fixture shape `src/lib/permissions.test.js` uses for a feature-gated key) is off for the agent.
  - `user.isServiceAccount === true`; `user.mayReadPay` mirrors the row.
  - `sanitizeAgentPermissions({ contacts: false, mobile: { x: true }, mcp_access: true, nonsense: true })` → `{ contacts: false }`.
  - `loadAgentUser` with `createFakeDb`: each `reason` above, and the ok path.
- [ ] **Step 2:** `npx vitest run src/lib/studio-agents/agent-user.test.js` → FAIL.
- [ ] **Step 3:** implement. `roleTemplatesByLocation` is `{}` on purpose (spec 1.2); say so in a comment.
- [ ] **Step 4:** tests → PASS. Run `tests/user-profile-consumers.test.js` → still PASS.
- [ ] **Step 5: Commit** `MCPAGENT.1 — buildAgentUser and loadAgentUser`.

### Task 4: Create, edit and remove (library + routes)

**Files:**
- Create: `src/lib/studio-agents/manage.js`, `src/lib/studio-agents/manage.test.js`
- Create: `src/app/api/settings/org-agents/route.js` (+ `route.test.js`), `src/app/api/settings/org-agents/[id]/route.js` (+ `route.test.js`)

**Interfaces:**
- Consumes: Task 3's constants and `sanitizeAgentPermissions`; `AUTH_BAN_DURATION` from `staff-tombstone.js`.
- Produces:
  - `listAgents(db, orgId) → Array<AgentView>`; `AgentView = { id, name, location_id, location_name, role, enabled, may_read_pay, daily_spend_cap_cents, permissions, created_at }` (live agents only, ordered by studio name then name).
  - `createAgent(db, { orgId, locationId, name, role, actorId }) → { ok: true, agent: AgentView } | { ok: false, code: 'studio_not_found' | 'name_taken' | 'limit_reached' | 'failed' }`.
  - `updateAgent(db, { orgId, agentId, patch, actorId })` with `patch` ⊆ `{ name, role, enabled, may_read_pay, daily_spend_cap_cents, permissions }` → `{ ok, agent } | { ok: false, code: 'not_found' | 'name_taken' | 'failed' }`. A name change also updates `profiles.full_name`.
  - `removeAgent(db, { orgId, agentId, actorId }) → { ok: true } | { ok: false, code: 'not_found' | 'failed' }`.
  - Routes: `GET`/`POST /api/settings/org-agents`, `PATCH`/`DELETE /api/settings/org-agents/[id]`. Schema: `name` trimmed 2 to 60 chars; `role` enum `AGENT_ROLES`; `daily_spend_cap_cents` integer 0 to 5000; `permissions` `z.record(z.string(), z.boolean())`. Status codes: 403 not an org admin, 404 foreign or unknown id, 409 `name_taken` / `limit_reached`, 400 validation, 500 `failed` with a plain sentence.

- [ ] **Step 1: Failing tests** (`createFakeDb`; `db.auth.admin` stubbed):
  - create: makes the auth user with `email_confirm: true`, `ban_duration: AUTH_BAN_DURATION`, an address ending `@agents.invalid`, no `password`, and `user_metadata` absent or `{}` (assert `invited_for` is not present); inserts the profile `{ active: false, role: 'staff', is_service_account: true, full_name: name }`; inserts the agent with `daily_spend_cap_cents: 200`, `may_read_pay: false`, `permissions: {}`.
  - create writes no `profile_locations` and no `profile_organizations` row.
  - Review Focus 1: profile insert fails → `auth.admin.deleteUser` called with the new id, result `failed`, no agent row. Agent insert fails → the profile row is left inactive and flagged with `deleted_at` set (it may already be referenced by audit), auth user stays banned, result `failed`.
  - Review Focus 2: a `23505` from the agent insert → `name_taken`; the trigger's limit error (match its `ERRCODE`/message constant exported from `constants.js`) → `limit_reached`.
  - studio in another organisation → `studio_not_found`.
  - update: role `owner` is rejected by the route schema (400); `location_id` in the body is ignored and never written; permissions are sanitised (Review Focus 4).
  - remove: sets `removed_at`, `removed_by`, `enabled false`; deletes nothing; a second remove → `not_found`.
  - routes: a manager who is not an org admin → 403; an org admin of organisation A with an agent id of organisation B → 404 on PATCH and DELETE; GET never returns `profile_id`'s email.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement. Every write destructures `error` (or uses `checkedWrite`); `updated_by: actorId` on every agent write.
- [ ] **Step 4:** tests → PASS; `npm run check:route-guards && npm run check:location-scoping && npm run check:guardrails` → pass (if `check:location-scoping` flags the org-scoped routes, register them the way `org-mcp` is registered, with the reason).
- [ ] **Step 5: Commit** `MCPAGENT.1 — org-agents routes: create, edit, remove`.

### Task 5: Staff-by-id paths refuse an agent

**Files:**
- Modify: `src/app/api/staff/[id]/route.js` (`:126`, `:524`), `src/app/api/staff/[id]/org-admin/route.js` (`:60`, `:96`), `src/app/api/staff/[id]/permanent/route.js` (`:118`), `src/app/api/staff/[id]/send-password-reset/route.js`, the impersonation start route(s) under `src/app/api/impersonate/` and `src/app/api/mobile/impersonate/`, and `resolveCurrentUser` in `src/lib/auth.js` (impersonation target: `target && !isTombstone(target) && !isServiceAccount(target)`; add `is_service_account` to `PROFILE_AUTH_SELECT` but NOT to `USER_PROFILE_COLUMNS`).
- Test: the existing test file beside each.

**Interfaces:**
- Consumes: `isServiceAccount` (Task 2).

- [ ] **Step 1: Failing tests:** each route answers exactly what it answers for a tombstone when the target has `is_service_account: true`; a master's "View as" cookie pointing at a service account leaves the master as themselves; `getCurrentUser()`'s result has no `is_service_account` key (extend `auth.getCurrentUser.test.js`).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** add the checks; each select that feeds one must name `is_service_account`.
- [ ] **Step 4:** tests → PASS; `npm run check:select-columns`; `npx vitest run tests/user-profile-consumers.test.js tests/staff-profile-to-client.test.js`.
- [ ] **Step 5: Commit** `MCPAGENT.1 — staff-by-id routes and View as refuse a service account`.

### Task 6: The Agents section on the Agent access card

**Files:**
- Create: `src/components/settings/AgentsSection.jsx` (+ `.test.jsx`), `src/components/settings/AgentPermissionsDialog.jsx` (+ `.test.jsx`)
- Modify: `src/components/settings/AgentAccessCard.jsx` (render `<AgentsSection>` under the switch when `canManage`), `src/app/settings/integrations-hub/page.js` (load `listAgents` and the organisation's active studios `{ id, name }` server-side; pass plain data only), their tests.

**Interfaces:**
- Consumes: Task 4's routes and `AgentView`; `WEB_PERMISSIONS`, `DEFAULT_WEB_PERMISSIONS_BY_ROLE` from `shared/permissions`.
- Produces: `<AgentsSection organizationId agents studios />`; `<AgentPermissionsDialog agent onSaved onClose />`.

Copy (exact):
- Section heading `Agents`; helper `An agent works as the studio, not as a person. It does nothing until it has a job.`
- Empty state `No agents yet.`; button `Add agent`; name placeholder `<Studio> Agent` pre-filled from the chosen studio.
- Row: `<name>` · `<studio> · <Role label>`; switch label `On`; buttons `Permissions`, `Remove`.
- Remove confirm: `Remove <name>? Its history is kept under its name. This cannot be undone.`
- Dialog top: `May read pay` with hint `Lets this agent read salaries and hourly rates where a tool allows it. Off unless you switch it on.`; `Daily spend ceiling (€)`.
- Permission row: label from `WEB_PERMISSIONS`, state text `On`, `Off`, and `(role default)` when no override; a `Reset to default` button removes the override.
- Errors: 409 `name_taken` → `Another agent at this studio already has that name.`; `limit_reached` → `A studio can have up to 5 agents.`

- [ ] **Step 1: Failing tests** (Testing Library; fake clock moved inside `act()`; every async assertion awaited): renders agents grouped by studio; Add posts `{ organization_id, location_id, name, role }` and shows the new row; the switch PATCHes `{ enabled }`; Remove asks, then DELETEs and drops the row; the dialog shows the effective value from role default + override, toggling PATCHes only the changed override, Reset removes the key; role options are exactly the four agent roles; both 409 messages; every `<button>` has an explicit `type`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement with `@/components/ui` primitives and `un1t-*` tokens; status chips `bg-<c>-500/10 text-<c>-700`.
- [ ] **Step 4:** tests → PASS, plus `src/app/settings/integrations-hub/page.test.js` and `AgentAccessCard.test.jsx`.
- [ ] **Step 5: Commit** `MCPAGENT.1 — Agents section on the Agent access card`.

### Task 7: Docs, full checks, PR

**Files:**
- Modify: `CLAUDE.md` (one line under Data access), `docs/rules/data-access.md` (the full rule: a service account is a `profiles` row with no membership rows; lists use `excludeNonPeople`; by-id routes refuse `isServiceAccount`; agents are managed only by org admins; guard names), `docs/architecture/INTEGRATIONS.md` (§ Staff MCP server: replace the "designed for, not built" sentence; add a short "Studio agents" subsection pointing at the spec), `docs/superpowers/specs/2026-11-01-mcp-server-design.md` section 7 (one line: superseded by the 29 Nov design).
- Create: `docs/changelog/entries/<PR number>.md` (after the PR exists, per `docs/changelog/entries/README.md`).

- [ ] **Step 1:** `git fetch origin main && git merge origin/main`; re-check the migration number is still free; rename the file and its test if not.
- [ ] **Step 2:** `npm run build` (alone) → succeeds.
- [ ] **Step 3:** the CI mirror from `CLAUDE.md`, once, not beside the build → all pass.
- [ ] **Step 4:** commit docs; `git push -u origin HEAD:<branch>` after checking no PR for the branch is already merged; `gh pr create --base main`; add the changelog entry; push.
- [ ] **Step 5:** `mcp__ccd_pr__get_status` / `bind_pr`; read CI. Do not merge. The migration is applied only on Richard's word.
