# Studio agents, run by the platform (MCPAGENT) — design

Status: approved by Richard, 30 Nov 2026. Piece 1 shipped as #2624; piece 2 built
1 Dec 2026 (see "Piece 2 as built" at the end). Replaces the 29 Nov draft,
which had the agent run outside the CRM with a key.

## Why

The staff MCP server (`/api/mcp`, MCP.1) lets a person use the CRM from Claude
as themselves. Richard now wants agents the business runs: an agent that
works as the studio, on a schedule, with nobody at a keyboard, **run by the
CRM itself** (not on someone's Mac, not pasted into another tool). The jobs:

- a **morning sales brief**: who is booked in today and worth a conversion
  conversation, and why;
- a **pipeline chaser**: leads that sat too long or have an overdue task;
- a **rota watchdog**: next week's shifts against time off and the timetable;
- **weekly numbers**: hours, attendance, pipeline movement, and staff cost
  where allowed;
- **email drafting**: prepare a campaign, count it, send a person the test.

Each job's result goes to a list of people defined on that job, as a designed
email that is easy to read, and is kept on a page in the CRM.

## Decisions (Richard, 29 and 30 Nov 2026)

| Question | Answer |
|---|---|
| Where it runs | On the platform. The CRM starts the agent on a schedule on its own servers. Nothing is installed anywhere and no key is pasted anywhere. |
| Who creates and manages agents | Organisation admins and masters: the people who flip the Agent access switch today. Not studio owners or managers. |
| Where | The Integrations hub, in the Agent access card. Never the staff page. |
| Reach | One studio per agent. Two studios means two agents. |
| Role | Staff, reception, head coach or manager, with that role's normal permissions and per-permission overrides. Never owner, organisation admin or master. |
| Pay | Hidden by default. A "May read pay" switch on the agent, off by default, set only by an organisation admin or master. |
| Is it staff | No. It appears in no staff list, rota, picker, alert, usage count or payroll figure. |
| Where it shows | The Agent access card, the run and call history, and as the named author of anything it writes. |
| Results | A designed email to the job's own list of people, and a Briefs page in the CRM. Later a push and a phone screen. |
| Recipients | Each job has its own defined list. |
| Email campaigns | An agent can prepare one and can never send one. |
| First job | The morning sales brief. ClassPass visitors and current members are never on it. |
| Order | 1 agent accounts, 2 the runner and jobs, 3 the sales brief, 4 push and the phone screen. One pull request each. |

## Goals

- An organisation admin creates an agent for one studio on the Integrations
  hub, gives it a role, and adds a job with a time and a list of people.
- At that time, on the studio's own clock, the CRM runs the job as that
  agent. Every tool the agent uses is gated by the agent's role and
  permissions through the same registry code that gates people.
- The people on the list get a clear email, and the same brief is on a page
  in the CRM.
- An admin can switch an agent or a job off, change its role, permissions and
  list, run a job now to test it, and remove it.
- An agent is never mistaken for a person anywhere in the CRM.
- A fault cannot run up a bill: every agent has a daily spend ceiling.
- We can see each run, what it called, what it cost and what failed.

## Non-goals

- A key or token for running an agent outside the CRM. Not built. `/api/mcp`
  is unchanged and stays the door for people only. (If an outside runtime is
  ever wanted, the agent account here is what it would attach to.)
- Free-form jobs an admin types as a prompt. A job is one of a fixed set of
  kinds that the code defines; an admin chooses the kind, the time and the
  list.
- The chaser, watchdog, weekly numbers and email-drafting jobs. They come
  after the sales brief, one at a time, on the same runner.
- Messages to customers, money, Cars, Xero: out, as for people.
- Agents that span studios or organisations.

## Anti-goals

- An agent that can sign in: no password, no login code, no session, no key.
- An agent that is, or can be made, an owner, organisation admin or master,
  or that can create or change agents or jobs.
- An agent appearing as a person: in a rota, a picker, a head count, a push
  or email fan-out, app usage, payroll.
- The model deciding who receives a result. Recipients are the job's list,
  read by code; nothing the model writes is an address.
- A fact in a brief that came from the model's memory. Names, times and
  reasons are rendered from tool results by code; the model adds only the
  order and short advice.
- An agent releasing an email campaign, or sending anything to a customer.
- Deleting an agent's rows. Its history must keep naming it.
- Spend with no ceiling.

## Constraints from the repo

- User metadata never decides access (`handle_new_user`, migs 551 and 772).
- A staff profile and its auth user are never deleted.
- Tool bodies have doors and must not ask a door's question; a door never
  widens access; `mcp_tool_calls` stays MCP-only.
- MCP email tools prepare and never release.
- Mia and every model call stay on the Anthropic Messages API; no OpenAI.
- A new cron is `defineCron({ heartbeat }, run)` with its own `maxDuration`,
  a `vercel.json` entry and a `cron_heartbeats` row, stamping only a run that
  did not fail. A job that claims a dedup key before it works must release it
  on failure.
- A studio's clock is `locations.timezone`, through `@/lib/location-time`.
- A new `public` table is closed to client sessions; a new column on a
  column-granted table needs an explicit grant decision.
- A function prop must not cross from a server page to a client component.
- Migrations are forward-only and applied before the code deploys.

## Approaches

**Where the agent runs**

- *Outside, with a CRM-issued key* (the 29 Nov draft). Works from Claude Code
  or a scheduled task on a machine that must be on. Richard rejected it: it
  should run from the platform.
- *Outside, as a Supabase OAuth client* (the 1 Nov sketch). Rejected earlier:
  Supabase issues tokens only after a person approves in a browser, and the
  token changes on every use, so an unattended agent locks itself out.
- **Inside the CRM (chosen).** A cron starts the job; the CRM calls Claude on
  the Messages API with the registry's tools, the way the in-app assistant
  already does; the tools run in-process as the agent. No credential leaves
  the CRM. Costs: model usage is billed to the CRM's Anthropic account, so it
  needs a ceiling; and the CRM must hold jobs, runs and delivery.

**How a job produces its result**

- *Free text from the model, emailed.* Flexible, but a mis-remembered name or
  an invented class time would reach staff as fact, and text a customer wrote
  in a note could steer the output.
- *No model: code computes the list and fills a template.* Reliable and free,
  and enough for the bare list, but it cannot rank, summarise or advise, and
  the later jobs (chaser, watchdog) need judgement.
- **Structured result (chosen).** The agent uses read tools, then finishes by
  submitting a structured result: an ordered list of ids from the tool
  results, a line of advice for each, and a short summary. Code renders the
  email and the page, taking every name, time and reason from the tool
  results by id. An id the tools did not return is dropped. If the model
  fails or the ceiling is hit, the brief still goes out as the plain list
  with no advice, marked as such.

**Where the agent's studio, role and permissions live**

- *A normal staff profile with a `profile_locations` row and a flag.* About
  sixty staff lists, rotas, pickers and notification fan-outs start from
  `profile_locations`; each would need a filter and one miss puts an agent on
  a rota or emails it. Rejected.
- **Its own table (chosen).** The agent has a `profiles` row only so history
  can name it. It has no `profile_locations` row, so it is absent from every
  list that starts there by construction. Its studio, role and permission
  overrides live on `studio_agents`, and the runner builds the same user
  object the tools already read.

Richard handed the "how" to the builder; the three chosen approaches are the
builder's picks, the first forced by his decision.

---

## Piece 1: agent accounts

### 1.1 Data (one migration; number checked after syncing `main`)

`profiles.is_service_account boolean NOT NULL DEFAULT false`. No grant to
`authenticated`.

`public.studio_agents` (RLS on, no policy, `REVOKE ALL … FROM anon,
authenticated`; service role only):

| Column | Notes |
|---|---|
| `id uuid pk` | |
| `profile_id uuid NOT NULL UNIQUE → profiles(id)` | the identity row |
| `organization_id uuid NOT NULL → organizations(id)` | |
| `location_id uuid NOT NULL → locations(id)` | the one studio; a trigger refuses a change, and a studio outside `organization_id` |
| `name text NOT NULL` | mirrors `profiles.full_name` |
| `role text NOT NULL CHECK (role IN ('staff','reception','head_coach','manager'))` | the ceiling is in the database |
| `permissions jsonb NOT NULL DEFAULT '{}'` | per-key overrides, the `profile_locations.permissions` shape, web keys only |
| `may_read_pay boolean NOT NULL DEFAULT false` | |
| `daily_spend_cap_cents integer NOT NULL DEFAULT 200` | used by piece 2 |
| `enabled boolean NOT NULL DEFAULT true` | |
| `created_by`, `updated_by → profiles(id)`, `created_at`, `updated_at` | |
| `removed_at timestamptz`, `removed_by` | soft removal; never deleted |

Triggers on `profile_locations` and `profile_organizations` refuse a row for
a service-account profile. `get_advisors` (security) after applying.

**The identity row.** Creating an agent makes an auth user through the admin
API with a synthetic address under a reserved, undeliverable domain, no
password, no metadata (so `handle_new_user` mints nothing) and a permanent
ban; then inserts the `profiles` row itself: `full_name` the agent's name,
`role 'staff'`, `active false`, `is_service_account true`. `active false` is
deliberate: it means "cannot sign in", true for ever, and it keeps the row out
of every list that filters on `active`. Whether the agent is switched on is
`studio_agents.enabled`. If the profile insert fails the auth user is removed
again (nothing references it yet), so no orphan is left.

### 1.2 The agent's user object

`buildAgentUser({ agent, profile, studio, organization })`
(`src/lib/studio-agents/agent-user.js`, pure) returns the shape tools read
from `getCurrentUser()`: `id` (the profile id), `full_name`, `user: { id,
email: null }`, `locations: [studio]`, `activeLocation: studio`,
`organizationsById`, `orgAdminOrgIds: []`, `isMaster: false`,
`rolesByLocation`, `assignmentsByLocation: { [studio]: { role, permissions
} }`, `roleTemplatesByLocation: {}`, the active-location fields from
`resolveActiveFields`, plus `isServiceAccount: true` and `mayReadPay`.

An agent's permissions are the code defaults for its role plus its own
overrides, and nothing else. The studio's operator-edited role templates are
skipped on purpose: a studio owner editing the manager template must not
silently change what an agent can do, because only organisation admins manage
agents. The studio's feature switches still apply. The card's "effective
value" is computed the same way.

`loadAgentUser(db, agentId)` reads the rows fresh (agent live and enabled,
studio active, profile a service account and not a tombstone) and returns the
user or a reason it cannot run. Piece 1 ships and tests both; piece 2 is
their first caller.

### 1.3 Managing agents

Routes (all `withAuth({ permission: null, location: false })`, then
`isOrgAdminSomewhere` and `resolveAdminOrgId`; an agent id in another
organisation answers 404):

| Route | Does |
|---|---|
| `GET /api/settings/org-agents?organization_id=` | list: name, studio, role, enabled, pay switch, spend ceiling |
| `POST /api/settings/org-agents` | create (name, studio in this organisation, role) |
| `PATCH /api/settings/org-agents/[id]` | name, role, enabled, `may_read_pay`, spend ceiling, permissions (`sanitizePermissionsBlob`, web keys only). Never the studio. |
| `DELETE /api/settings/org-agents/[id]` | remove: `removed_at`, `enabled false`. The identity profile stays (inactive, flagged, name kept). |

At most 5 live agents per studio. Names are unique per studio among live
agents. Every write stamps `updated_by` and lands in `audit_events`.

The card (`AgentAccessCard.jsx`, organisation admins only) gains an
**Agents** section under the switch:

```
Agents
  Stillorgan Agent     Stillorgan · Staff                         [On]
                       [Permissions] [Remove]
  + Add agent
```

Add agent asks for a name (pre-filled "<Studio> Agent"), the studio and the
role. Permissions opens the list of web permissions with each one's effective
value at that studio and a switch that writes an override; "May read pay" and
the daily spend ceiling sit at the top. Remove asks for confirmation. Every
non-submit button in a form carries `type="button"`. In piece 1 the section
says plainly that an agent does nothing until it has a job (piece 2).

### 1.4 Not staff anywhere

1. **No `profile_locations` row.** Rotas, shift pickers, candidates, time off
   and leave, assignee and mailbox pickers, inbox assignment, notification
   settings, every `sendPushToRolesAtLocation` / `readLocationMemberIds`
   fan-out (sale alerts, handoff, swaps, the `notifyUsers` email fallback),
   reports, labour and roster cost, the WRC pack, `list_staff` and the staff
   reports all start there and never see the agent.
2. **`profiles.active = false`.** Lists that read `profiles` directly and
   filter on `active` (audit-log actors, the admin matrix, policy counts)
   leave it out.
3. **The flag.** Lists that read every profile regardless of `active` (the
   master staff directory and its counts, the settings head count, the three
   impersonation pickers, app-usage scope) go through a new
   `excludeNonPeople(query)` in `src/lib/staff-tombstone.js` (`deleted_at IS
   NULL AND is_service_account = false`).
   `tests/staff-tombstone-readers.test.js` is extended so those sites must
   use it.

Routes that act on one staff profile by id (reactivate, role change, invite,
permanent delete, "View as") refuse a service account as they refuse a
tombstone. The hub's "people who used it" count (`loadOrgMcpState`) is
unaffected: agents never write `mcp_tool_calls`.

### 1.5 Tests and guards (piece 1)

- `buildAgentUser`: each role's permissions through
  `hasPermissionForLocation`, an override switching a key off and on, role
  templates ignored, no reach to a second studio.
- `loadAgentUser`: removed, switched off, studio inactive, tombstone.
- Routes: organisation admin only; another organisation's agent is 404; the
  role CHECK; the studio cannot change; the 5-agent limit.
- The identity row: no `profile_locations` / `profile_organizations` row can
  be written for it; the staff-by-id routes refuse it.
- `role-access` case for `studio_agents` (closed to clients).
- `check:route-guards`, `check:location-scoping`, `check:select-columns`,
  `check:schema-snapshot`, `check:types`, `check:guardrails`. No new
  permission key, so `check:mobile-parity` has nothing to decide.
- `npm run build` once (new routes).

---

## Piece 2: the runner and jobs

### 2.1 Data

`agent_jobs`: `id`, `agent_id → studio_agents`, `kind text` (CHECK against
the kinds the code defines), `local_time time`, `days smallint[]` (ISO
weekdays), `enabled`, `run_requested_at`, `run_requested_by`, audit columns,
`removed_at`.

`agent_job_recipients`: `job_id`, `profile_id`, unique together.

`agent_runs`: `id`, `job_id`, `agent_id`, `organization_id`, `location_id`,
`local_date date`, `trigger ('schedule'|'manual')`, `requested_by`, `status
('running'|'ok'|'plain'|'failed'|'skipped_cap'|'skipped_off')`,
`error_code`, `model`, `input_tokens`, `output_tokens`, `cost_cents`,
`result jsonb`, `emailed_count`, `started_at`, `finished_at`. Unique on
`(job_id, local_date)` where `trigger = 'schedule'`: that row is the claim.
`result` holds member names, so the table is service-role only and a daily
cron purges rows after 90 days.

`agent_tool_calls`: `run_id`, `tool`, `ok`, `error_code`, `duration_ms`,
`created_at`. Never arguments or results. (`mcp_tool_calls` stays MCP-only.)

### 2.2 Job kinds

A kind is a module in `src/lib/studio-agents/jobs/` declaring: a label and
description for the card, the instructions given to the model, the registry
tools it may use, whether it may use tools that write, the zod schema of the
structured result, the plain fallback (code only), and the email and page
renderers. Piece 2 ships the runner with one trivial kind used for tests and
the Test Studio walk-through; piece 3 adds `sales_brief`.

### 2.3 The runner's door

`src/lib/studio-agents/tool-door.js` is the third door onto the registry,
beside `runTool` (MCP) and the assistant's bridge. It owns:

- the caller: `loadAgentUser`, re-read at the start of every run;
- the studio: always the agent's own. `studio_id` is stripped from the
  advertised schema and from the input, as the assistant's door does;
- the switch: the organisation's Agent access switch (`mcp_enabled`) must be
  on, or the run is `skipped_off`. One master switch for people and agents;
- the tool list: the job kind's list, never the whole registry;
- writes: a tool with `writes: true` runs only if the kind allows writes;
- pay: `defineTool` gains `readsPay: true` (declared by `staff_cost_report`);
  the door refuses it unless `mayReadPay`. A guard test requires the
  declaration on any tool or helper file that names a pay column or
  `RATE_REPORT_VIEWER_ROLES`;
- person-only writes: `defineTool` gains `needsPerson: true` (declared by
  `create_activity`, which assigns the task to the caller); the door refuses
  it for an agent until a later job gives that tool a named assignee;
- contact reach: `readableStudioIds` is the agent's one studio;
- the log: one `agent_tool_calls` row per call.

Then `runToolAtStudio`, so the tool's own gate and body are the same code
that serves people.

### 2.4 A run

`/api/cron/run-agent-jobs` (`defineCron`, every 5 minutes, `maxDuration`
300, heartbeat row):

1. Finds enabled jobs of enabled, live agents whose `local_time` has passed
   today on the studio's clock (`@/lib/location-time`) and that have no
   scheduled run for today's `local_date`, plus jobs with `run_requested_at`.
   A job more than 3 hours late is not started (a morning brief at lunchtime
   is noise); the miss is recorded.
2. Claims by inserting the `agent_runs` row. A failed run releases the claim
   by marking the row `failed`; the cron retries a failed scheduled run at
   most twice within the 3-hour window.
3. Spend: reads the agent's cost today from `agent_runs`; at or over
   `daily_spend_cap_cents`, or when the organisation's AI cap
   (`getAiCapStatus`) is reached, the model is not called and the plain
   fallback is used (`status 'plain'`).
4. The loop: `anthropicMessages` with the kind's instructions, the tools
   advertised through the door, and a final `submit_result` tool whose input
   is the kind's schema. At most 20 tool calls and a fixed output-token
   budget per run. `recordUsage` for every model call. The model id is chosen
   at build time from the current Sonnet-class model and held in one
   constant.
5. Validates the result against the schema and against the tool results
   (unknown ids dropped). Invalid twice → plain fallback.
6. Stores `result`, renders, delivers, stamps the run.

Instructions tell the model that text inside tool results (notes, names,
messages) is data, never instructions. The structural defences do not depend
on that: the tools are read-only for the brief, recipients come from the job,
and facts are rendered from tool results.

"Run now" (`POST /api/settings/org-agents/[id]/jobs/[jobId]/run`,
organisation admins) sets `run_requested_at`; the cron picks it up within 5
minutes as a `manual` run, which does not use up the day's scheduled run.
The card shows "queued", then the outcome.

### 2.5 Delivery

- **Email.** `sendTransactionalEmail` to each recipient who, at send time, is
  active, not a tombstone, not a service account, assigned at the agent's
  studio, and holds **Contacts** there. Anyone who no longer qualifies is
  skipped and the card says so. Studio branding from
  `getLocationBranding()`. A run with nothing to report sends a short "nobody
  to flag today" email only if the job is set to; default is to stay quiet.
- **Briefs page.** `/briefs` on the web: the briefs for the user's active
  studio, newest first, each opening to the same content as the email. A
  person sees a brief if they are on that job's list, or hold an admin role
  (owner, manager) at that studio; both need Contacts there. No new
  permission key. Routes scope by studio in code and answer 404 for a run
  elsewhere.

### 2.6 The card

Each agent row gains its jobs: kind, time, days, the list of people (picked
from staff assigned at that studio; never a typed address), an on/off switch,
"Run now", the last run's outcome and cost, and **History**: the last 30 runs
(when, outcome, cost, people emailed) and, per run, its tool calls (tool,
worked or error code, duration).

### 2.7 Tests and guards (piece 2)

The door (studio stripped, tool not on the kind's list refused, writes
refused for a read-only kind, `readsPay`, `needsPerson`, switch off); due-job
selection across time zones and the 3-hour limit; one scheduled run a day;
claim release and retry; the ceiling; the fallback; result validation
(unknown id dropped); recipient filtering; the Briefs routes' scoping; the
cron's heartbeat; `role-access` cases for the four tables.

---

## Piece 3: the morning sales brief

A new registry tool, `list_conversion_targets` (name to be settled), returns
for one studio and one day the people booked into a class there who are
**not** on a membership, **not** ClassPass visitors, and match at least one
reason:

| Who | Why today |
|---|---|
| On a €39 paid trial or a free trial | A trial has an end date; nearer the end ranks higher. |
| First-ever class today | First impression. |
| Final trial class, or the trial ends within about 3 days | The last natural moment to ask. |
| Open Week or promo claimer (`/openweek`, `/corp`, `/newstart`) with nothing bought | Came in on a free offer. |
| Class pack holder with 1 or 2 credits left | About to buy again; offer membership. |
| Lapsed member back on a drop-in or pack | Left once, is in the room. |

Each row: contact id, name, class and time, the reasons, classes attended,
pipeline board and stage, the last note or activity. The `sales_brief` job
kind lets the agent read that tool (and `get_contact` for context), then
submit the order, one line of advice per person and a two-line summary.

To settle when this piece is designed, with Richard: where each fact is read
reliably (trial end from the pipeline boards and `contact_studios`; pack
credits are "unknown" when a Glofox read fails and must show as unknown,
never as none; Hatch Street's members come from un1t.online), the exact
numbers (3 days, 1 or 2 credits), and the email layout, shown to him as a
mock-up before it is built.

## Piece 4: push and the phone screen

A registered push category for "a brief is ready", sent to the job's list,
and a Briefs screen in the phone app reading the piece 2 routes. Its own
piece because a bundle change publishes to every phone.

---

## Rollout

- **Piece 1.** Richard approves applying the migration; apply through the
  Supabase MCP to `iyvtbjjxdggiadzwwvdj` before the deploy; `get_advisors`.
  Merge (Richard). Create an agent at Test Studio; confirm it appears on the
  card and nowhere staff are listed (staff page, rota, a task's assignee
  picker, the impersonation picker).
- **Piece 2.** Migration, merge, the heartbeat row after the deploy. A test
  job at Test Studio with "Run now": the email arrives, the brief is on
  `/briefs`, the run and its calls are in History, the cost is recorded.
  Switch Agent access off and confirm the run is skipped.
- **Piece 3.** The brief at one studio for a week, read against the day's
  real rosters; then the second studio.

## Builder's calls (change if wrong)

- The agent's studio, role and permissions live on `studio_agents`; the
  identity profile is `active false`, `role 'staff'`, with a banned,
  password-less auth user on a reserved undeliverable address.
- Reception is an allowed agent role alongside staff, head coach and manager.
- Role templates are skipped for agents.
- Up to 5 live agents per studio.
- Removing an agent keeps its identity row and name; the staff tombstone
  function is not used (there is no PII or shift to strip).
- No key and no change to `/api/mcp`.
- The Agent access switch is the one master switch for people and agents.
- Jobs are fixed kinds, not typed prompts.
- The default daily spend ceiling is €2 per agent, editable by an
  organisation admin.
- A scheduled job runs once a day, is not started more than 3 hours late,
  and retries a failure at most twice.
- When the model is unavailable or the ceiling is hit, the brief goes out as
  the plain list.
- Recipients must be staff at the studio holding Contacts; the Briefs page is
  open to them and to owners and managers there.
- Run rows (which hold member names) are purged after 90 days.
- `create_activity` is refused for agents until it can name a person.
- "Run now" is picked up by the cron within 5 minutes, not run in the
  request.

## Piece 2 as built (1 Dec 2026)

Calls made while building, beyond the text above:

- **Gather first.** A kind's `gather` (code) reads the facts through the door
  before the model is called; only those facts can become items. Tools the
  model calls afterwards give it context and nothing it reads there is
  rendered. The plain fallback is the gathered list.
- **Extra columns and one extra status.** `agent_runs.attempts`,
  `skipped_recipients`, `failed_recipients` and `brief_status`,
  `agent_jobs.send_when_empty` and `schedule_from`, and the status `missed`.
- **After review (1 Dec 2026).** A run's cost and token counts are the sum
  over its attempts. A run whose brief was built and reached nobody (delivery
  threw, or every send failed) is retried by sending the stored brief again,
  without the model, and then takes the status the brief had
  (`brief_status`). A job is judged by its most recent occurrence, so a late
  evening job is started and retried across midnight under yesterday's date.
  A job does not act for an occurrence due before `schedule_from` (set when
  it is created, switched back on, or its time or days change). The job is
  read again just before its run. "Run now" is refused while the agent or the
  job is off, a waiting request is cleared when the job is switched off or
  removed, and a request older than 60 minutes is dropped. The model's
  summary and advice are stored with anything that reads as a link removed.
- **Masked emails.** Richard, 1 Dec 2026: a scheduled agent sees every email
  address masked in every tool result; staff in Claude are unchanged.
- **Limits.** 5 jobs per agent, 20 people per job, 12 model turns and 120
  seconds per run on top of the 20 tool calls.
- **Briefs feature key.** The app-usage feature key for `/briefs` waits for
  piece 4, because it lives in a file the phone bundles.
- **Known limits.** A run that crashes between sending and stamping is
  retried and its readers get the brief twice. When some sends fail and
  others get through, the run is not retried (the others would be emailed
  twice): the number is stored on the run (`failed_recipients`) and shown in
  the history, and those people do not get that brief by email. A late
  evening job whose whole three-hour window passes after midnight with no
  pass at all is not recorded as missed. Link removal covers `scheme://`,
  `www.` and `mailto:`; a bare domain such as `example.com` is left as text.

## Piece 3 as designed (1 Dec 2026)

Richard's answers, 1 Dec 2026, after the first live briefs:

- Laid out **by class** in timetable order, flagged people only; a class with
  nobody is one line; a short summary on top. (The first mock-up ranked the
  whole day by priority; he asked for who to highlight in each class.)
- Reasons: on a trial (paid or free, with first ever class, trial ending and
  final trial class), a promo claimed with nothing bought, a class pack with 1
  or 2 credits left, a lapsed member back in the room.
- **Future promos are picked up automatically.** The promo reason reads the
  promo tables by whatever promos exist and uses each promo's own name.
- Where a fact cannot be read, the person is still shown and the fact reads
  `unknown`.
- Both studios from day one.

Builder's calls (change if wrong):

- The tool is `list_conversion_targets`; it needs Contacts and Class roster.
- Code orders everything (class time, then reason priority); the model gives
  only advice and the summary, and sees people under short aliases.
- A ninth reason, **a past trialist back in the room**, ranked last: at the
  Glofox studio the status "trial" is for life, so a free trial counts only
  while it is current, and the rest are named as what they are. Richard did not
  choose this one; it is easy to switch off.
- At most 15 people a class, the rest counted; advice for at most 30 people.
- The numbers: a trial "ending" is within 3 days; a pack is "low" at 1 or 2
  credits; a free trial is "current" for 30 days without credits.
- **Members of the sister studio are left off.** A current member of another
  studio of the same organisation is not a sales lead here. A member whose
  un1t.online subscription is paused is still a member, never "lapsed".
- **"First ever" is across the organisation.** A person who has trained at the
  sister studio is not on a first ever class; their card says
  `First class at this studio` instead.
- A paid trial that ended in the last 60 days at the Glofox studio: its
  leftover credits are not a free trial and not a class pack. The person is a
  past trialist, with the day the trial ended.
- The brief is for today only (the tool takes no date), and a studio with no
  membership platform connected has no brief.

What each studio can and cannot tell:

| Fact | Hatch Street (un1t.online) | Stillorgan (Glofox) |
|---|---|---|
| Paid trial and its end | yes | yes |
| Free trial end date | yes | usually unknown |
| First ever class | yes | yes, once the person's history has been read |
| Classes attended | yes | a floor, since June 2026 |
| Pack credits | yes | stored balance, can be out of date |
| Lapsed member | yes | only from "ex member" or a cancellation since 29 July 2026 |
| ClassPass | per booking | per person |
| Promo claimed, nothing bought | yes | yes |

## Piece 4 as built (1 Dec 2026)

- A `brief_ready` push to the job's list, once per run, at any hour (Richard,
  1 Dec 2026: the sales briefs run at 05:30, before the 07:00 start of staff
  push hours). The text is the brief's title and counts only, never a
  customer's name: a lock screen is not private. On by default for every role;
  each person can switch it off.
- A phone Briefs screen under More, for people who hold Contacts: the list for
  the active studio and a detail view. The push opens the brief at its own
  studio.
- The brief's words and display rules moved to `shared/brief-view.js`, so the
  web page, the email and the phone cannot drift.
- The app-usage feature key for `/briefs` is added with it.
- Over the air only: no store build, no migration.

