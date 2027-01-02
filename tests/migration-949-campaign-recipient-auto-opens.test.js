// RESENDAUTO.1 — mig 949 replayed on PGlite: the backfill stamps automatic
// opens only, with the first one's time, and changes nothing on a second run.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/949_campaign_recipient_auto_opens.sql'), 'utf8')
let db
const event = (MessageID, at, over = {}) => db.query(
  'INSERT INTO public.postmark_webhook_queue (payload, received_at) VALUES ($1, $2)',
  [{ RecordType: 'Open', MessageID, UserAgent: 'Mozilla/5.0', Client: { Name: null }, ...over }, at],
)
const stamps = async () => Object.fromEntries((await db.query(
  'SELECT postmark_message_id AS id, auto_opened_at AS at, opened_at FROM public.campaign_recipients')).rows
  .map((r) => [r.id, r.at && r.at.toISOString()]))

describe('migration 949', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE TABLE public.campaign_recipients (postmark_message_id text, opened_at timestamptz);
      CREATE TABLE public.postmark_webhook_queue (payload jsonb, received_at timestamptz);
      INSERT INTO public.campaign_recipients (postmark_message_id) VALUES ('auto'), ('person'), ('old'), ('none');`)
    await event('auto', '2026-12-02T10:00:00Z')
    await event('auto', '2026-12-01T10:00:00Z')
    await event('person', '2026-12-01T10:00:00Z', { Client: { Name: 'Gmail' } })
    await event('old', '2026-11-20T10:00:00Z')
    await db.exec(MIG)
  }, 60_000)

  it('stamps the first automatic open and nothing else', async () => {
    expect(await stamps()).toEqual({ auto: '2026-12-01T10:00:00.000Z', person: null, old: null, none: null })
  })

  it('never marks anybody as having opened, and runs twice without harm', async () => {
    const before = await stamps()
    await db.exec(MIG)
    expect(await stamps()).toEqual(before)
    const { rows } = await db.query('SELECT count(*)::int AS n FROM public.campaign_recipients WHERE opened_at IS NOT NULL')
    expect(rows[0].n).toBe(0)
  })
})
