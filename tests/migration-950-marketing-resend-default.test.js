// RESENDDAY.1 — mig 950 replayed on PGlite.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/950_marketing_resend_default.sql'), 'utf8')
let db
describe('migration 950', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE TABLE public.campaigns (id text, status text, postmark_stream text DEFAULT 'broadcast',
        parent_campaign_id text, resend_enabled boolean NOT NULL DEFAULT false, resend_wait_hours int);
      INSERT INTO public.campaigns (id, status, postmark_stream, parent_campaign_id, resend_enabled, resend_wait_hours) VALUES
        ('draft', 'draft', 'broadcast', NULL, false, NULL), ('draft-48h', 'draft', 'broadcast', NULL, true, 48),
        ('utility', 'draft', 'outbound', NULL, false, NULL), ('child', 'draft', 'broadcast', 'draft', false, NULL),
        ('scheduled', 'scheduled', 'broadcast', NULL, false, NULL), ('sent', 'sent', 'broadcast', NULL, false, NULL);`)
    await db.exec(MIG)
    await db.exec(`INSERT INTO public.campaigns (id, status) VALUES ('new', 'draft')`)
  }, 60_000)

  it('switches on unsent marketing drafts and new campaigns, and nothing else', async () => {
    const { rows } = await db.query('SELECT id, resend_enabled AS on, resend_wait_hours AS h FROM public.campaigns')
    expect(Object.fromEntries(rows.map((r) => [r.id, [r.on, r.h]]))).toEqual({
      draft: [true, null], 'draft-48h': [true, 48], new: [true, null],
      utility: [false, null], child: [false, null], scheduled: [false, null], sent: [false, null],
    })
  })
})
