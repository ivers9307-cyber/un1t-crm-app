// HIREFEE.2 — migration 900: host_hire_fees' foreign keys to its event and its
// host are ON DELETE RESTRICT (they were CASCADE), so no delete of a parent
// ever takes a fee row with it; the delete routes remove a row that records
// nothing (pending or skipped, never attempted, no PaymentIntent) themselves
// first. Trigger 896 still keeps every row that records money.
// Replays 893, 896, 899 and 900 on PGlite with stand-in parents (as the 893,
// 896 and 899 tests do). Fictional ids only: the repo is public.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const read = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const MIG_893 = read('893_host_hire_fees.sql')
const MIG_896 = read('896_host_hire_fees_keep_money_rows.sql')
const MIG_899 = read('899_host_hire_fees_refund_reason_and_host_grants.sql')
const MIG = read('900_host_hire_fees_restrict.sql')
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE TABLE public.locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE TABLE public.event_hosts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), updated_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.race_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE FUNCTION public.update_updated_at() RETURNS trigger AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$ LANGUAGE plpgsql;
`
const ORG = '00000000-0000-4000-8000-000000000001'
let db
let host
let ev

const newEvent = async () => (await db.query(`INSERT INTO public.race_events DEFAULT VALUES RETURNING id`)).rows[0].id
const insertFee = (eventId, status) => db.query(
  `INSERT INTO public.host_hire_fees (race_event_id, host_id, organization_id, amount_cents, status, charge_due_at)
   VALUES ($1, $2, $3, 5000, $4, now())`,
  [eventId, host, ORG, status],
)
const count = async (table) => (await db.query(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n
/** The SQLSTATE of a refused statement. */
const codeOf = async (p) => p.then(() => null, (e) => e.code)
/** confdeltype per referenced table: r = RESTRICT, c = CASCADE, n = SET NULL. */
const deleteActions = async () => {
  const { rows } = await db.query(`
    SELECT confrelid::regclass::text AS parent, confdeltype AS action, conname
      FROM pg_constraint
     WHERE conrelid = 'public.host_hire_fees'::regclass AND contype = 'f'
     ORDER BY 1`)
  return rows
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(MIG_893)
  await db.exec(MIG_896)
  await db.exec(MIG_899)
  await db.exec(MIG)
  host = (await db.query(`INSERT INTO public.event_hosts DEFAULT VALUES RETURNING id`)).rows[0].id
  ev = await newEvent()
})
afterEach(async () => { await db.close() })

describe('migration 900 — fee rows never go with their event or host', () => {
  it('the event and host keys are RESTRICT under their original names; the studio key stays SET NULL', async () => {
    expect(await deleteActions()).toEqual([
      { parent: 'event_hosts', action: 'r', conname: 'host_hire_fees_host_id_fkey' },
      { parent: 'locations', action: 'n', conname: 'host_hire_fees_venue_location_id_fkey' },
      { parent: 'race_events', action: 'r', conname: 'host_hire_fees_race_event_id_fkey' },
    ])
  })

  it.each(['pending', 'skipped'])('an event with a %s fee cannot be deleted until the row is removed', async (status) => {
    await insertFee(ev, status)
    expect(await codeOf(db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev]))).toBe('23503')
    expect(await count('race_events')).toBe(1)
    expect(await count('host_hire_fees')).toBe(1)
    await db.query(`DELETE FROM public.host_hire_fees WHERE race_event_id = $1 AND status IN ('pending', 'skipped')`, [ev])
    await db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev])
    expect(await count('race_events')).toBe(0)
  })

  it('a host with a pending fee cannot be deleted until the row is removed', async () => {
    await insertFee(ev, 'pending')
    expect(await codeOf(db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host]))).toBe('23503')
    expect(await count('event_hosts')).toBe(1)
    await db.query(`DELETE FROM public.host_hire_fees WHERE host_id = $1 AND status IN ('pending', 'skipped')`, [host])
    await db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host])
    expect(await count('event_hosts')).toBe(0)
  })

  it('a charged row still cannot be deleted (trigger 896), so its event and host stay', async () => {
    await insertFee(ev, 'charged')
    expect(await codeOf(db.query(`DELETE FROM public.host_hire_fees WHERE race_event_id = $1`, [ev]))).toBe('HF001')
    expect(await codeOf(db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev]))).toBe('23503')
    expect(await codeOf(db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host]))).toBe('23503')
    expect(await count('host_hire_fees')).toBe(1)
  })

  it('an event or host with no fee row deletes as before', async () => {
    await db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev])
    await db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host])
    expect(await count('race_events')).toBe(0)
    expect(await count('event_hosts')).toBe(0)
  })

  it('changes no client grant on host_hire_fees, event_hosts or race_events', async () => {
    const { rows } = await db.query(`
      SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND table_name IN ('host_hire_fees', 'event_hosts', 'race_events')
         AND grantee IN ('anon', 'authenticated')`)
    expect(rows).toEqual([])
  })

  it('re-applies cleanly, leaving one key per parent', async () => {
    await insertFee(ev, 'pending')
    await expect(db.exec(MIG)).resolves.toBeDefined()
    expect((await deleteActions()).map((r) => r.action)).toEqual(['r', 'n', 'r'])
    expect(await codeOf(db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev]))).toBe('23503')
  })
})
