// MCPAGENT.2 — behavioural test for migration 889 (agent jobs, their
// recipients, runs and tool calls). Boots PGlite with reduced tables, a stub
// of private.log_mutation, and replays the real file.
// Fictional ids and values only: the repo is public.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'

const runSql = (db, text) => db['exec'](text)
const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/889_agent_jobs_and_runs.sql'), 'utf8')
// The statements, without the header and the comments.
const SQL = sqlCode(MIG)

const ORG = '00000000-0000-4000-8000-0000000000a1'
const LOC = '00000000-0000-4000-8000-0000000000a2'
const PERSON = '00000000-0000-4000-8000-0000000000c1'
const PERSON_2 = '00000000-0000-4000-8000-0000000000c2'
const AGENT_PROFILE = '00000000-0000-4000-8000-0000000000d1'
const AGENT_PROFILE_2 = '00000000-0000-4000-8000-0000000000d2'
const AGENT = '00000000-0000-4000-8000-0000000000e1'
const AGENT_2 = '00000000-0000-4000-8000-0000000000e2'

const TABLES = ['agent_jobs', 'agent_job_recipients', 'agent_runs', 'agent_tool_calls']
const FUNCTIONS = ['private.agent_jobs_guard()', 'private.agent_job_recipients_guard()']

const SETUP = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA private;
  CREATE FUNCTION private.log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ begin return coalesce(NEW, OLD); end $$;
  CREATE TABLE public.organizations (id uuid PRIMARY KEY);
  CREATE TABLE public.locations (id uuid PRIMARY KEY, organization_id uuid REFERENCES public.organizations(id));
  CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, active boolean DEFAULT true, is_service_account boolean NOT NULL DEFAULT false);
  CREATE TABLE public.studio_agents (id uuid PRIMARY KEY, profile_id uuid REFERENCES public.profiles(id), organization_id uuid, location_id uuid, name text);
  INSERT INTO public.organizations VALUES ('${ORG}');
  INSERT INTO public.locations VALUES ('${LOC}', '${ORG}');
  INSERT INTO public.profiles (id, full_name) VALUES ('${PERSON}', 'A Person'), ('${PERSON_2}', 'Another Person');
  INSERT INTO public.profiles (id, full_name, active, is_service_account) VALUES ('${AGENT_PROFILE}', 'Agent One', false, true), ('${AGENT_PROFILE_2}', 'Agent Two', false, true);
  INSERT INTO public.studio_agents VALUES ('${AGENT}', '${AGENT_PROFILE}', '${ORG}', '${LOC}', 'Agent One'), ('${AGENT_2}', '${AGENT_PROFILE_2}', '${ORG}', '${LOC}', 'Agent Two');
`

let db
beforeEach(async () => {
  db = new PGlite()
  await runSql(db, SETUP)
  await runSql(db, MIG)
})
afterEach(async () => { await db.close() })

const addJob = ({ agent = AGENT, kind = 'todays_classes', time = '07:00', days = '{1,2,3,4,5}' } = {}) =>
  db.query(`INSERT INTO public.agent_jobs (agent_id, kind, local_time, days) VALUES ($1,$2,$3,$4) RETURNING *`, [agent, kind, time, days])
const jobId = async (over) => (await addJob(over)).rows[0].id
const addRun = (job, { date = '2026-12-01', trigger = 'schedule', status = 'running' } = {}) =>
  db.query(`INSERT INTO public.agent_runs (job_id, agent_id, organization_id, location_id, local_date, trigger, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [job, AGENT, ORG, LOC, date, trigger, status])

