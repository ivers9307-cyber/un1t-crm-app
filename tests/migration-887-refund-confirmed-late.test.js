// REFUNDCANCEL.1 (mig 887) — a refund recorded by a LATE path (the Stripe
// webhook, the Revolut check) is marked so, in the same write that completes
// it. The refund core reads that mark to answer a retry "it already went
// through" instead of claiming a second refund. Real Postgres (PGlite).
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const mig = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const ORDER = '00000000-0000-4000-8000-000000000001'
const LOC = '00000000-0000-4000-8000-0000000000aa'
const ACTOR = '00000000-0000-4000-8000-0000000000bb'

let pg
const q = async (text, params) => (await pg.query(text, params)).rows
const claim = async (amount) => (await q('SELECT public.claim_order_refund($1, $2, $3, $4) AS r', [ORDER, amount, 'Asked', ACTOR]))[0].r
const row = async (id) => (await q('SELECT status, confirmed_late_at, provider_refund_id FROM public.order_refunds WHERE id = $1', [id]))[0]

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
  await pg.exec(mig('853_order_refunds.sql'))
  await pg.exec(mig('885_refund_cancels_booking.sql'))
  await pg.exec(mig('887_refund_confirmed_late.sql'))
}, 60_000)
afterAll(async () => { await pg?.close() })
beforeEach(async () => {
  await pg.exec('DELETE FROM public.order_refunds; DELETE FROM public.orders;')
  await q(`INSERT INTO public.orders (id, location_id, amount_cents, currency, status, payment_provider, refunded_amount_cents, metadata)
           VALUES ($1, $2, 4000, 'EUR', 'completed', 'stripe_connect', 0, '{}')`, [ORDER, LOC])
})

describe('migration 887', () => {
  it('leaves exactly one finish_order_refund, with five arguments, for the service role only', async () => {
    expect(await q(`SELECT pronargs FROM pg_proc WHERE proname = 'finish_order_refund'`)).toEqual([{ pronargs: 5 }])
    const acl = await q(`SELECT has_function_privilege(r, p.oid, 'EXECUTE') AS ok, r
      FROM pg_proc p, unnest(ARRAY['anon','authenticated','service_role']) r WHERE p.proname = 'finish_order_refund' ORDER BY r`)
    expect(acl).toEqual([{ ok: false, r: 'anon' }, { ok: false, r: 'authenticated' }, { ok: true, r: 'service_role' }])
  })

  it('the old four-argument call still completes a refund and leaves it unmarked', async () => {
    const c = await claim(1000)
    const r = (await q('SELECT public.finish_order_refund($1, $2, $3, $4) AS r', [c.refund_id, 'completed', 're_1', null]))[0].r
    expect(r).toMatchObject({ ok: true, refunded_total_cents: 1000, is_full: false })
    expect(await row(c.refund_id)).toMatchObject({ status: 'completed', confirmed_late_at: null, provider_refund_id: 're_1' })
  })

  it('a late path marks the row in the same write, whether or not it knows the provider id', async () => {
    const c = await claim(1000)
    await q('SELECT public.finish_order_refund($1, $2, $3, $4, $5) AS r', [c.refund_id, 'completed', 're_9', null, true])
    const saved = await row(c.refund_id)
    expect(saved.status).toBe('completed')
    expect(saved.confirmed_late_at).not.toBeNull()
    expect(saved.provider_refund_id).toBe('re_9')
  })

  it('only a completed refund is ever marked', async () => {
    const c = await claim(1000)
    await q('SELECT public.finish_order_refund($1, $2, $3, $4, $5) AS r', [c.refund_id, 'unknown', null, 'no answer', true])
    expect((await row(c.refund_id)).confirmed_late_at).toBeNull()
  })

  it('a completed refund is never pushed back to held or failed by a later answer', async () => {
    const c = await claim(1000)
    await q('SELECT public.finish_order_refund($1, $2, $3, $4, $5) AS r', [c.refund_id, 'completed', null, null, true])
    for (const status of ['unknown', 'failed']) {
      const r = (await q('SELECT public.finish_order_refund($1, $2, $3, $4) AS r', [c.refund_id, status, null, 'timed out']))[0].r
      expect(r).toMatchObject({ ok: true, refunded_total_cents: 1000 })
      expect((await row(c.refund_id)).status).toBe('completed')
    }
    expect((await q('SELECT refunded_amount_cents FROM public.orders'))[0].refunded_amount_cents).toBe(1000)
  })

  it('the route finishing after a late path clears the mark (its caller has now been told) and adds its provider id', async () => {
    const c = await claim(1000)
    await q('SELECT public.finish_order_refund($1, $2, $3, $4, $5) AS r', [c.refund_id, 'completed', null, null, true])
    await q('SELECT public.finish_order_refund($1, $2, $3, $4) AS r', [c.refund_id, 'completed', 're_route', null])
    const saved = await row(c.refund_id)
    expect(saved.provider_refund_id).toBe('re_route')
    expect(saved.confirmed_late_at).toBeNull()
  })
})
