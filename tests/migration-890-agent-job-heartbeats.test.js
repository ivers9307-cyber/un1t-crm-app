// MCPAGENT.2 — migration 890 seeds the heartbeat rows of the two agent-job
// crons (run-agent-jobs every 5 minutes, purge-agent-runs daily), replayed on
// PGlite. The migration is applied AFTER the code deploys, never before.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'
import vercel from '../vercel.json'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/890_agent_job_heartbeats.sql'), 'utf8')
const SCHEMA = `
  CREATE TABLE public.cron_heartbeats (
    name text PRIMARY KEY, last_ok_at timestamptz, expected_interval_seconds int NOT NULL, grace_seconds int NOT NULL, notes text, last_outcome jsonb
  );
`
let db
beforeEach(async () => { db = new PGlite(); await db.exec(SCHEMA); await db.exec(MIG) })

const row = async (name) => (await db.query(
  `SELECT name, expected_interval_seconds, grace_seconds, last_ok_at IS NOT NULL AS healthy, notes FROM public.cron_heartbeats WHERE name = $1`, [name],
)).rows[0]

describe('migration 890: agent job heartbeat rows', () => {
  it('seeds exactly the two rows', async () => {
    const { rows } = await db.query(`SELECT name FROM public.cron_heartbeats ORDER BY name`)
    expect(rows.map((r) => r.name)).toEqual(['purge-agent-runs', 'run-agent-jobs'])
  })

  it('run-agent-jobs is born healthy on a 5-minute clock, with a grace longer than one missed pass', async () => {
    const r = await row('run-agent-jobs')
    expect(r).toMatchObject({ expected_interval_seconds: 300, grace_seconds: 600, healthy: true })
    expect(r.grace_seconds).toBeGreaterThan(r.expected_interval_seconds)
    expect(r.notes).toMatch(/agent_runs/)
  })

  it('purge-agent-runs is born healthy on a daily clock with a 12h grace, and says what it keeps', async () => {
    const r = await row('purge-agent-runs')
    expect(r).toMatchObject({ expected_interval_seconds: 86400, grace_seconds: 43200, healthy: true })
    expect(r.notes).toMatch(/90 days/)
    expect(r.notes).toMatch(/started_at/)
  })

  it('the purge is scheduled daily at 04:45 UTC, the clock its row is sized for', () => {
    expect(vercel.crons.filter((c) => c.path === '/api/cron/purge-agent-runs').map((c) => c.schedule)).toEqual(['45 4 * * *'])
  })

  it('re-applies cleanly and re-arms both rows', async () => {
    await db.query(`UPDATE public.cron_heartbeats SET last_ok_at = '2020-01-01'`)
    await expect(db.exec(MIG)).resolves.not.toThrow()
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM public.cron_heartbeats WHERE last_ok_at > '2025-01-01'`)
    expect(rows[0].n).toBe(2)
  })

  it('is data only: no DDL, and it says to apply it after the deploy', () => {
    const sql = sqlCode(MIG)
    expect(sql).not.toMatch(/\b(CREATE|ALTER|DROP|GRANT|REVOKE)\b/i)
    expect(MIG).toMatch(/AFTER/)
    expect(MIG).toMatch(/NOT APPLIED/)
  })
})
