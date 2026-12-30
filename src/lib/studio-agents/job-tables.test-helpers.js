// MCPAGENT.2 — test stand-ins for the four tables of mig 889 (agent_jobs,
// agent_job_recipients, agent_runs, agent_tool_calls).
//
// They are not in supabase/schema/snapshot.json until the migration is
// applied, so the checked fake (createFakeDb) refuses them. This serves those
// four from memory and passes every other table through to the checked fake.
// It honours the filters the job code uses (eq, in, is, order, limit, range),
// PROJECTS a select to the columns asked for (so "never returns `result`" is a
// real check) and can be told to fail one operation on one table.
//
// Remove it, and use createFakeDb alone, once the snapshot holds the tables.

import { randomUUID } from 'node:crypto'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

export const JOB_TABLES = ['agent_jobs', 'agent_job_recipients', 'agent_runs', 'agent_tool_calls']

const DEFAULTS = {
  agent_jobs: () => ({
    id: randomUUID(), send_when_empty: false, enabled: true, run_requested_at: null, run_requested_by: null,
    schedule_from: new Date().toISOString(),
    created_by: null, updated_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    removed_at: null, removed_by: null,
  }),
  agent_job_recipients: () => ({ added_by: null, created_at: new Date().toISOString() }),
  agent_runs: () => ({ id: randomUUID() }),
  agent_tool_calls: () => ({ id: randomUUID() }),
}

const isNil = (v) => v === null || v === undefined

function builder(state, table) {
  const q = { op: 'select', filters: [], orders: [], limit: null, range: null, payload: null, columns: null, one: null }
  const matches = (row) => q.filters.every((f) => f(row))

  function project(rows) {
    if (!q.columns || q.columns === '*') return rows.map((r) => ({ ...r }))
    const names = q.columns.split(',').map((c) => c.trim()).filter(Boolean)
    return rows.map((r) => Object.fromEntries(names.map((n) => [n, r[n] ?? null])))
  }

  function run() {
    state.calls.push({ table, op: q.op, columns: q.columns, payload: q.payload })
    const failure = state.errors[table]?.[q.op]
    if (failure) return { data: null, error: failure }

    let rows
    if (q.op === 'insert') {
      rows = [].concat(q.payload).map((r) => ({ ...DEFAULTS[table](), ...r }))
      state.tables[table].push(...rows)
    } else if (q.op === 'update') {
      rows = state.tables[table].filter(matches)
      for (const row of rows) Object.assign(row, q.payload)
    } else if (q.op === 'delete') {
      rows = state.tables[table].filter(matches)
      state.tables[table] = state.tables[table].filter((r) => !rows.includes(r))
    } else {
      rows = state.tables[table].filter(matches)
      for (const [column, ascending] of [...q.orders].reverse()) {
        rows = [...rows].sort((a, b) => (a[column] === b[column] ? 0 : (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1)))
      }
      if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1)
      if (q.limit !== null) rows = rows.slice(0, q.limit)
    }

    // A write answers rows only when the caller asked with .select().
    if (q.op !== 'select' && q.columns === null) return { data: null, error: null }
    const data = project(rows)
    if (q.one === 'maybeSingle') {
      return data.length > 1 ? { data: null, error: { code: 'PGRST116', message: 'more than one row' } } : { data: data[0] ?? null, error: null }
    }
    if (q.one === 'single') {
      return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'not exactly one row' } }
    }
    return { data, error: null }
  }

  const b = {
    select(columns = '*') { q.columns = columns; return b },
    insert(payload) { q.op = 'insert'; q.payload = payload; return b },
    update(payload) { q.op = 'update'; q.payload = payload; return b },
    delete() { q.op = 'delete'; return b },
    // NULL never equals anything, as in Postgres.
    eq(column, value) { q.filters.push((r) => !isNil(r[column]) && r[column] === value); return b },
    in(column, values) { q.filters.push((r) => values.includes(r[column])); return b },
    is(column, value) { q.filters.push((r) => (value === null ? isNil(r[column]) : r[column] === value)); return b },
    order(column, { ascending = true } = {}) { q.orders.push([column, ascending]); return b },
    limit(n) { q.limit = n; return b },
    range(from, to) { q.range = [from, to]; return b },
    maybeSingle() { q.one = 'maybeSingle'; return b },
    single() { q.one = 'single'; return b },
    then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject) },
  }
  return b
}

/**
 * Serve the four job tables from memory on top of a checked fake.
 * @param {object} db a createFakeDb() client
 * @param {object} [seed] rows by table name
 * @param {{ errors?: object }} [options] `errors[table][op]` makes that operation answer the error
 * @returns the same db, with `db.jobTables` (live rows), `db.jobCalls` and `db.jobErrors` (settable)
 */
export function withJobTables(db, seed = {}, { errors = {} } = {}) {
  const state = { tables: Object.fromEntries(JOB_TABLES.map((t) => [t, [...(seed[t] || [])]])), calls: [], errors }
  const real = db.from.bind(db)
  db.from = (table) => (JOB_TABLES.includes(table) ? builder(state, table) : real(table))
  Object.defineProperty(db, 'jobTables', { get: () => state.tables })
  db.jobCalls = state.calls
  db.jobErrors = state.errors
  return db
}

