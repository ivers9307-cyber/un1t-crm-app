// ONBOARD.8 — migration 941 against the REAL files.
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const mig = (f) => readFileSync(path.resolve(import.meta.dirname, `../supabase/migrations/${f}.sql`), 'utf8')

it('is re-runnable, and everybody already on the list stays a new person', async () => {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE SCHEMA private;
    CREATE TABLE public.locations (id uuid PRIMARY KEY); CREATE TABLE public.profiles (id uuid PRIMARY KEY, deleted_at timestamptz);
    INSERT INTO public.profiles (id) VALUES ('10000000-0000-0000-0000-000000000001');`)
  await db.exec(mig('937_staff_setups'))
  await db.exec("INSERT INTO staff_setups (profile_id) VALUES ('10000000-0000-0000-0000-000000000001')")
  await db.exec(mig('941_staff_setups_here_before')); await db.exec(mig('941_staff_setups_here_before'))
  expect((await db.query('SELECT here_before, paper_contract_org_ids FROM staff_setups')).rows).toEqual([{ here_before: false, paper_contract_org_ids: [] }])
  expect((await db.query("SELECT has_table_privilege('authenticated', 'staff_setups', 'SELECT') a")).rows[0].a).toBe(false)
  await db.close()
})
