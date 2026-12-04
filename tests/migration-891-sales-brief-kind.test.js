// MCPAGENT.3 — behavioural test for migration 891 (the sales_brief job kind).
// Boots PGlite with reduced tables and a stub of private.log_mutation,
// replays the real 889 and then the real 891.
// Fictional ids and values only: the repo is public.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'

const runSql = (db, text) => db['exec'](text)
const read = (name) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', name), 'utf8')
const MIG_889 = read('889_agent_jobs_and_runs.sql')
const MIG = read('891_agent_jobs_sales_brief_kind.sql')
// The statements, without the header and the comments.
const SQL = sqlCode(MIG)
// No string in this file holds a semicolon, so a plain split is each statement.
const STATEMENTS = SQL.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)

const ORG = '00000000-0000-4000-8000-0000000000a1'
const LOC = '00000000-0000-4000-8000-0000000000a2'
const AGENT_PROFILE = '00000000-0000-4000-8000-0000000000d1'
const AGENT = '00000000-0000-4000-8000-0000000000e1'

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
  INSERT INTO public.profiles (id, full_name, active, is_service_account) VALUES ('${AGENT_PROFILE}', 'Agent One', false, true);
  INSERT INTO public.studio_agents VALUES ('${AGENT}', '${AGENT_PROFILE}', '${ORG}', '${LOC}', 'Agent One');
`

const addJob = (db, kind) =>
  db.query(`INSERT INTO public.agent_jobs (agent_id, kind, local_time, days) VALUES ($1,$2,'07:00','{1,2,3,4,5}') RETURNING kind`, [AGENT, kind])

// Everything about agent_jobs a migration could change, as one comparable value.
const shape = async (db) => ({
  columns: (await db.query(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'agent\\_%' ORDER BY table_name, ordinal_position`)).rows,
  constraints: (await db.query(`SELECT conrelid::regclass::text AS t, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conname <> 'agent_jobs_kind_check' ORDER BY 1, 2`)).rows,
  indexes: (await db.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`)).rows,
  triggers: (await db.query(`SELECT tgrelid::regclass::text AS t, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`)).rows,
  functions: (await db.query(`SELECT p.oid::regprocedure::text AS f, p.prosrc FROM pg_proc p WHERE p.pronamespace = 'private'::regnamespace ORDER BY 1`)).rows,
  rls: (await db.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`)).rows,
  policies: (await db.query(`SELECT count(*)::int AS n FROM pg_policies`)).rows[0].n,
  grants: (await db.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee IN ('anon','authenticated')`)).rows[0].n,
})

describe('migration 891: the file', () => {
  it('is one transaction: a lock timeout, the drop, the add, and nothing else', () => {
    expect(STATEMENTS).toEqual([
      'BEGIN',
      `SET LOCAL lock_timeout = '5s'`,
      'ALTER TABLE public.agent_jobs DROP CONSTRAINT agent_jobs_kind_check',
      `ALTER TABLE public.agent_jobs ADD CONSTRAINT agent_jobs_kind_check CHECK (kind IN ('todays_classes', 'sales_brief'))`,
      'COMMIT',
    ])
  })

  it('writes no policy and no grant', () => {
    expect(SQL).not.toMatch(/CREATE\s+POLICY/i)
    expect(SQL).not.toMatch(/\b(GRANT|REVOKE)\b/i)
  })

  it('says it was not applied when written, and that it goes in before the deploy', () => {
    expect(MIG).toMatch(/NOT APPLIED when this file was written/)
    expect(MIG).toMatch(/BEFORE the code that depends on it deploys/)
    expect(MIG).toMatch(/Rollback:/)
  })
})

describe('migration 891: the kind list', () => {
  let db
  beforeEach(async () => {
    db = new PGlite()
    await runSql(db, SETUP)
    await runSql(db, MIG_889)
  })
  afterEach(async () => { await db.close() })

  it('before it, a sales_brief job is refused', async () => {
    await expect(addJob(db, 'sales_brief')).rejects.toThrow(/agent_jobs_kind_check/)
  })

  it('after it, a sales_brief job inserts and todays_classes still does', async () => {
    await runSql(db, MIG)
    await expect(addJob(db, 'sales_brief')).resolves.toMatchObject({ rows: [{ kind: 'sales_brief' }] })
    await expect(addJob(db, 'todays_classes')).resolves.toMatchObject({ rows: [{ kind: 'todays_classes' }] })
  })

  it.each(['morning_sales_brief', 'sales-brief', 'SALES_BRIEF', 'anything', ''])('after it, the unknown kind %s is still refused', async (kind) => {
    await runSql(db, MIG)
    await expect(addJob(db, kind)).rejects.toThrow(/agent_jobs_kind_check/)
  })

  it('the constraint is the two kinds, validated', async () => {
    await runSql(db, MIG)
    const { rows } = await db.query(`SELECT pg_get_constraintdef(oid) AS def, convalidated FROM pg_constraint WHERE conname = 'agent_jobs_kind_check'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].convalidated).toBe(true)
    expect([...rows[0].def.matchAll(/'([^']*)'/g)].map((m) => m[1])).toEqual(['todays_classes', 'sales_brief'])
  })

  it('keeps the jobs already there', async () => {
    await addJob(db, 'todays_classes')
    await runSql(db, MIG)
    const { rows } = await db.query(`SELECT kind FROM public.agent_jobs`)
    expect(rows).toEqual([{ kind: 'todays_classes' }])
  })

  it('applies twice without error', async () => {
    await runSql(db, MIG)
    await runSql(db, MIG)
    await expect(addJob(db, 'sales_brief')).resolves.toBeTruthy()
  })

  it('touches nothing else: columns, other constraints, indexes, triggers, functions, RLS and grants are as 889 left them', async () => {
    const before = await shape(db)
    await runSql(db, MIG)
    expect(await shape(db)).toEqual(before)
  })
})