describe('migration 889: the file', () => {
  it.each(TABLES)('creates %s, turns row-level security on and revokes every client privilege', (table) => {
    expect(SQL).toContain(`CREATE TABLE IF NOT EXISTS public.${table} (`)
    expect(SQL).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`)
    expect(SQL).toContain(`REVOKE ALL ON public.${table} FROM anon, authenticated;`)
  })

  it('writes no policy and no grant', () => {
    expect(SQL).not.toMatch(/CREATE\s+POLICY/i)
    expect(SQL).not.toMatch(/\bGRANT\b/i)
  })

  it('holds the brief status CHECK list verbatim', () => {
    expect(SQL).toContain(`CHECK (brief_status IN ('ok', 'plain', 'skipped_cap'))`)
  })

  it('holds the three CHECK lists verbatim', () => {
    expect(SQL).toContain(`CHECK (kind IN ('todays_classes'))`)
    expect(SQL).toContain(`CHECK (trigger IN ('schedule', 'manual'))`)
    expect(SQL).toContain(`CHECK (status IN ('running', 'ok', 'plain', 'failed', 'missed', 'skipped_cap', 'skipped_off'))`)
  })

  it('holds the scheduled claim as a partial unique index', () => {
    expect(SQL).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS agent_runs_schedule_claim\s+ON public\.agent_runs \(job_id, local_date\)\s+WHERE trigger = 'schedule';/)
  })

  it('removes a run\'s tool calls and a job\'s recipients with their parent', () => {
    expect(SQL).toMatch(/run_id\s+uuid\s+NOT NULL REFERENCES public\.agent_runs\(id\) ON DELETE CASCADE/)
    expect(SQL).toMatch(/job_id\s+uuid\s+NOT NULL REFERENCES public\.agent_jobs\(id\) ON DELETE CASCADE/)
  })

  it.each(FUNCTIONS)('revokes %s from PUBLIC, anon and authenticated', (fn) => {
    expect(SQL).toContain(`REVOKE EXECUTE ON FUNCTION ${fn} FROM PUBLIC, anon, authenticated;`)
  })

  it('says it was not applied when written', () => {
    expect(MIG).toMatch(/NOT APPLIED when this file was written/)
  })
})

describe('migration 889: agent_jobs', () => {
  it('applies twice without error', async () => {
    await runSql(db, MIG)
  })

  it('defaults: enabled, quiet on an empty day, no run requested, not removed', async () => {
    const { rows } = await addJob()
    expect(rows[0]).toMatchObject({ enabled: true, send_when_empty: false, run_requested_at: null, run_requested_by: null, removed_at: null, days: [1, 2, 3, 4, 5] })
  })

  it('schedule_from is set to now on insert and can never be null', async () => {
    const { rows } = await addJob()
    expect(Math.abs(Date.now() - new Date(rows[0].schedule_from).getTime())).toBeLessThan(60_000)
    await expect(db.query(`UPDATE public.agent_jobs SET schedule_from = NULL WHERE id = $1`, [rows[0].id])).rejects.toThrow(/schedule_from/)
  })

  it.each(['morning_sales_brief', 'anything', ''])('refuses the kind %s', async (kind) => {
    await expect(addJob({ kind })).rejects.toThrow(/agent_jobs_kind_check/)
  })

  it.each(['{}', '{0}', '{8}', '{1,9}', '{NULL}', '{{1,2},{3,4}}'])('refuses the days %s', async (days) => {
    await expect(addJob({ days })).rejects.toThrow(/agent_jobs_days_check/)
  })

  it.each(['{1}', '{7}', '{1,2,3,4,5,6,7}'])('accepts the days %s', async (days) => {
    await expect(addJob({ days })).resolves.toBeTruthy()
  })

  it('refuses an agent that does not exist', async () => {
    await expect(addJob({ agent: '00000000-0000-4000-8000-0000000000ff' })).rejects.toThrow(/foreign key/)
  })

  it('refuses a sixth live job for one agent, and allows it once one is removed', async () => {
    const ids = []
    for (let n = 1; n <= 5; n++) ids.push(await jobId({ time: `0${n}:00` }))
    await expect(addJob()).rejects.toThrow(/agent_jobs: limit of 5 live jobs per agent/)
    await expect(addJob({ agent: AGENT_2 })).resolves.toBeTruthy()
    await db.query(`UPDATE public.agent_jobs SET removed_at = now() WHERE id = $1`, [ids[0]])
    await expect(addJob()).resolves.toBeTruthy()
  })

  it('refuses bringing a removed job back past the limit', async () => {
    const first = await jobId()
    await db.query(`UPDATE public.agent_jobs SET removed_at = now() WHERE id = $1`, [first])
    for (let n = 1; n <= 5; n++) await addJob({ time: `0${n}:00` })
    await expect(db.query(`UPDATE public.agent_jobs SET removed_at = NULL WHERE id = $1`, [first])).rejects.toThrow(/agent_jobs: limit of 5 live jobs per agent/)
  })

  it('a job stays with its agent', async () => {
    const id = await jobId()
    await expect(db.query(`UPDATE public.agent_jobs SET agent_id = $1 WHERE id = $2`, [AGENT_2, id])).rejects.toThrow(/agent_jobs: the agent cannot change/)
  })

  it('an update stamps updated_at', async () => {
    const id = await jobId()
    await db.query(`UPDATE public.agent_jobs SET updated_at = '2020-01-01' WHERE id = $1`, [id])
    const { rows } = await db.query(`UPDATE public.agent_jobs SET enabled = false WHERE id = $1 RETURNING updated_at`, [id])
    expect(new Date(rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)
  })
})

describe('migration 889: agent_job_recipients', () => {
  it('a person is on a job\'s list once', async () => {
    const job = await jobId()
    await db.query(`INSERT INTO public.agent_job_recipients (job_id, profile_id, added_by) VALUES ($1,$2,$2)`, [job, PERSON])
    await expect(db.query(`INSERT INTO public.agent_job_recipients (job_id, profile_id) VALUES ($1,$2)`, [job, PERSON])).rejects.toThrow(/agent_job_recipients_pkey/)
    await expect(db.query(`INSERT INTO public.agent_job_recipients (job_id, profile_id) VALUES ($1,$2)`, [job, PERSON_2])).resolves.toBeTruthy()
  })

  it('refuses a service-account profile, on insert and on update', async () => {
    const job = await jobId()
    await expect(db.query(`INSERT INTO public.agent_job_recipients (job_id, profile_id) VALUES ($1,$2)`, [job, AGENT_PROFILE])).rejects.toThrow(/agent_job_recipients: a service account cannot receive a brief/)
    await db.query(`INSERT INTO public.agent_job_recipients (job_id, profile_id) VALUES ($1,$2)`, [job, PERSON])
    await expect(db.query(`UPDATE public.agent_job_recipients SET profile_id = $1 WHERE job_id = $2`, [AGENT_PROFILE, job])).rejects.toThrow(/a service account cannot receive a brief/)
  })
})

describe('migration 889: agent_runs and agent_tool_calls', () => {
  it('defaults: first attempt, nothing spent, started now', async () => {
    const { rows } = await addRun(await jobId())
    expect(rows[0]).toMatchObject({
      attempts: 1, input_tokens: 0, output_tokens: 0, result: null, brief_status: null, emailed_count: null, skipped_recipients: null,
      failed_recipients: null, finished_at: null,
    })
    expect(Number(rows[0].cost_cents)).toBe(0)
    expect(rows[0].started_at).toBeTruthy()
  })

  it('one scheduled run per job and day: the second claim is refused', async () => {
    const job = await jobId()
    await addRun(job)
    await expect(addRun(job)).rejects.toThrow(/agent_runs_schedule_claim/)
    await expect(addRun(job, { date: '2026-12-02' })).resolves.toBeTruthy()
  })

  it('manual runs are not claims: any number a day, beside the scheduled one', async () => {
    const job = await jobId()
    await addRun(job)
    await expect(addRun(job, { trigger: 'manual' })).resolves.toBeTruthy()
    await expect(addRun(job, { trigger: 'manual' })).resolves.toBeTruthy()
  })

  it.each(['cron', 'retry', ''])('refuses the trigger %s', async (trigger) => {
    await expect(addRun(await jobId(), { trigger })).rejects.toThrow(/agent_runs_trigger_check/)
  })

  it.each(['done', 'skipped', ''])('refuses the status %s', async (status) => {
    await expect(addRun(await jobId(), { status })).rejects.toThrow(/agent_runs_status_check/)
  })

  it.each(['running', 'ok', 'plain', 'failed', 'missed', 'skipped_cap', 'skipped_off'])('accepts the status %s', async (status) => {
    await expect(addRun(await jobId(), { status })).resolves.toBeTruthy()
  })

  it.each(['ok', 'plain', 'skipped_cap'])('accepts the brief status %s', async (briefStatus) => {
    const run = (await addRun(await jobId())).rows[0].id
    await expect(db.query(`UPDATE public.agent_runs SET brief_status = $1, failed_recipients = 2 WHERE id = $2`, [briefStatus, run])).resolves.toBeTruthy()
  })

  it.each(['failed', 'running', 'missed', 'skipped_off', ''])('refuses the brief status %s', async (briefStatus) => {
    const run = (await addRun(await jobId())).rows[0].id
    await expect(db.query(`UPDATE public.agent_runs SET brief_status = $1 WHERE id = $2`, [briefStatus, run])).rejects.toThrow(/agent_runs_brief_status_check/)
  })

  it('deleting a run deletes its tool calls', async () => {
    const run = (await addRun(await jobId())).rows[0].id
    await db.query(`INSERT INTO public.agent_tool_calls (run_id, tool, ok, duration_ms) VALUES ($1, 'get_classes', true, 12), ($1, 'get_class_roster', false, 3)`, [run])
    await db.query(`DELETE FROM public.agent_runs WHERE id = $1`, [run])
    const left = await db.query(`SELECT count(*)::int AS n FROM public.agent_tool_calls`)
    expect(left.rows[0].n).toBe(0)
  })

  it('a tool call keeps no arguments and no results', async () => {
    const cols = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'agent_tool_calls' ORDER BY ordinal_position`)
    expect(cols.rows.map((r) => r.column_name)).toEqual(['id', 'run_id', 'tool', 'ok', 'error_code', 'duration_ms', 'created_at'])
  })

  it('has the indexes the runner, the Briefs page and the purge read by', async () => {
    const { rows } = await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('agent_runs', 'agent_tool_calls')`)
    expect(rows.map((r) => r.indexname)).toEqual(expect.arrayContaining([
      'agent_runs_schedule_claim', 'agent_runs_location_started_idx', 'agent_runs_agent_date_idx', 'agent_runs_started_idx', 'agent_tool_calls_run_idx',
    ]))
  })
})

describe('migration 889: closed and audited', () => {
  it.each(TABLES)('%s: row-level security on, no policy, no client privilege', async (table) => {
    const rls = await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid = 'public.${table}'::regclass`)
    expect(rls.rows[0].relrowsecurity).toBe(true)
    const pol = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = $1`, [table])
    expect(pol.rows[0].n).toBe(0)
    const priv = await db.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE table_name = $1 AND grantee IN ('anon','authenticated')`, [table])
    expect(priv.rows[0].n).toBe(0)
  })

  it.each(FUNCTIONS)('%s cannot be called by a client session', async (fn) => {
    const { rows } = await db.query(`SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS a, has_function_privilege('anon', $1, 'EXECUTE') AS b`, [fn])
    expect(rows[0]).toEqual({ a: false, b: false })
  })

  it('audits jobs and their recipient lists, and neither runs nor tool calls', async () => {
    const { rows } = await db.query(`SELECT tgrelid::regclass::text AS t FROM pg_trigger WHERE tgname = 'audit_mutation' ORDER BY 1`)
    expect(rows.map((r) => r.t)).toEqual(['agent_job_recipients', 'agent_jobs'])
  })
})
