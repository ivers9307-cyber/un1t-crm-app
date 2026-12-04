// REFUNDCANCEL.1 (mig 885) — the cancel choice is saved with the refund when
// it is claimed, so every path that later records the refund (the route, the
// reconcile cron, the Stripe webhook) reads the same choice. Real Postgres (PGlite).
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const mig = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const SQL_853 = mig('853_order_refunds.sql')
const SQL_885 = mig('885_refund_cancels_booking.sql')
const ORDER = '00000000-0000-4000-8000-000000000001'
const LOC = '00000000-0000-4000-8000-0000000000aa'
const ACTOR = '00000000-0000-4000-8000-0000000000bb'

let pg
const q = async (text, params) => (await pg.query(text, params)).rows
const row = async () => (await q('SELECT cancel_booking, actor_type, actor_label, booking_outcome FROM public.order_refunds'))[0]

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.orders (
      id uuid PRIMARY KEY, location_id uuid, amount_cents integer, currency text, status text,
      payment_provider text, refunded_amount_cents integer, refunded_at timestamptz,
      metadata jsonb, updated_at timestamptz
    );
  `)
  await pg.exec(SQL_853)
  await pg.exec(SQL_885)
}, 60_000)
afterAll(async () => { await pg?.close() })
beforeEach(async () => {
  await pg.exec('DELETE FROM public.order_refunds; DELETE FROM public.orders;')
  await q(`INSERT INTO public.orders (id, location_id, amount_cents, currency, status, payment_provider, refunded_amount_cents, metadata)
           VALUES ($1, $2, 1000, 'EUR', 'completed', 'stripe_connect', 0, '{}')`, [ORDER, LOC])
})

describe('migration 885', () => {
  it('leaves exactly one claim_order_refund, with seven arguments', async () => {
    const fns = await q(`SELECT pronargs FROM pg_proc WHERE proname = 'claim_order_refund'`)
    expect(fns).toEqual([{ pronargs: 7 }])
  })

  it('the old four-argument call still works and saves no choice, as staff', async () => {
    const r = (await q('SELECT public.claim_order_refund($1, $2, $3, $4) AS r', [ORDER, 300, 'Asked', ACTOR]))[0].r
    expect(r).toMatchObject({ ok: true, resumed: false, amount_cents: 300, cancel_booking: null })
    expect(await row()).toMatchObject({ cancel_booking: null, actor_type: 'staff', actor_label: null, booking_outcome: null })
  })

  it('saves the choice and who refunded', async () => {
    const r = (await q('SELECT public.claim_order_refund($1, $2, $3, $4, $5, $6, $7) AS r', [ORDER, 300, 'Asked', ACTOR, true, 'host', 'Run Club']))[0].r
    expect(r).toMatchObject({ ok: true, cancel_booking: true })
    expect(await row()).toMatchObject({ cancel_booking: true, actor_type: 'host', actor_label: 'Run Club' })
  })

  it('a resumed refund answers its FIRST saved choice, not the new one', async () => {
    await q('SELECT public.claim_order_refund($1, $2, $3, $4, $5) AS r', [ORDER, 300, 'Asked', ACTOR, false])
    const again = (await q('SELECT public.claim_order_refund($1, $2, $3, $4, $5) AS r', [ORDER, 300, 'Asked', ACTOR, true]))[0].r
    expect(again).toMatchObject({ ok: true, resumed: true, cancel_booking: false })
    expect((await row()).cancel_booking).toBe(false)
  })

  it('refuses an unknown actor type and an unknown outcome', async () => {
    await expect(q('SELECT public.claim_order_refund($1, $2, $3, $4, $5, $6) AS r', [ORDER, 300, 'Asked', ACTOR, null, 'robot'])).rejects.toThrow()
    await q('SELECT public.claim_order_refund($1, $2, $3, $4) AS r', [ORDER, 300, 'Asked', ACTOR])
    await expect(pg.exec(`UPDATE public.order_refunds SET booking_outcome = 'maybe'`)).rejects.toThrow()
    await pg.exec(`UPDATE public.order_refunds SET booking_outcome = 'team_blocked'`)
  })

  it('only the service role may run the new function', async () => {
    const acl = await q(`SELECT has_function_privilege(r, p.oid, 'EXECUTE') AS ok, r
      FROM pg_proc p, unnest(ARRAY['anon','authenticated','service_role']) r WHERE p.proname = 'claim_order_refund' ORDER BY r`)
    expect(acl).toEqual([{ ok: false, r: 'anon' }, { ok: false, r: 'authenticated' }, { ok: true, r: 'service_role' }])
  })
})
