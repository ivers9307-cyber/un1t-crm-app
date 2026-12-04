// HIREFEE.1 — migration 896: a venue hire fee row that records money is never
// deleted, directly or through the cascade from its event or host. Replays
// 893 then 896 on PGlite with stand-in parents (as migration-893's test).
// Fictional ids only: the repo is public.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const read = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const MIG_893 = read('893_host_hire_fees.sql')
const MIG = read('896_host_hire_fees_keep_money_rows.sql')
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE TABLE public.locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE TABLE public.event_hosts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), updated_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE public.race_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
  CREATE FUNCTION public.update_updated_at() RETURNS trigger AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$ LANGUAGE plpgsql;
`
const ORG = '00000000-0000-4000-8000-000000000001'
const FN = 'private.host_hire_fees_keep_money_rows()'
const MONEY = ['charging', 'retry_scheduled', 'outstanding', 'charged', 'waived', 'refunded']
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

beforeEach(async () => {
  db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(MIG_893)
  await db.exec(MIG)
  host = (await db.query(`INSERT INTO public.event_hosts DEFAULT VALUES RETURNING id`)).rows[0].id
  ev = await newEvent()
})
afterEach(async () => { await db.close() })

describe('migration 896 — fee rows that record money are kept', () => {
  it('refuses deleting an event with a charged fee (HF001): the event and the fee both remain', async () => {
    await insertFee(ev, 'charged')
    expect(await codeOf(db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev]))).toBe('HF001')
    expect(await count('race_events')).toBe(1)
    expect(await count('host_hire_fees')).toBe(1)
  })

  it('refuses deleting a host with a fee on record: the host and the fee both remain', async () => {
    await insertFee(ev, 'outstanding')
    expect(await codeOf(db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host]))).toBe('HF001')
    expect(await count('event_hosts')).toBe(1)
    expect(await count('host_hire_fees')).toBe(1)
  })

  it.each(MONEY)('refuses a direct delete of a %s fee row', async (status) => {
    await insertFee(ev, status)
    expect(await codeOf(db.query(`DELETE FROM public.host_hire_fees`))).toBe('HF001')
    expect(await count('host_hire_fees')).toBe(1)
  })

  it.each(['pending', 'skipped'])('a %s fee row still goes with its event', async (status) => {
    await insertFee(ev, status)
    await db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev])
    expect(await count('race_events')).toBe(0)
    expect(await count('host_hire_fees')).toBe(0)
  })

  it('a pending fee row still goes with its host', async () => {
    await insertFee(ev, 'pending')
    await db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host])
    expect(await count('host_hire_fees')).toBe(0)
  })

  it('one money row refuses a host delete that would also take pending rows: nothing is removed', async () => {
    await insertFee(ev, 'pending')
    await insertFee(await newEvent(), 'charged')
    expect(await codeOf(db.query(`DELETE FROM public.event_hosts WHERE id = $1`, [host]))).toBe('HF001')
    expect(await count('host_hire_fees')).toBe(2)
  })

  it('the trigger function cannot be called by a client session, and runs with an empty search_path', async () => {
    const { rows } = await db.query(`SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS a, has_function_privilege('anon', $1, 'EXECUTE') AS b`, [FN])
    expect(rows[0]).toEqual({ a: false, b: false })
    const cfg = await db.query(`SELECT proconfig FROM pg_proc WHERE oid = $1::regprocedure`, [FN])
    expect(cfg.rows[0].proconfig).toContainEqual(expect.stringMatching(/^search_path=(""|)$/))
  })

  it('re-applies cleanly', async () => {
    await insertFee(ev, 'charged')
    await expect(db.exec(MIG)).resolves.not.toThrow()
    expect(await codeOf(db.query(`DELETE FROM public.host_hire_fees`))).toBe('HF001')
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'host_hire_fees_keep_money_rows'`)
    expect(rows[0].n).toBe(1)
  })
})
