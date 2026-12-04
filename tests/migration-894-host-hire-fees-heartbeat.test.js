// HIREFEE.1 — migration 894 seeds the heartbeat row of the hourly
// host-hire-fees job (applied after the deploy, separate from 893), on PGlite.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/894_host_hire_fees_heartbeat.sql'), 'utf8')
const SCHEMA = `CREATE TABLE public.cron_heartbeats (name text PRIMARY KEY, last_ok_at timestamptz, expected_interval_seconds int NOT NULL, grace_seconds int NOT NULL, notes text, last_outcome jsonb);`
let db
beforeEach(async () => { db = new PGlite(); await db.exec(SCHEMA); await db.exec(MIG) })

describe('migration 894 — host-hire-fees heartbeat row', () => {
  it('seeds the row born healthy on an hourly clock', async () => {
    const { rows: [r] } = await db.query(`SELECT expected_interval_seconds, grace_seconds, last_ok_at IS NOT NULL AS healthy FROM public.cron_heartbeats WHERE name = 'host-hire-fees'`)
    expect(r).toMatchObject({ expected_interval_seconds: 3600, grace_seconds: 5400, healthy: true })
  })
  it('re-applies cleanly and re-arms last_ok_at', async () => {
    await db.query(`UPDATE public.cron_heartbeats SET last_ok_at = '2020-01-01' WHERE name = 'host-hire-fees'`)
    await expect(db.exec(MIG)).resolves.not.toThrow()
    const { rows: [r] } = await db.query(`SELECT last_ok_at > '2025-01-01' AS rearmed FROM public.cron_heartbeats WHERE name = 'host-hire-fees'`)
    expect(r.rearmed).toBe(true)
  })
})
