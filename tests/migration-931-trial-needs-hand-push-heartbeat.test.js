// TRIALHAND.1 — behavioural test for migration 931 (the 806/836 pattern).
//
// Boots PGlite, runs the REAL mig 053 (cron_heartbeats + cron_health), adds mig
// 315's last_outcome column, runs 931, and proves:
//   * the row exists under the name the route stamps (read from the code);
//   * four missed ticks never page, six do (the parent's */2 tick);
//   * replay RE-ARMS (ON CONFLICT DO UPDATE) and keeps last_outcome;
//   * the self-check reads the POST-state and aborts the WHOLE file.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { STAMPED_HEARTBEATS } from '../src/lib/stamped-heartbeats.js'

const root = path.resolve(import.meta.dirname, '..')
const read = (name) => readFileSync(path.join(root, 'supabase/migrations', name), 'utf8')
const MIG_053 = read('053_cron_heartbeats.sql')
const MIG_931 = read('931_trial_needs_hand_push_heartbeat.sql')
const ROUTE = readFileSync(path.join(root, 'src/app/api/cron/process-trial-purchases/route.js'), 'utf8')
const NAME = 'trial-needs-hand-push'

let db
const runSql = (text) => db.exec(text)
const row = async () => (await db.query(
  `SELECT name, expected_interval_seconds, grace_seconds, notes, last_ok_at, last_outcome FROM public.cron_heartbeats WHERE name = $1`, [NAME],
)).rows[0]
const staleAfter = async (seconds) => {
  await db.query(`UPDATE public.cron_heartbeats SET last_ok_at = now() - ($2::int * interval '1 second') WHERE name = $1`, [NAME, seconds])
  return (await db.query(`SELECT is_stale FROM public.cron_health WHERE name = $1`, [NAME])).rows[0].is_stale
}

beforeEach(async () => {
  db = new PGlite()
  await runSql('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;')
  await runSql(MIG_053)
  await runSql('ALTER TABLE public.cron_heartbeats ADD COLUMN last_outcome JSONB;')
}, 60_000)

afterEach(async () => { await db?.close() })

describe('mig 931 seeds the "paid trial needs a person" push arm row', () => {
  it('under the name the route stamps, on the */2 cadence, born healthy', async () => {
    expect(ROUTE).toMatch(new RegExp(`NEEDS_HAND_HEARTBEAT = '${NAME}'`))
    expect(ROUTE).toMatch(/stampHeartbeat\(NEEDS_HAND_HEARTBEAT, /)
    expect(STAMPED_HEARTBEATS).toContain(NAME)
    await runSql(MIG_931)
    const r = await row()
    expect(r).toMatchObject({ expected_interval_seconds: 120, grace_seconds: 600 })
    expect(r.notes).toMatch(/process-trial-purchases/)
    expect(r.notes).toMatch(/sweepTrialNeedsHandPushes/)
    expect((await db.query(`SELECT is_stale FROM public.cron_health WHERE name = $1`, [NAME])).rows[0].is_stale).toBe(false)
  })

  it('is sized for the parent cron\'s schedule (a change to it re-sizes this row in the same PR)', () => {
    const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'))
    expect(vercel.crons.filter((c) => c.path === '/api/cron/process-trial-purchases').map((c) => c.schedule)).toEqual(['*/2 * * * *'])
  })

  it('says in its header that it is applied right AFTER the deploy', () => {
    expect(MIG_931).toMatch(/APPLY THIS MIGRATION RIGHT AFTER THE CODE DEPLOYS/)
  })

  it('four missed ticks never page; six do', async () => {
    await runSql(MIG_931)
    expect(await staleAfter(8 * 60)).toBe(false)
    expect(await staleAfter(11 * 60)).toBe(false)
    expect(await staleAfter(13 * 60)).toBe(true)
  })

  it('replay re-arms a stale row and keeps last_outcome', async () => {
    await runSql(MIG_931)
    const outcome = { checked: 1, sent: 1, quiet: 0, already: 0, failed: 0, undelivered: 0 }
    await db.query(`UPDATE public.cron_heartbeats SET last_outcome = $2::jsonb, grace_seconds = 60 WHERE name = $1`, [NAME, JSON.stringify(outcome)])
    expect(await staleAfter(60 * 60)).toBe(true)
    await runSql(MIG_931)
    const r = await row()
    expect(r).toMatchObject({ expected_interval_seconds: 120, grace_seconds: 600, last_outcome: outcome })
    expect(Date.now() - new Date(r.last_ok_at).getTime()).toBeLessThan(5_000)
    expect((await db.query(`SELECT count(*)::int AS n FROM public.cron_heartbeats WHERE name = $1`, [NAME])).rows[0].n).toBe(1)
  })

  it('a row that does not END UP on 120 + 600 aborts the WHOLE file', async () => {
    await runSql(`
      CREATE FUNCTION public.bend_grace() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.name = 'trial-needs-hand-push' THEN NEW.grace_seconds := 60; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER bend_grace BEFORE INSERT OR UPDATE ON public.cron_heartbeats
        FOR EACH ROW EXECUTE FUNCTION public.bend_grace();
    `)
    await expect(runSql(MIG_931)).rejects.toThrow(/mig 931: cron_heartbeats row trial-needs-hand-push .*120.*600/)
    expect(await row()).toBeUndefined()
  })

  it('touches no other heartbeat row', async () => {
    await db.query(`INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
                    VALUES ('process-trial-purchases', now() - interval '1 hour', 120, 240, 'parent')`)
    // Mig 053 seeds rows of its own: compare every other row, whatever is there.
    const others = async () => (await db.query(
      `SELECT name, last_ok_at, expected_interval_seconds, grace_seconds, notes FROM public.cron_heartbeats WHERE name <> $1 ORDER BY name`, [NAME])).rows
    const before = await others()
    expect(before.map((r) => r.name)).toContain('process-trial-purchases')
    await runSql(MIG_931)
    expect(await others()).toEqual(before)
    expect((await db.query(`SELECT count(*)::int AS n FROM public.cron_heartbeats`)).rows[0].n).toBe(before.length + 1)
  })
})
