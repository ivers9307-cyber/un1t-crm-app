// REFUNDCANCEL.1 (mig 888) — a refund carries the id of the request that asked
// for it, and the CLAIM itself (under the order lock) answers a repeat of that
// request, or of a refund a late path recorded, "already done". Nothing is
// checked before the claim and acted on after it. Real Postgres (PGlite).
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
const claim = async (amount, requestId = null, cancel = null) =>
  (await q('SELECT public.claim_order_refund($1, $2, $3, $4, $5, $6, $7, $8) AS r', [ORDER, amount, 'Asked', ACTOR, cancel, 'staff', null, requestId]))[0].r
const finish = async (id, status, late = false) =>
  (await q('SELECT public.finish_order_refund($1, $2, $3, $4, $5) AS r', [id, status, null, null, late]))[0].r
const rows = async () => q('SELECT id, status, amount_cents, client_request_id FROM public.order_refunds ORDER BY created_at')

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
  for (const f of ['853_order_refunds.sql', '885_refund_cancels_booking.sql', '887_refund_confirmed_late.sql', '888_refund_request_id.sql']) await pg.exec(mig(f))
}, 60_000)
afterAll(async () => { await pg?.close() })
beforeEach(async () => {
  await pg.exec('DELETE FROM public.order_refunds; DELETE FROM public.orders;')
  await q(`INSERT INTO public.orders (id, location_id, amount_cents, currency, status, payment_provider, refunded_amount_cents, metadata)
           VALUES ($1, $2, 10000, 'EUR', 'completed', 'stripe_connect', 0, '{}')`, [ORDER, LOC])
})

describe('migration 888', () => {
  it('leaves exactly one claim_order_refund, with eight arguments, for the service role only', async () => {
    expect(await q(`SELECT pronargs FROM pg_proc WHERE proname = 'claim_order_refund'`)).toEqual([{ pronargs: 8 }])
    const acl = await q(`SELECT has_function_privilege(r, p.oid, 'EXECUTE') AS ok, r
      FROM pg_proc p, unnest(ARRAY['anon','authenticated','service_role']) r WHERE p.proname = 'claim_order_refund' ORDER BY r`)
    expect(acl).toEqual([{ ok: false, r: 'anon' }, { ok: false, r: 'authenticated' }, { ok: true, r: 'service_role' }])
  })

  it('the older four- and seven-argument calls still claim, with no request id', async () => {
    const a = (await q('SELECT public.claim_order_refund($1, $2, $3, $4) AS r', [ORDER, 1000, 'Asked', ACTOR]))[0].r
    expect(a).toMatchObject({ ok: true, resumed: false, amount_cents: 1000 })
    await finish(a.refund_id, 'completed')
    const b = (await q('SELECT public.claim_order_refund($1, $2, $3, $4, $5, $6, $7) AS r', [ORDER, 1000, 'Asked', ACTOR, true, 'host', 'Run Club']))[0].r
    expect(b).toMatchObject({ ok: true, resumed: false, cancel_booking: true })
    expect((await rows()).map((r) => r.client_request_id)).toEqual([null, null])
  })

  it('saves the request id on a new claim', async () => {
    await claim(3000, 'request-0001')
    expect((await rows())[0].client_request_id).toBe('request-0001')
  })

  it('THE DOUBLE PAYMENT: the same request again, after it completed normally, claims nothing', async () => {
    const first = await claim(3000, 'request-0001', false)
    await finish(first.refund_id, 'completed')
    await q(`UPDATE public.order_refunds SET booking_outcome = 'kept'`)
    const again = await claim(3000, 'request-0001', false)
    expect(again).toMatchObject({ ok: true, already_confirmed: true, refund_id: first.refund_id, amount_cents: 3000, booking_outcome: 'kept' })
    expect(again.finished_at).toBeTruthy()
    expect(await rows()).toHaveLength(1)
  })

  it('the same request again while it is still open resumes it with the same key', async () => {
    const first = await claim(3000, 'request-0001')
    const again = await claim(3000, 'request-0001')
    expect(again).toMatchObject({ ok: true, resumed: true, refund_id: first.refund_id, idempotency_key: first.idempotency_key })
    expect(again.already_confirmed).toBeUndefined()
  })

  it('a different request for the same amount, after a normal completion, is a new refund', async () => {
    const first = await claim(3000, 'request-0001')
    await finish(first.refund_id, 'completed')
    const second = await claim(3000, 'request-0002')
    expect(second).toMatchObject({ ok: true, resumed: false, amount_cents: 3000 })
    expect(second.refund_id).not.toBe(first.refund_id)
  })

  it('the same request id with a different amount is a different refund, not a repeat', async () => {
    const first = await claim(3000, 'request-0001')
    await finish(first.refund_id, 'completed')
    expect(await claim(2000, 'request-0001')).toMatchObject({ ok: true, resumed: false, amount_cents: 2000 })
  })

  it('a refund a late path recorded answers "already done" for the same amount, whatever the request id, under the lock', async () => {
    const first = await claim(3000, 'request-0001')
    await finish(first.refund_id, 'unknown')
    await finish(first.refund_id, 'completed', true)
    for (const requestId of ['request-0009', null]) {
      expect(await claim(3000, requestId)).toMatchObject({ ok: true, already_confirmed: true, refund_id: first.refund_id, amount_cents: 3000 })
    }
    expect(await rows()).toHaveLength(1)
    // a different amount is a different refund
    expect(await claim(2000, 'request-0009')).toMatchObject({ ok: true, resumed: false })
  })

  it('a late-recorded refund older than 24 hours no longer answers for a new request', async () => {
    const first = await claim(3000, 'request-0001')
    await finish(first.refund_id, 'completed', true)
    await q(`UPDATE public.order_refunds SET finished_at = now() - interval '25 hours'`)
    expect(await claim(3000, 'request-0002')).toMatchObject({ ok: true, resumed: false })
  })

  it('a request whose attempt FAILED can be tried again', async () => {
    const first = await claim(3000, 'request-0001')
    await finish(first.refund_id, 'failed')
    const again = await claim(3000, 'request-0001')
    expect(again).toMatchObject({ ok: true, resumed: false })
    expect(again.refund_id).not.toBe(first.refund_id)
  })

  it('an open refund of another amount still blocks, as before', async () => {
    await claim(3000, 'request-0001')
    expect(await claim(2000, 'request-0002')).toMatchObject({ ok: false, code: 'refund_in_progress', amount_cents: 3000 })
  })
})
