// MCPWABROADCAST.2 — migration 883: the made-by marker and the asked-for send
// time on whatsapp_broadcasts, and each person's own test number. Fictional
// ids only.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/883_whatsapp_broadcast_agent_drafts.sql'), 'utf8')
const P1 = 'b0000000-0000-0000-0000-000000000001'
const SCHEMA = `
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE TABLE public.profiles (id uuid PRIMARY KEY);
  CREATE TABLE public.whatsapp_broadcasts (id uuid PRIMARY KEY, location_id uuid, name text NOT NULL, status text DEFAULT 'draft', scheduled_at timestamptz);
  GRANT SELECT ON public.whatsapp_broadcasts TO authenticated;
  INSERT INTO public.profiles VALUES ('${P1}');
  INSERT INTO public.whatsapp_broadcasts (id, name) VALUES ('c0000000-0000-0000-0000-000000000001', 'made in the CRM');
`
async function boot() { const db = new PGlite(); await db.exec(SCHEMA); await db.exec(MIG); return db }
const privileges = async (db, table, role) => (await db.query(
  `SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) p FROM information_schema.table_privileges WHERE table_name = $1 AND grantee = $2`, [table, role],
)).rows[0].p

describe('883', () => {
  it('runs twice, marks every existing broadcast as made in the CRM and leaves its asked-for time empty', async () => {
    const db = await boot()
    await db.exec(MIG)
    const row = (await db.query(`SELECT created_via, requested_send_at, scheduled_at FROM whatsapp_broadcasts`)).rows[0]
    expect(row).toEqual({ created_via: 'web', requested_send_at: null, scheduled_at: null })
  })

  it('takes only web or mcp as the marker', async () => {
    const db = await boot()
    await db.exec(`INSERT INTO whatsapp_broadcasts (id, name, created_via) VALUES ('c0000000-0000-0000-0000-000000000002', 'by an agent', 'mcp')`)
    await expect(db.exec(`INSERT INTO whatsapp_broadcasts (id, name, created_via) VALUES ('c0000000-0000-0000-0000-000000000003', 'x', 'agent')`)).rejects.toThrow(/check/i)
  })

  it('leaves whatsapp_broadcasts readable and unwritable for a signed-in session, as before', async () => {
    const db = await boot()
    expect(await privileges(db, 'whatsapp_broadcasts', 'authenticated')).toBe('SELECT')
    expect(await privileges(db, 'whatsapp_broadcasts', 'anon')).toBeNull()
  })

  it('closes the test-number table to every client session: no privilege, RLS on, no policy', async () => {
    const db = await boot()
    expect(await privileges(db, 'staff_whatsapp_test_numbers', 'authenticated')).toBeNull()
    expect(await privileges(db, 'staff_whatsapp_test_numbers', 'anon')).toBeNull()
    const rls = (await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname = 'staff_whatsapp_test_numbers'`)).rows[0].relrowsecurity
    expect(rls).toBe(true)
    expect((await db.query(`SELECT count(*)::int n FROM pg_policies WHERE tablename = 'staff_whatsapp_test_numbers'`)).rows[0].n).toBe(0)
  })

  it('holds one number per person, digits only, and goes with the profile', async () => {
    const db = await boot()
    await db.exec(`INSERT INTO staff_whatsapp_test_numbers (profile_id, wa_phone) VALUES ('${P1}', '353871234567')`)
    await expect(db.exec(`INSERT INTO staff_whatsapp_test_numbers (profile_id, wa_phone) VALUES ('${P1}', '447700900123')`)).rejects.toThrow()
    for (const bad of ['+353871234567', '087 123 4567', '0871234567', '12', 'abc']) {
      await expect(db.exec(`UPDATE staff_whatsapp_test_numbers SET wa_phone = '${bad}'`), bad).rejects.toThrow(/check/i)
    }
    await expect(db.exec(`INSERT INTO staff_whatsapp_test_numbers (profile_id, wa_phone) VALUES ('b0000000-0000-0000-0000-00000000dead', '353871234567')`)).rejects.toThrow()
    await db.exec(`DELETE FROM profiles WHERE id = '${P1}'`)
    expect((await db.query(`SELECT count(*)::int n FROM staff_whatsapp_test_numbers`)).rows[0].n).toBe(0)
  })
})
