// PUSH-HISTORY.1 — behavioural test for migration 915.
//
// public.push_notification_log is the history of pushes a staff member was
// sent: written by sendPush on the service role, read only through
// GET /api/mobile/notifications, closed to every client session.
//
// Boots PGlite with the three API roles and Supabase's default privileges
// (ALL to anon/authenticated/service_role on every new public table, so the
// no-privilege test fails if the migration's REVOKE is deleted), a stub
// public.profiles, then runs the REAL migration and proves:
//   * the columns, their nullability and the `data` default;
//   * the profile foreign key (cascade) and that location_id has none;
//   * the two indexes; RLS on and no policy at all;
//   * anon/authenticated hold NO privilege; service_role writes, reads, deletes;
//   * one insert for several people is all-or-nothing;
//   * replay is a no-op; the file seeds no heartbeat and says when to apply it.
// Fictional ids only: the repo is public.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'

const MIG = readFileSync(
  path.resolve(import.meta.dirname, '../supabase/migrations/915_push_notification_log.sql'), 'utf8')

const P1 = '00000000-0000-4000-8000-0000000000a1'
const P2 = '00000000-0000-4000-8000-0000000000b2'
const NOBODY = '00000000-0000-4000-8000-0000000000ff'
const NO_SUCH_STUDIO = '0a000000-0000-4000-8000-0000000000ee'

