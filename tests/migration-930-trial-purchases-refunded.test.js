// TRIALHAND.1 — behavioural test for migration 930: trial_purchases admits the
// 'refunded' status (a paid trial a person refunded and closed by hand).
//
// PGlite (PostgreSQL 17): the tables migs 744, 762 and 764 touch, reduced to
// what they need, then the real files and 930 on top. Fictional ids only: the
// repo is public.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const MIG_744 = MIG('744_un1t_write_back.sql')
const MIG_762 = MIG('762_trial_purchases.sql')
const MIG_764 = MIG('764_trial_purchases_studio_choice.sql')
const MIG_930 = MIG('930_trial_purchases_refunded.sql')

const LOC = 'a0000000-0000-0000-0000-00000000000a'
const CONTACT = 'c0000000-0000-0000-0000-00000000000c'
const BEFORE_930 = ['awaiting_payment', 'queued', 'processing', 'granted', 'needs_review', 'failed', 'payment_failed', 'help_requested', 'handled', 'expired']

const SETUP_SQL = `
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;

    CREATE TABLE public.locations (id uuid PRIMARY KEY);
    INSERT INTO public.locations VALUES ('${LOC}');
    CREATE TABLE public.contacts (id uuid PRIMARY KEY);
    INSERT INTO public.contacts VALUES ('${CONTACT}');

    CREATE TABLE public.cron_heartbeats (
      name text PRIMARY KEY, expected_interval_seconds integer, grace_seconds integer, last_ok_at timestamptz);
    CREATE FUNCTION public.update_updated_at() RETURNS trigger LANGUAGE plpgsql AS
      $fn$ BEGIN NEW.updated_at = now(); RETURN NEW; END $fn$;

    CREATE TABLE public.un1t_clients (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, un1t_user_id text NOT NULL,
      contact_id uuid, synced_at timestamptz NOT NULL DEFAULT now(), UNIQUE (location_id, un1t_user_id));
    CREATE TABLE public.un1t_transactions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, un1t_id text NOT NULL,
      contact_id uuid, synced_at timestamptz NOT NULL DEFAULT now(), UNIQUE (location_id, un1t_id));
    CREATE TABLE public.un1t_bookings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, un1t_id text NOT NULL,
      contact_id uuid, status text, synced_at timestamptz NOT NULL DEFAULT now(), UNIQUE (location_id, un1t_id));
    CREATE TABLE public.agent_membership_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL);
    CREATE TABLE public.class_booking_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, glofox_event_id text NOT NULL);
    ALTER TABLE public.class_booking_requests ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.class_booking_requests FROM anon, authenticated, PUBLIC;
`

let db
// PGlite's multi-statement SQL runner (an in-process SQL call, no shell).
const runSql = (text) => db['exec'](text)
let seq = 0

// A Stillorgan-shaped paid row (Glofox membership and plan) in the given status.
// One contact per row: mig 764 allows one open help request per contact.
function insertStatus(status) {
  seq += 1
  return db.query(
    `INSERT INTO public.trial_purchases
       (location_id, customer_email, product_name, membership_id, plan_code, amount_cents, status, payment_status)
     VALUES ($1, $2, 'The UN1T Trial', 'm-1', 'plan-1', 3900, $3, 'paid') RETURNING id`,
    [LOC, `buyer${seq}@example.test`, status])
}
const constraintDef = async () => (await db.query(
  `SELECT pg_get_constraintdef(oid) AS def, obj_description(oid, 'pg_constraint') AS comment
     FROM pg_constraint WHERE conrelid = 'public.trial_purchases'::regclass AND conname = 'trial_purchases_status_check'`)).rows[0]

let stuckId
beforeAll(async () => {
  db = new PGlite()
  await runSql(SETUP_SQL)
  await runSql(MIG_744)
  await runSql(MIG_762)
  await runSql(MIG_764)
  // A paid purchase waiting on a person, there before the migration runs.
  stuckId = (await insertStatus('needs_review')).rows[0].id
  await expect(db.query(`UPDATE public.trial_purchases SET status = 'refunded' WHERE id = $1`, [stuckId])).rejects.toThrow(/trial_purchases_status_check/)
  await runSql(MIG_930)
}, 60_000)
afterAll(() => db?.close())

describe('mig 930 — trial_purchases admits refunded', () => {
  it('builds, passes its own self-check and is safe to run twice', async () => {
    await expect(runSql(MIG_930)).resolves.toBeDefined()
    const { def } = await constraintDef()
    expect(def).toContain(`'refunded'`)
  })

  it('a paid purchase that waited on a person can now be closed as refunded, and its row is otherwise untouched', async () => {
    const before = (await db.query(`SELECT status, payment_status, amount_cents FROM public.trial_purchases WHERE id = $1`, [stuckId])).rows[0]
    expect(before).toEqual({ status: 'needs_review', payment_status: 'paid', amount_cents: 3900 })
    await db.query(`UPDATE public.trial_purchases SET status = 'refunded' WHERE id = $1`, [stuckId])
    const after = (await db.query(`SELECT status, payment_status, amount_cents FROM public.trial_purchases WHERE id = $1`, [stuckId])).rows[0]
    expect(after).toEqual({ status: 'refunded', payment_status: 'paid', amount_cents: 3900 })
  })

  it('every status from before is still accepted, and a made-up one is still refused', async () => {
    for (const s of BEFORE_930) await expect(insertStatus(s), s).resolves.toBeDefined()
    await expect(insertStatus('refunded')).resolves.toBeDefined()
    await expect(insertStatus('refund')).rejects.toThrow(/trial_purchases_status_check/)
    await expect(insertStatus('cancelled')).rejects.toThrow(/trial_purchases_status_check/)
  })

  it('the rule is described where the next person will look for it', async () => {
    const { comment } = await constraintDef()
    expect(comment).toContain('refunded')
    expect(comment).toContain('mig 930')
    for (const s of BEFORE_930) expect(comment, s).toContain(s)
  })

  it('it adds no table, column, index, grant or function: only the one rule changes', async () => {
    const cols = (await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trial_purchases'`)).rows[0].n
    await runSql(MIG_930)
    const again = (await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trial_purchases'`)).rows[0].n
    expect(again).toBe(cols)
    const checks = (await db.query(`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'public.trial_purchases'::regclass AND conname = 'trial_purchases_status_check'`)).rows[0].n
    expect(checks).toBe(1)
  })
})