// ── One small world the job tests share ─────────────────────────────────────

export const ORG = 'c0000000-0000-4000-8000-000000000001'
export const OTHER_ORG = 'c0000000-0000-4000-8000-000000000002'
export const STUDIO = 'a0000000-0000-4000-8000-000000000001'
export const FOREIGN_STUDIO = 'a0000000-0000-4000-8000-000000000002'
export const AGENT = 'e0000000-0000-4000-8000-000000000001'
export const SIBLING_AGENT = 'e0000000-0000-4000-8000-000000000003'
export const FOREIGN_AGENT = 'e0000000-0000-4000-8000-000000000002'
export const JOB = '10000000-0000-4000-8000-000000000001'
export const SIBLING_JOB = '10000000-0000-4000-8000-000000000003'
export const FOREIGN_JOB = '10000000-0000-4000-8000-000000000002'
export const ADMIN = 'b0000000-0000-4000-8000-000000000001'
export const pid = (n) => `d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
/** Ann and Olive hold Contacts at STUDIO. Rory works elsewhere; Olga has Contacts switched off. */
export const ANN = pid(1)
export const OLIVE = pid(2)
export const RORY = pid(3)
export const OLGA = pid(4)

export const agentRow = (id, organization_id, location_id, over = {}) => ({
  id, profile_id: `f${id.slice(1)}`, organization_id, location_id, name: 'Morning Agent', role: 'staff', permissions: {},
  may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z', removed_at: null, ...over,
})

export const jobRow = (id, agent_id, over = {}) => ({
  ...DEFAULTS.agent_jobs(), id, agent_id, kind: 'todays_classes', local_time: '07:00:00', days: [1, 2, 3, 4, 5],
  created_at: '2026-11-02T10:00:00Z', updated_at: '2026-11-02T10:00:00Z', ...over,
})

const person = (n, name, over = {}) => ({
  id: pid(n), email: `${name.toLowerCase()}@example.com`, full_name: name, role: 'staff', active: true,
  employment_type: 'fte', deleted_at: null, is_service_account: false, ...over,
})
const link = (n, role, over = {}) => ({
  id: `d0000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`, profile_id: pid(n), location_id: STUDIO, role, permissions: {}, ...over,
})

/**
 * A studio with one agent (AGENT) and one job (JOB, emailed to Ann), a
 * sibling agent at the same studio with its own job, and another
 * organisation's agent and job.
 */
export function jobWorld({ jobs, recipients, runs = [], calls = [], errors = {}, jobErrors = {} } = {}) {
  const db = createFakeDb({
    tables: {
      locations: [
        { id: STUDIO, organization_id: ORG, name: 'Test Studio', slug: 'test-studio', active: true, features: {} },
        { id: FOREIGN_STUDIO, organization_id: OTHER_ORG, name: 'Elsewhere', slug: 'elsewhere', active: true, features: {} },
      ],
      profiles: [person(1, 'Ann'), person(2, 'Olive'), person(3, 'Rory'), person(4, 'Olga')],
      profile_locations: [
        link(1, 'staff'), link(2, 'owner'),
        link(3, 'manager', { location_id: FOREIGN_STUDIO }),
        link(4, 'manager', { permissions: { contacts: false } }),
      ],
      // Contacts is not a coach default (ROLEDEFAULTS.1): this studio gives it.
      location_role_permissions: [{ location_id: STUDIO, role: 'staff', employment_type: 'all', permissions: { contacts: true } }],
      studio_agents: [
        agentRow(AGENT, ORG, STUDIO),
        agentRow(SIBLING_AGENT, ORG, STUDIO, { name: 'Sibling Agent' }),
        agentRow(FOREIGN_AGENT, OTHER_ORG, FOREIGN_STUDIO, { name: 'Their Agent' }),
      ],
    },
    errors,
  })
  return withJobTables(db, {
    agent_jobs: jobs || [jobRow(JOB, AGENT), jobRow(SIBLING_JOB, SIBLING_AGENT), jobRow(FOREIGN_JOB, FOREIGN_AGENT)],
    agent_job_recipients: recipients || [{ job_id: JOB, profile_id: ANN, added_by: ADMIN, created_at: '2026-11-02T10:00:00Z' }],
    agent_runs: runs,
    agent_tool_calls: calls,
  }, { errors: jobErrors })
}

// ── Who is calling (the shapes getCurrentUser answers) ──────────────────────

const base = { locations: [{ id: STUDIO, organization_id: ORG }], activeLocation: { id: STUDIO, organization_id: ORG }, activeOrganization: { id: ORG } }
export const ORG_ADMIN_USER = { id: ADMIN, role: 'owner', orgAdminOrgIds: [ORG], rolesByLocation: { [STUDIO]: 'owner' }, ...base }
/** An owner at the studio who is NOT an organisation admin. */
export const STUDIO_OWNER_USER = { id: 'b0000000-0000-4000-8000-000000000002', role: 'owner', orgAdminOrgIds: [], rolesByLocation: { [STUDIO]: 'owner' }, ...base }
