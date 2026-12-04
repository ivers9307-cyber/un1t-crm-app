// HIREFEE.2 — migration 899: host_hire_fees.refund_reason, a nullable text
// column, and event_hosts closed to client sessions (REVOKE ALL from anon and
// authenticated). Replays 893, 896 and 899 on PGlite with stand-in parents
// (as the 893 and 896 tests do), after seeding the Supabase default table
// grant on event_hosts. Fictional ids only: the repo is public.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const read = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const MIG_893 = read('893_host_hire_fees.sql')
const MIG_896 = read('896_host_hire_fees_keep_money_rows.sql')
const MIG = read('899_host_hire_fees_refund_reason_and_host_grants.sql')
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE TABLE public.locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE TABLE public.event_hosts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), updated_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.race_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE FUNCTION public.update_updated_at() RETURNS trigger AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$ LANGUAGE plpgsql;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_hosts TO authenticated;
`
const ORG = '00000000-0000-4000-8000-000000000001'
let db
let hostGrantsBefore

const clientGrants = async (table) => (await db.query(
  `SELECT grantee, privilege_type FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = $1 AND grantee IN ('anon', 'authenticated')
    ORDER BY grantee, privilege_type`,
  [table],
)).rows

beforeEach(async () => {
  db = new PGlite()
  await db.exec(SCHEMA)
  hostGrantsBefore = await clientGrants('event_hosts')
  await db.exec(MIG_893)
  await db.exec(MIG_896)
  await db.exec(MIG)
})
afterEach(async () => { await db.close() })

describe('migration 899 — refund_reason on host_hire_fees', () => {
  it('adds a nullable text column with no default', async () => {
    const { rows } = await db.query(
      `SELECT data_type, is_nullable, column_default FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'host_hire_fees' AND column_name = 'refund_reason'`,
    )
    expect(rows).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }])
  })

  it('an existing row reads null and the column takes text', async () => {
    const host = (await db.query(`INSERT INTO public.event_hosts DEFAULT VALUES RETURNING id`)).rows[0].id
    const ev = (await db.query(`INSERT INTO public.race_events DEFAULT VALUES RETURNING id`)).rows[0].id
    const { rows: [fee] } = await db.query(
      `INSERT INTO public.host_hire_fees (race_event_id, host_id, organization_id, amount_cents, status, charge_due_at)
       VALUES ($1, $2, $3, 5000, 'charged', now()) RETURNING id, refund_reason`,
      [ev, host, ORG],
    )
    expect(fee.refund_reason).toBeNull()
    await db.query(`UPDATE public.host_hire_fees SET refund_reason = 'Event moved' WHERE id = $1`, [fee.id])
    expect((await db.query(`SELECT refund_reason FROM public.host_hire_fees`)).rows[0].refund_reason).toBe('Event moved')
  })

  it('is safe to run twice', async () => {
    await expect(db.exec(MIG)).resolves.toBeDefined()
  })

  it('revokes the default table grant on event_hosts from client sessions', async () => {
    expect(hostGrantsBefore).toEqual([
      { grantee: 'authenticated', privilege_type: 'DELETE' },
      { grantee: 'authenticated', privilege_type: 'INSERT' },
      { grantee: 'authenticated', privilege_type: 'SELECT' },
      { grantee: 'authenticated', privilege_type: 'UPDATE' },
    ])
    expect(await clientGrants('event_hosts')).toEqual([])
    const { rows } = await db.query(
      `SELECT grantee FROM information_schema.column_privileges
        WHERE table_schema = 'public' AND table_name = 'event_hosts' AND grantee IN ('anon', 'authenticated')`,
    )
    expect(rows).toEqual([])
  })

  it('a client session can no longer read event_hosts', async () => {
    await db.query(`INSERT INTO public.event_hosts DEFAULT VALUES`)
    await db.exec(`SET ROLE authenticated`)
    await expect(db.query(`SELECT 1 FROM public.event_hosts`)).rejects.toMatchObject({ code: '42501' })
    await db.exec(`RESET ROLE`)
  })

  it('grants nothing to a client session', async () => {
    const { rows } = await db.query(
      `SELECT grantee, privilege_type FROM information_schema.column_privileges
        WHERE table_name = 'host_hire_fees' AND column_name = 'refund_reason' AND grantee IN ('anon', 'authenticated')`,
    )
    expect(rows).toEqual([])
  })
})
