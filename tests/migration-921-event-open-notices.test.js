// OPENSOON.1 — mig 921: event_open_notices (one row per event + email, the
// status vocabulary, closed to every client session) and its self-check. Run
// against PGlite with the minimal tables it touches. Fictional values only.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/921_event_open_notices.sql'), 'utf8')
const L1 = 'a0000000-0000-4000-8000-0000000000a1'
const E1 = 'e0000000-0000-4000-8000-0000000000e1'

async function fresh() {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE TABLE public.locations (id uuid PRIMARY KEY);
    CREATE TABLE public.race_events (id uuid PRIMARY KEY, name text);
    CREATE FUNCTION public.update_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
    INSERT INTO public.locations VALUES ('${L1}');
    INSERT INTO public.race_events VALUES ('${E1}', 'Fictional Workshop');`)
  await db.exec(MIG)
  return db
}
const ask = (db, email) => db.query('INSERT INTO public.event_open_notices (race_event_id, location_id, email) VALUES ($1, $2, $3)', [E1, L1, email])

// PGlite boots per test; a cold boot on a loaded runner can pass 5 s.
describe('migration 921 (OPENSOON.1)', { timeout: 30_000 }, () => {
  it('a new row is waiting, never tried, and holds no name', async () => {
    const db = await fresh()
    await ask(db, 'ann@example.test')
    const { rows } = await db.query('SELECT status, attempts, claimed_at, notified_at FROM public.event_open_notices')
    expect(rows).toEqual([{ status: 'waiting', attempts: 0, claimed_at: null, notified_at: null }])
    const cols = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'event_open_notices'`)
    expect(cols.rows.map((r) => r.column_name)).not.toContain('name')
  })

  it('one row per event and address', async () => {
    const db = await fresh()
    await ask(db, 'ann@example.test')
    await expect(ask(db, 'ann@example.test')).rejects.toThrow(/unique|duplicate/i)
  })

  it('takes only its own statuses', async () => {
    const db = await fresh()
    await ask(db, 'ann@example.test')
    for (const s of ['sending', 'sent', 'skipped', 'expired', 'waiting']) {
      await db.query('UPDATE public.event_open_notices SET status = $1', [s])
    }
    await expect(db.query(`UPDATE public.event_open_notices SET status = 'offered'`)).rejects.toThrow(/check/i)
    // No terminal failure: a failed send goes back to waiting.
    await expect(db.query(`UPDATE public.event_open_notices SET status = 'failed'`)).rejects.toThrow(/check/i)
  })

  it('the claim is a compare-and-set: the second of two claims gets no row', async () => {
    const db = await fresh()
    await ask(db, 'ann@example.test')
    const claim = () => db.query(`UPDATE public.event_open_notices SET status = 'sending', claimed_at = now() WHERE status = 'waiting' RETURNING id`)
    expect((await claim()).rows).toHaveLength(1)
    expect((await claim()).rows).toHaveLength(0)
  })

  it('is closed to every client session (RLS on, nothing granted)', async () => {
    const db = await fresh()
    const { rows } = await db.query(`
      SELECT grantee FROM information_schema.table_privileges
      WHERE table_name = 'event_open_notices' AND grantee IN ('anon', 'authenticated')`)
    expect(rows).toEqual([])
    const rls = await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'event_open_notices'`)
    expect(rls.rows[0].relrowsecurity).toBe(true)
  })

  it('goes with its event, and can be applied twice', async () => {
    const db = await fresh()
    await ask(db, 'ann@example.test')
    await db.exec(MIG)
    expect((await db.query('SELECT count(*)::int AS n FROM public.event_open_notices')).rows[0].n).toBe(1)
    await db.query('DELETE FROM public.race_events')
    expect((await db.query('SELECT count(*)::int AS n FROM public.event_open_notices')).rows[0].n).toBe(0)
  })
})
