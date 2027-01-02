// HANDOVER.1 — mig 948 replayed on PGlite: the note's limits hold in the
// database, and the table is closed to every client role.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/948_shift_handovers.sql'), 'utf8')
const [STUDIO, COACH, NEXT] = [1, 11, 12].map((n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
let db
const add = (body) => db.query('INSERT INTO public.shift_handovers (location_id, author_id, body) VALUES ($1, $2, $3) RETURNING id', [STUDIO, COACH, body])

describe('migration 948', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      CREATE TABLE public.locations (id uuid PRIMARY KEY);
      CREATE TABLE public.profiles (id uuid PRIMARY KEY);
      INSERT INTO public.locations VALUES ('${STUDIO}');
      INSERT INTO public.profiles VALUES ('${COACH}'), ('${NEXT}');`)
    await db.exec(MIG)
  }, 60_000)

  it('runs twice without harm', async () => { await db.exec(MIG) })

  it('takes 500 characters and refuses more, or a blank note', async () => {
    await add('x'.repeat(500))
    for (const body of ['x'.repeat(501), '', ' \n\t']) await expect(add(body)).rejects.toMatchObject({ code: '23514' })
  })

  it('is closed to client roles and open to the server', async () => {
    const { rows } = await db.query(`SELECT r, has_table_privilege(r, 'public.shift_handovers', 'SELECT') AS ok
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r ORDER BY r`)
    expect(rows).toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }])
  })
})
