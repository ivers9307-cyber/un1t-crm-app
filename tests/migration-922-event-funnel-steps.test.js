// EVENTFUNNEL.1 — mig 922: event_funnel_steps (one row per event, session and
// step; closed to every client session), event_page_views.click_ids, and the
// three data statements (one Instagram label; payment-provider views gone).
// Replayed on PGlite with the minimal tables it touches. Fictional values only.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { isPaymentProviderHost } from '@/lib/event-attribution'

const dir = path.resolve(import.meta.dirname, '../supabase/migrations')
const MIG_821 = readFileSync(path.join(dir, '821_event_page_views.sql'), 'utf8')
const MIG = readFileSync(path.join(dir, '922_event_funnel_steps.sql'), 'utf8')
const E1 = 'e0000000-0000-4000-8000-0000000000e1'

async function fresh(seed = '') {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE TABLE public.race_events (id uuid PRIMARY KEY, name text);
    CREATE TABLE public.race_registrations (id text PRIMARY KEY, race_event_id uuid REFERENCES public.race_events(id));
    INSERT INTO public.race_events VALUES ('${E1}', 'Fictional Workshop');`)
  await db.exec(MIG_821)
  if (seed) await db.exec(seed)
  await db.exec(MIG)
  return db
}
const step = (db, session, s) => db.query('INSERT INTO public.event_funnel_steps (race_event_id, session_id, step) VALUES ($1, $2, $3)', [E1, session, s])

// PGlite boots per test; a cold boot on a loaded runner can pass 5 s.
describe('migration 922 (EVENTFUNNEL.1)', { timeout: 30_000 }, () => {
  it('one row per event, session and step; only the two beaconed steps', async () => {
    const db = await fresh()
    await step(db, 's1', 'form_start')
    await step(db, 's1', 'checkout_opened')
    await step(db, 's2', 'form_start')
    await expect(step(db, 's1', 'form_start')).rejects.toMatchObject({ code: '23505' })
    await expect(step(db, 's1', 'paid')).rejects.toMatchObject({ code: '23514' })
    await expect(step(db, 's1', 'submitted')).rejects.toMatchObject({ code: '23514' })
    const { rows } = await db.query('SELECT count(*)::int AS n FROM public.event_funnel_steps')
    expect(rows[0].n).toBe(3)
  })
  it('the steps go with their event', async () => {
    const db = await fresh()
    await step(db, 's1', 'form_start')
    await db.query('DELETE FROM public.race_events WHERE id = $1', [E1])
    const { rows } = await db.query('SELECT count(*)::int AS n FROM public.event_funnel_steps')
    expect(rows[0].n).toBe(0)
  })
  it('is closed to every client role, with RLS on', async () => {
    const db = await fresh()
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM information_schema.table_privileges WHERE table_name = 'event_funnel_steps' AND grantee IN ('anon', 'authenticated')`)
    expect(rows[0].n).toBe(0)
    const { rows: [t] } = await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'event_funnel_steps'`)
    expect(t.relrowsecurity).toBe(true)
  })
  it('adds event_page_views.click_ids as nullable jsonb, with no client grant', async () => {
    const db = await fresh()
    const { rows: [c] } = await db.query(`SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'event_page_views' AND column_name = 'click_ids'`)
    expect(c).toEqual({ data_type: 'jsonb', is_nullable: 'YES' })
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM information_schema.column_privileges WHERE table_name = 'event_page_views' AND grantee IN ('anon', 'authenticated')`)
    expect(rows[0].n).toBe(0)
  })

  const SEED = `
    INSERT INTO public.event_page_views (race_event_id, session_id, source, referrer_host, day) VALUES
      ('${E1}', 'v1', 'ig', NULL, '2026-12-01'),
      ('${E1}', 'v1', 'ig', NULL, '2026-12-02'),
      ('${E1}', 'v2', 'instagram', 'l.instagram.com', '2026-12-01'),
      ('${E1}', 'v3', 'igloo', NULL, '2026-12-01'),
      ('${E1}', 'v4', 'direct', NULL, '2026-12-01'),
      ('${E1}', 'p1', 'merchant.revolut.com', 'merchant.revolut.com', '2026-12-01'),
      ('${E1}', 'p2', 'newsletter', 'checkout.stripe.com', '2026-12-01'),
      ('${E1}', 'p3', 'revolut.com', NULL, '2026-12-01'),
      ('${E1}', 'k1', 'notstripe.com', 'notstripe.com', '2026-12-01'),
      ('${E1}', 'k2', 'stripe.com.example.test', 'stripe.com.example.test', '2026-12-01');
    INSERT INTO public.race_registrations (id, race_event_id, attribution) VALUES
      ('r1', '${E1}', '{"source":"ig","utm_source":"ig","session_id":"v1"}'),
      ('r2', '${E1}', '{"source":"instagram","utm_source":"instagram"}'),
      ('r3', '${E1}', '{"source":"igloo"}'),
      ('r4', '${E1}', NULL);`

  it('DATA: "ig" becomes "instagram" on views and registrations, and nothing else is relabelled', async () => {
    const db = await fresh(SEED)
    const views = await db.query(`SELECT session_id, day::text AS day, source FROM public.event_page_views WHERE session_id LIKE 'v%' ORDER BY session_id, day`)
    expect(views.rows).toEqual([
      { session_id: 'v1', day: '2026-12-01', source: 'instagram' },
      { session_id: 'v1', day: '2026-12-02', source: 'instagram' },
      { session_id: 'v2', day: '2026-12-01', source: 'instagram' },
      { session_id: 'v3', day: '2026-12-01', source: 'igloo' },
      { session_id: 'v4', day: '2026-12-01', source: 'direct' },
    ])
    const regs = await db.query('SELECT id, attribution FROM public.race_registrations ORDER BY id')
    expect(regs.rows).toEqual([
      // Only `source` changes: what the link carried is kept.
      { id: 'r1', attribution: { source: 'instagram', utm_source: 'ig', session_id: 'v1' } },
      { id: 'r2', attribution: { source: 'instagram', utm_source: 'instagram' } },
      { id: 'r3', attribution: { source: 'igloo' } },
      { id: 'r4', attribution: null },
    ])
  })
  it('DATA: a view whose source or referrer is a payment provider is deleted; a look-alike host is kept', async () => {
    const db = await fresh(SEED)
    const { rows } = await db.query(`SELECT session_id FROM public.event_page_views WHERE session_id ~ '^[pk]' ORDER BY session_id`)
    expect(rows.map((r) => r.session_id)).toEqual(['k1', 'k2'])
    // The migration's pattern and the app's helper name the same hosts.
    for (const h of ['merchant.revolut.com', 'checkout.stripe.com', 'revolut.com', 'notstripe.com', 'stripe.com.example.test']) {
      const { rows: [m] } = await db.query(`SELECT $1 ~ '(^|\\.)(revolut|stripe)\\.com(:[0-9]+)?$' AS hit`, [h])
      expect(m.hit, h).toBe(isPaymentProviderHost(h))
    }
    expect(MIG).toContain(String.raw`'(^|\.)(revolut|stripe)\.com(:[0-9]+)?$'`)
  })
  it('re-applies cleanly and changes nothing the second time', async () => {
    const db = await fresh(SEED)
    const before = await db.query('SELECT count(*)::int AS n FROM public.event_page_views')
    await expect(db.exec(MIG)).resolves.not.toThrow()
    const after = await db.query('SELECT count(*)::int AS n FROM public.event_page_views')
    expect(after.rows[0].n).toBe(before.rows[0].n)
  })
})
