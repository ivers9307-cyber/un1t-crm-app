// PUSH-HISTORY.1 — migration 916 seeds the heartbeat row of the push history
// purge (purge-push-notification-log, daily), replayed on PGlite. The
// migration is applied AFTER the code deploys, never before.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'
import vercel from '../vercel.json'
import { STAMPED_HEARTBEATS } from '../src/lib/stamped-heartbeats.js'
import { PUSH_HISTORY_DAYS } from '../src/lib/push-history.js'

const MIG = readFileSync(
  path.resolve(import.meta.dirname, '../supabase/migrations/916_push_notification_log_purge_heartbeat.sql'), 'utf8')
const SCHEMA = `
  CREATE TABLE public.cron_heartbeats (
    name text PRIMARY KEY, last_ok_at timestamptz, expected_interval_seconds int NOT NULL, grace_seconds int NOT NULL, notes text, last_outcome jsonb
  );
`
const NAME = 'purge-push-notification-log'
const PATH = '/api/cron/purge-push-notification-log'

let db
beforeEach(async () => { db = new PGlite(); await db.exec(SCHEMA); await db.exec(MIG) })
afterEach(async () => { await db.close() })

const row = async () => (await db.query(
  `SELECT name, expected_interval_seconds, grace_seconds, last_ok_at IS NOT NULL AS healthy, notes FROM public.cron_heartbeats WHERE name = $1`, [NAME],
)).rows[0]

describe('migration 916: the push history purge heartbeat row', () => {
  it('seeds exactly the one row', async () => {
    const { rows } = await db.query(`SELECT name FROM public.cron_heartbeats ORDER BY name`)
    expect(rows.map((r) => r.name)).toEqual([NAME])
  })

  it('is born healthy on a daily clock with a 12h grace, and says what it keeps', async () => {
    const r = await row()
    expect(r).toMatchObject({ expected_interval_seconds: 86400, grace_seconds: 43200, healthy: true })
    expect(r.notes).toMatch(/push_notification_log/)
    expect(r.notes).toMatch(new RegExp(`${PUSH_HISTORY_DAYS} days`))
    expect(r.notes).toMatch(/created_at/)
  })

  it('the purge is scheduled once, daily at 04:43 UTC, the clock its row is sized for', () => {
    expect(vercel.crons.filter((c) => c.path === PATH).map((c) => c.schedule)).toEqual(['43 4 * * *'])
  })

  it('no other scheduled job names minute 43', () => {
    const sameMinute = vercel.crons.filter((c) => c.schedule.split(' ')[0] === '43').map((c) => c.path)
    expect(sameMinute).toEqual([PATH])
  })

  it('the row name is one the watchdog expects to be stamped', () => {
    expect(STAMPED_HEARTBEATS).toContain(NAME)
  })

  it('re-applies cleanly and re-arms the row', async () => {
    await db.query(`UPDATE public.cron_heartbeats SET last_ok_at = '2020-01-01', notes = 'old'`)
    await expect(db.exec(MIG)).resolves.not.toThrow()
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM public.cron_heartbeats WHERE last_ok_at > '2025-01-01' AND notes <> 'old'`)
    expect(rows[0].n).toBe(1)
  })

  it('is data only: no DDL, and it says to apply it after the deploy', () => {
    const sql = sqlCode(MIG)
    expect(sql).not.toMatch(/\b(CREATE|ALTER|DROP|GRANT|REVOKE)\b/i)
    expect(MIG).toMatch(/APPLY RIGHT AFTER/)
    expect(MIG).toMatch(/NOT APPLIED/)
  })
})