let db
const T = 'public.push_notification_log'
const count = async () => Number((await db.query(`SELECT count(*)::int AS n FROM ${T}`)).rows[0].n)

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY);
    INSERT INTO public.profiles (id) VALUES ('${P1}'), ('${P2}');
  `)
  await db.exec(MIG)
})

afterEach(async () => { await db.close() })

describe('migration 915 — push_notification_log', () => {
  it('creates the table with its columns, nullability and the data default', async () => {
    const cols = (await db.query(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'push_notification_log' ORDER BY ordinal_position`)).rows
    expect(cols).toEqual([
      { column_name: 'id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'profile_id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'location_id', data_type: 'uuid', is_nullable: 'YES' },
      { column_name: 'category', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'title', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'body', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'data', data_type: 'jsonb', is_nullable: 'NO' },
      { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ])

    // The least a writer can give: who and a title. The rest has a default.
    await db.query(`INSERT INTO ${T} (profile_id, title) VALUES ($1, 'Roster published')`, [P1])
    const { rows } = await db.query(`SELECT id, location_id, category, body, data, created_at FROM ${T}`)
    expect(rows[0].id).toMatch(/^[0-9a-f-]{36}$/)
    expect(rows[0]).toMatchObject({ location_id: null, category: null, body: null, data: {} })
    expect(rows[0].created_at).toBeInstanceOf(Date)
  })

  it('a row needs a person and a title', async () => {
    await expect(db.query(`INSERT INTO ${T} (title) VALUES ('t')`)).rejects.toThrow(/profile_id/)
    await expect(db.query(`INSERT INTO ${T} (profile_id) VALUES ($1)`, [P1])).rejects.toThrow(/title/)
    expect(await count()).toBe(0)
  })

  it('profile_id is a foreign key to profiles that cascades; location_id is not a foreign key', async () => {
    const fks = (await db.query(
      `SELECT a.attname AS col, confrelid::regclass::text AS target, confdeltype AS on_delete
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.conrelid = '${T}'::regclass AND c.contype = 'f'`)).rows
    expect(fks).toEqual([{ col: 'profile_id', target: 'profiles', on_delete: 'c' }])

    // A studio id that names no studio cannot refuse the write.
    await db.query(`INSERT INTO ${T} (profile_id, location_id, title) VALUES ($1, $2, 't')`, [P1, NO_SUCH_STUDIO])
    expect(await count()).toBe(1)

    await db.query(`DELETE FROM public.profiles WHERE id = $1`, [P1])
    expect(await count()).toBe(0)
  })

  it('one insert for several people is all or nothing', async () => {
    await expect(db.query(
      `INSERT INTO ${T} (profile_id, title) VALUES ($1, 't'), ($2, 't'), ($3, 't')`, [P1, NOBODY, P2],
    )).rejects.toThrow(/foreign key/)
    expect(await count()).toBe(0)

    await db.query(`INSERT INTO ${T} (profile_id, title) VALUES ($1, 't'), ($2, 't')`, [P1, P2])
    expect(await count()).toBe(2)
    // One statement, one clock: both rows carry the same instant.
    const { rows } = await db.query(`SELECT count(DISTINCT created_at)::int AS n FROM ${T}`)
    expect(rows[0].n).toBe(1)
  })

  it('has the index its one read uses and the index the purge uses', async () => {
    const idx = (await db.query(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'push_notification_log' ORDER BY 1`)).rows
    expect(idx.map((i) => i.indexname)).toEqual([
      'push_notification_log_created_idx',
      'push_notification_log_pkey',
      'push_notification_log_profile_created_idx',
    ])
    expect(idx[0].indexdef).toMatch(/\(created_at\)/)
    expect(idx[2].indexdef).toMatch(/\(profile_id, created_at DESC\)/)
  })

  it('RLS is on with no policy at all: nothing for a client session to pass', async () => {
    const rls = (await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid = '${T}'::regclass`)).rows[0]
    expect(rls.relrowsecurity).toBe(true)
    const pol = (await db.query(
      `SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'push_notification_log'`)).rows
    expect(pol).toEqual([])
  })

  it('gives anon and authenticated no privilege at all; service_role can insert, read and delete', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
        const { rows } = await db.query(`SELECT has_table_privilege($1, '${T}', $2) AS ok`, [role, priv])
        expect({ role, priv, ok: rows[0].ok }).toEqual({ role, priv, ok: false })
      }
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM information_schema.column_privileges
         WHERE table_schema = 'public' AND table_name = 'push_notification_log' AND grantee = $1`, [role])
      expect(rows[0].n).toBe(0)
    }
    for (const priv of ['SELECT', 'INSERT', 'DELETE']) {
      const { rows } = await db.query(`SELECT has_table_privilege('service_role', '${T}', $1) AS ok`, [priv])
      expect(rows[0].ok).toBe(true)
    }
  })

  it('a signed-in session cannot read or write a row, its own included', async () => {
    await db.query(`INSERT INTO ${T} (profile_id, title) VALUES ($1, 'Time off approved')`, [P1])
    await db.exec(`SET ROLE authenticated`)
    try {
      await expect(db.query(`SELECT title FROM ${T}`)).rejects.toThrow(/permission denied/)
      await expect(db.query(`INSERT INTO ${T} (profile_id, title) VALUES ('${P1}', 'x')`)).rejects.toThrow(/permission denied/)
      await expect(db.query(`DELETE FROM ${T}`)).rejects.toThrow(/permission denied/)
    } finally {
      await db.exec(`RESET ROLE`)
    }
    expect(await count()).toBe(1)
  })

  it('applies a second time without error and without touching the rows', async () => {
    await db.query(`INSERT INTO ${T} (profile_id, title) VALUES ($1, 't')`, [P1])
    await expect(db.exec(MIG)).resolves.not.toThrow()
    expect(await count()).toBe(1)
    const { rows } = await db.query(`SELECT has_table_privilege('authenticated', '${T}', 'SELECT') AS ok`)
    expect(rows[0].ok).toBe(false)
  })

  it('states its client decision, grants nothing, writes no policy and seeds no heartbeat', () => {
    const sql = sqlCode(MIG)
    expect(sql).toMatch(/ALTER TABLE public\.push_notification_log ENABLE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/REVOKE ALL ON public\.push_notification_log FROM anon, authenticated/)
    expect(sql).not.toMatch(/\bGRANT\b/i)
    expect(sql).not.toMatch(/CREATE POLICY/i)
    expect(sql).not.toMatch(/cron_heartbeats/i)
  })

  it('says it was not applied when written, and that it goes on before the code', () => {
    expect(MIG).toMatch(/NOT APPLIED when this file was written/)
    expect(MIG).toMatch(/APPLY BEFORE the code deploys/)
  })
})
