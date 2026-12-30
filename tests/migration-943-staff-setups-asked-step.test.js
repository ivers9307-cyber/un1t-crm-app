// ONEASK.1 — migration 943 against the REAL files.
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const mig = (f) => readFileSync(path.resolve(import.meta.dirname, `../supabase/migrations/${f}.sql`), 'utf8')
const P = '10000000-0000-0000-0000-000000000001'

it('is re-runnable, a new person has no asked step, and a current one always has a known one', async () => {
  const db = new PGlite()
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE SCHEMA private;
    CREATE TABLE public.locations (id uuid PRIMARY KEY); CREATE TABLE public.profiles (id uuid PRIMARY KEY, deleted_at timestamptz);
    INSERT INTO public.profiles (id) VALUES ('${P}');`)
  await db.exec(mig('937_staff_setups')); await db.exec(mig('941_staff_setups_here_before'))
  await db.exec(`INSERT INTO staff_setups (profile_id) VALUES ('${P}')`)
  await db.exec(mig('943_staff_setups_asked_step')); await db.exec(mig('943_staff_setups_asked_step'))
  expect((await db.query('SELECT asked_step, app_at FROM staff_setups')).rows).toEqual([{ asked_step: null, app_at: null }])
  const set = (sql) => db.query(`UPDATE staff_setups SET ${sql}`)
  await expect(set('here_before = true')).rejects.toThrow(/asked_step_check/)
  await expect(set("here_before = true, asked_step = 'contract'")).rejects.toThrow(/asked_step_check/)
  await expect(set("asked_step = 'photo'")).rejects.toThrow(/asked_step_check/)
  await set("here_before = true, asked_step = 'photo'")
  // The email's own upsert names neither column.
  await db.query(`INSERT INTO staff_setups (profile_id, welcome_status) VALUES ('${P}', 'sending') ON CONFLICT (profile_id) DO UPDATE SET welcome_status = EXCLUDED.welcome_status`)
  expect((await db.query('SELECT asked_step FROM staff_setups')).rows).toEqual([{ asked_step: 'photo' }])
  await db.close()
})
