// ONBOARD.3 — migration 937 against the REAL file.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/937_staff_setups.sql'), 'utf8')
const P = '10000000-0000-0000-0000-000000000001'
let db
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE SCHEMA private;
    CREATE TABLE public.locations (id uuid PRIMARY KEY); CREATE TABLE public.profiles (id uuid PRIMARY KEY, deleted_at timestamptz);
    INSERT INTO public.profiles (id) VALUES ('${P}');`)
  await db.exec(MIG); await db.exec(MIG) // re-runnable
})
afterAll(() => db.close())

it('holds one row a person, refuses an unknown status, and goes when they are permanently deleted', async () => {
  await db.query('INSERT INTO staff_setups (profile_id) VALUES ($1)', [P])
  await expect(db.query("UPDATE staff_setups SET welcome_status = 'opened'")).rejects.toThrow(/welcome_status_check/)
  await db.query('UPDATE profiles SET deleted_at = now() WHERE id = $1', [P])
  expect((await db.query('SELECT 1 FROM staff_setups')).rows).toHaveLength(0)
})
it('is closed to client sessions', async () => {
  const { rows } = await db.query("SELECT has_table_privilege('authenticated', 'staff_setups', 'SELECT') a, has_table_privilege('anon', 'staff_setups', 'SELECT') b")
  expect(rows[0]).toEqual({ a: false, b: false })
})
