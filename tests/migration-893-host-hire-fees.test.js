// HIREFEE.1 — migration 893: the venue hire fee columns, the host_hire_fees
// table, replayed on PGlite with stand-in parents.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/893_host_hire_fees.sql'), 'utf8')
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

async function insertFee(eventId, status = 'pending') {
  return db.query(
    `INSERT INTO public.host_hire_fees (race_event_id, host_id, organization_id, amount_cents, status, charge_due_at)
     VALUES ($1, $2, $3, 5000, $4, now())`,
    [eventId, host, ORG, status],
  )
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(MIG)
  host = (await db.query(`INSERT INTO public.event_hosts DEFAULT VALUES RETURNING id`)).rows[0].id
  ev = (await db.query(`INSERT INTO public.race_events DEFAULT VALUES RETURNING id`)).rows[0].id
})

describe('migration 893 — host hire fees', () => {
  it('creates the table and accepts a row; the status check refuses an unknown value', async () => {
    await expect(insertFee(ev)).resolves.toBeDefined()
    const ev2 = (await db.query(`INSERT INTO public.race_events DEFAULT VALUES RETURNING id`)).rows[0].id
    await expect(insertFee(ev2, 'bogus')).rejects.toThrow(/host_hire_fees_status_check/)
  })

  it('holds one fee per event', async () => {
    await insertFee(ev)
    await expect(insertFee(ev)).rejects.toThrow(/duplicate key|unique/i)
  })

  it('defaults the row and refuses a bad paid_via', async () => {
    await insertFee(ev)
    const { rows: [r] } = await db.query(`SELECT currency, attempts, refunded_amount_cents, status FROM public.host_hire_fees`)
    expect(r).toMatchObject({ currency: 'EUR', attempts: 0, refunded_amount_cents: 0, status: 'pending' })
    await expect(db.query(`UPDATE public.host_hire_fees SET paid_via = 'cash'`)).rejects.toThrow(/paid_via_check/)
    await expect(db.query(`UPDATE public.host_hire_fees SET paid_via = 'host_paid'`)).resolves.toBeDefined()
  })

  it('stamps updated_at on update', async () => {
    await insertFee(ev)
    await db.query(`UPDATE public.host_hire_fees SET updated_at = '2020-01-01'`)
    await db.query(`UPDATE public.host_hire_fees SET attempts = 1`)
    const { rows: [r] } = await db.query(`SELECT updated_at > '2025-01-01' AS fresh FROM public.host_hire_fees`)
    expect(r.fresh).toBe(true)
  })

  it('event_hosts.venue_hire_fee_cents defaults to 0 and refuses a negative or oversized fee', async () => {
    const { rows: [r] } = await db.query(`SELECT venue_hire_fee_cents FROM public.event_hosts WHERE id = $1`, [host])
    expect(r.venue_hire_fee_cents).toBe(0)
    await expect(db.query(`UPDATE public.event_hosts SET venue_hire_fee_cents = -1`)).rejects.toThrow(/venue_hire_fee_cents_check/)
    await expect(db.query(`UPDATE public.event_hosts SET venue_hire_fee_cents = 1000001`)).rejects.toThrow(/venue_hire_fee_cents_check/)
    await expect(db.query(`UPDATE public.event_hosts SET venue_hire_fee_cents = 1000000`)).resolves.toBeDefined()
  })

  it('race_events.venue_hire_fee_cents accepts null and 0 and refuses -1', async () => {
    const { rows: [r] } = await db.query(`SELECT venue_hire_fee_cents FROM public.race_events WHERE id = $1`, [ev])
    expect(r.venue_hire_fee_cents).toBeNull()
    await expect(db.query(`UPDATE public.race_events SET venue_hire_fee_cents = 0`)).resolves.toBeDefined()
    await expect(db.query(`UPDATE public.race_events SET venue_hire_fee_cents = -1`)).rejects.toThrow(/venue_hire_fee_cents_check/)
  })

  it('removing the event removes its fee; the host card columns exist', async () => {
    await insertFee(ev)
    await db.query(`DELETE FROM public.race_events WHERE id = $1`, [ev])
    expect((await db.query(`SELECT count(*)::int AS n FROM public.host_hire_fees`)).rows[0].n).toBe(0)
    await expect(db.query(`SELECT stripe_customer_id, hire_payment_method_id, hire_card_brand, hire_card_last4, hire_card_exp_month, hire_card_exp_year, hire_consent_at, hire_consent_version, hire_consent_by FROM public.event_hosts`)).resolves.toBeDefined()
  })

  it('re-applies cleanly', async () => {
    await insertFee(ev)
    await expect(db.exec(MIG)).resolves.not.toThrow()
    expect((await db.query(`SELECT count(*)::int AS n FROM public.host_hire_fees`)).rows[0].n).toBe(1)
  })
})
