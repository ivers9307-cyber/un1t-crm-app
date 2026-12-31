// MIACARD.1 — migs 946 and 947 replayed on PGlite: one live watch per
// conversation, a new one once it settles, and nothing for client roles.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const mig = (f) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', f), 'utf8')
const ID = '00000000-0000-4000-8000-000000000001'
let db
const add = (invoices = "'{inv1}'") => db.query(`INSERT INTO public.mia_payment_watches
  (conversation_id, contact_id, location_id, glofox_member_id, invoice_ids, deadline_at)
  VALUES ('${ID}', '${ID}', '${ID}', 'm1', ${invoices}, now())`)

describe('migrations 946 and 947', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
      CREATE TABLE public.locations (id uuid PRIMARY KEY);
      CREATE TABLE public.contacts (id uuid PRIMARY KEY);
      CREATE TABLE public.whatsapp_conversations (id uuid PRIMARY KEY);
      CREATE TABLE public.cron_heartbeats (name text PRIMARY KEY, last_ok_at timestamptz, expected_interval_seconds int, grace_seconds int, notes text);
      INSERT INTO public.locations VALUES ('${ID}');
      INSERT INTO public.contacts VALUES ('${ID}');
      INSERT INTO public.whatsapp_conversations VALUES ('${ID}');`)
    await db.exec(mig('946_mia_payment_watches.sql'))
    await db.exec(mig('947_mia_payment_watch_heartbeat.sql'))
  }, 60_000)

  it('allows one live watch per conversation, and a new one once it is settled', async () => {
    await add()
    await expect(add()).rejects.toThrow(/uq_mia_payment_watches_live/)
    await db.query("UPDATE public.mia_payment_watches SET status = 'paid'")
    await add()
  })
  it('refuses a watch on no invoice', async () => {
    await db.query("UPDATE public.mia_payment_watches SET status = 'closed'")
    await expect(add("'{}'")).rejects.toThrow(/check/i)
  })
  it('is closed to client roles', async () => {
    for (const role of ['anon', 'authenticated']) {
      const { rows } = await db.query(`SELECT has_table_privilege('${role}', 'public.mia_payment_watches', 'select, insert, update, delete') AS ok`)
      expect(rows[0].ok).toBe(false)
    }
  })
  it('seeds the arm heartbeat', async () => {
    const { rows } = await db.query("SELECT expected_interval_seconds AS i FROM public.cron_heartbeats WHERE name = 'mia-payment-watch'")
    expect(rows).toEqual([{ i: 900 }])
  })
})
