// MCPAGENT.2 — a small in-memory service-role client for the scheduling
// tests (schedule.test.js and the run-agent-jobs route test).
//
// agent_jobs and agent_runs (mig 889) are not in supabase/schema/snapshot.json
// until the migration is applied, so the checked fake (createFakeDb) refuses
// them. This one serves the four tables a cron pass touches and honours what
// the properties under test depend on:
//   * the filters the scheduling code uses (eq, in, is, lt), order and range;
//   * a write answers rows only when asked with .select();
//   * the unique claim index of mig 889, agent_runs_schedule_claim, on
//     (job_id, local_date) WHERE trigger = 'schedule': a second insert answers
//     23505, as Postgres does;
//   * one operation on one table can be made to fail.
//
// Replace it with createFakeDb once the snapshot holds the tables.

import { randomUUID } from 'node:crypto'

const TABLES = ['agent_jobs', 'agent_runs', 'studio_agents', 'locations']
const isNil = (v) => v === null || v === undefined

const RUN_DEFAULTS = () => ({
  id: randomUUID(), requested_by: null, attempts: 1, error_code: null, model: null, input_tokens: 0, output_tokens: 0,
  cost_cents: 0, result: null, brief_status: null, emailed_count: null, skipped_recipients: null, failed_recipients: null,
  finished_at: null,
})

const CLAIM_CONFLICT = { code: '23505', message: 'duplicate key value violates unique constraint "agent_runs_schedule_claim"' }

function builder(state, table) {
  const q = { op: 'select', filters: [], orders: [], range: null, payload: null, columns: null, one: null }
  const matches = (row) => q.filters.every((f) => f(row))

  function project(rows) {
    if (!q.columns || q.columns === '*') return rows.map((r) => ({ ...r }))
    const names = q.columns.split(',').map((c) => c.trim()).filter(Boolean)
    return rows.map((r) => Object.fromEntries(names.map((n) => [n, r[n] ?? null])))
  }

  function run() {
    state.calls.push({ table, op: q.op, columns: q.columns, payload: q.payload, range: q.range, orders: q.orders })
    const failure = state.errors[table]?.[q.op]
    const error = typeof failure === 'function' ? failure(q) : failure
    if (error) return { data: null, error }

    let rows
    if (q.op === 'insert') {
      rows = [].concat(q.payload).map((r) => (table === 'agent_runs' ? { ...RUN_DEFAULTS(), ...r } : { id: randomUUID(), ...r }))
      if (table === 'agent_runs') {
        for (const row of rows) {
          const taken = row.trigger === 'schedule' && state.tables.agent_runs.some((r) => (
            r.trigger === 'schedule' && r.job_id === row.job_id && r.local_date === row.local_date
          ))
          if (taken) return { data: null, error: CLAIM_CONFLICT }
        }
      }
      state.tables[table].push(...rows)
    } else if (q.op === 'update') {
      rows = state.tables[table].filter(matches)
      for (const row of rows) Object.assign(row, q.payload)
    } else {
      rows = state.tables[table].filter(matches)
      for (const [column, ascending] of [...q.orders].reverse()) {
        rows = [...rows].sort((a, b) => (a[column] === b[column] ? 0 : (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1)))
      }
      if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1)
    }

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
    // NULL never equals anything, as in Postgres.
    eq(column, value) { q.filters.push((r) => !isNil(r[column]) && r[column] === value); return b },
    in(column, values) { q.filters.push((r) => values.includes(r[column])); return b },
    is(column, value) { q.filters.push((r) => (value === null ? isNil(r[column]) : r[column] === value)); return b },
    lt(column, value) { q.filters.push((r) => !isNil(r[column]) && r[column] < value); return b },
    order(column, { ascending = true } = {}) { q.orders.push([column, ascending]); return b },
    range(from, to) { q.range = [from, to]; return b },
    maybeSingle() { q.one = 'maybeSingle'; return b },
    single() { q.one = 'single'; return b },
    then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject) },
  }
  return b
}

/**
 * @param {object} [seed] rows by table name
 * @param {{ errors?: object }} [options] `errors[table][op]`: an error object, or
 *        a function of the query that answers one (or null to let it through)
 * @returns {{ from: Function, tables: object, calls: object[], errors: object }}
 */
export function makeScheduleDb(seed = {}, { errors = {} } = {}) {
  const state = {
    tables: Object.fromEntries(TABLES.map((t) => [t, (seed[t] || []).map((r) => ({ ...r }))])),
    calls: [],
    errors,
  }
  return {
    from(table) {
      if (!TABLES.includes(table)) throw new Error(`unexpected table ${table}`)
      return builder(state, table)
    },
    get tables() { return state.tables },
    calls: state.calls,
    errors: state.errors,
  }
}

// ── One small world ─────────────────────────────────────────────────────────

export const ORG = 'c0000000-0000-4000-8000-000000000001'
export const STUDIO = 'a0000000-0000-4000-8000-000000000001'
export const NY_STUDIO = 'a0000000-0000-4000-8000-000000000002'
export const AGENT = 'e0000000-0000-4000-8000-000000000001'
export const NY_AGENT = 'e0000000-0000-4000-8000-000000000002'
export const JOB = '10000000-0000-4000-8000-000000000001'
export const JOB_2 = '10000000-0000-4000-8000-000000000002'
export const NY_JOB = '10000000-0000-4000-8000-000000000003'
export const ADMIN = 'b0000000-0000-4000-8000-000000000001'

export const studioRow = (id, over = {}) => ({
  id, name: 'Test Studio', organization_id: ORG, timezone: 'Europe/Dublin', features: {}, active: true, ...over,
})
export const agentRow = (id, location_id, over = {}) => ({
  id, profile_id: `f${id.slice(1)}`, organization_id: ORG, location_id, name: 'Morning Agent', role: 'staff', permissions: {},
  may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, created_at: '2026-11-01T10:00:00.000Z',
  updated_at: '2026-11-01T10:00:00.000Z', removed_at: null, ...over,
})
export const jobRow = (id, agent_id, over = {}) => ({
  id, agent_id, kind: 'todays_classes', local_time: '07:00:00', days: [1, 2, 3, 4, 5, 6, 7], send_when_empty: false, enabled: true,
  run_requested_at: null, run_requested_by: null, schedule_from: '2026-11-02T10:00:00.000Z', created_by: null, updated_by: null,
  created_at: '2026-11-02T10:00:00.000Z',
  updated_at: '2026-11-02T10:00:00.000Z', removed_at: null, removed_by: null, ...over,
})
export const runRow = (over = {}) => ({
  ...RUN_DEFAULTS(), job_id: JOB, agent_id: AGENT, organization_id: ORG, location_id: STUDIO, local_date: '2026-12-01',
  trigger: 'schedule', status: 'running', started_at: '2026-12-01T07:00:00.000Z', ...over,
})

/** A Dublin studio with one agent and one 07:00 every-day job. */
export function scheduleWorld({ jobs, runs = [], agents, locations, errors = {} } = {}) {
  return makeScheduleDb({
    locations: locations || [studioRow(STUDIO), studioRow(NY_STUDIO, { name: 'New York', timezone: 'America/New_York' })],
    studio_agents: agents || [agentRow(AGENT, STUDIO), agentRow(NY_AGENT, NY_STUDIO)],
    agent_jobs: jobs || [jobRow(JOB, AGENT)],
    agent_runs: runs,
  }, { errors })
}
