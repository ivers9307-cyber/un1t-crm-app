// TPLLOCK.1 — mig 951 replayed on PGlite: the mode is one of three words, and
// both tables are closed to every client role.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/951_agent_email_templates.sql'), 'utf8')
const [STUDIO, ORG, CAMPAIGN] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
let db

describe('migration 951', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      CREATE TABLE public.locations (id uuid PRIMARY KEY);
      CREATE TABLE public.organizations (id uuid PRIMARY KEY);
      CREATE TABLE public.profiles (id uuid PRIMARY KEY);
      CREATE TABLE public.campaigns (id uuid PRIMARY KEY);
      INSERT INTO public.locations VALUES ('${STUDIO}');
      INSERT INTO public.organizations VALUES ('${ORG}');
      INSERT INTO public.campaigns VALUES ('${CAMPAIGN}');`)
    await db.exec(MIG)
  }, 60_000)

  it('runs twice without harm', async () => { await db.exec(MIG) })

  it('sets no studio and marks no campaign', async () => {
    expect((await db.query('SELECT count(*)::int AS n FROM public.agent_email_modes')).rows).toEqual([{ n: 0 }])
    expect((await db.query('SELECT brand_template FROM public.campaigns')).rows).toEqual([{ brand_template: null }])
  })

  it('takes the three modes and no other', async () => {
    for (const mode of ['off', 'try', 'locked']) {
      await db.query('INSERT INTO public.agent_email_modes (location_id, mode) VALUES ($1, $2) ON CONFLICT (location_id) DO UPDATE SET mode = excluded.mode', [STUDIO, mode])
    }
    await expect(db.query("UPDATE public.agent_email_modes SET mode = 'on'")).rejects.toMatchObject({ code: '23514' })
  })

  it('a template setting starts on, with no starter wording', async () => {
    const { rows } = await db.query("INSERT INTO public.agent_email_template_settings (organization_id, template_id) VALUES ($1, 'big-offer') RETURNING enabled, starter", [ORG])
    expect(rows).toEqual([{ enabled: true, starter: {} }])
  })

  it.each(['agent_email_modes', 'agent_email_template_settings'])('%s has RLS on and is closed to client roles', async (table) => {
    const { rows } = await db.query(`SELECT r, has_table_privilege(r, 'public.${table}', 'SELECT') AS ok
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r ORDER BY r`)
    expect(rows).toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }])
    expect((await db.query(`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = 'public.${table}'::regclass`)).rows).toEqual([{ rls: true }])
  })
})
