// MCPAGENT.1 — behavioural test for migration 880 (studio_agents and the
// service-account flag). Boots PGlite with reduced tables in prod column
// order, a stub of private.log_mutation, and replays the real file.
// Fictional ids and values only: the repo is public.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const runSql = (db, text) => db['exec'](text)
const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/880_studio_agents.sql'), 'utf8')

const ORG_A = '00000000-0000-4000-8000-0000000000a1'
const ORG_B = '00000000-0000-4000-8000-0000000000b1'
const LOC_A = '00000000-0000-4000-8000-0000000000a2'
const LOC_B = '00000000-0000-4000-8000-0000000000b2'
const PERSON = '00000000-0000-4000-8000-0000000000c1'
const agentProfile = (n) => `00000000-0000-4000-8000-00000000d${String(n).padStart(3, '0')}`

const SETUP = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA private;
  CREATE FUNCTION private.log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ begin return coalesce(NEW, OLD); end $$;
  CREATE TABLE public.organizations (id uuid PRIMARY KEY);
  CREATE TABLE public.locations (id uuid PRIMARY KEY, organization_id uuid REFERENCES public.organizations(id));
  CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, role text DEFAULT 'staff', active boolean DEFAULT true, deleted_at timestamptz);
  CREATE TABLE public.profile_locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid REFERENCES public.profiles(id), location_id uuid REFERENCES public.locations(id), role text);
  CREATE TABLE public.profile_organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid REFERENCES public.profiles(id), organization_id uuid REFERENCES public.organizations(id), role text);
  INSERT INTO public.organizations VALUES ('${ORG_A}'), ('${ORG_B}');
  INSERT INTO public.locations VALUES ('${LOC_A}', '${ORG_A}'), ('${LOC_B}', '${ORG_B}');
  INSERT INTO public.profiles (id, full_name) VALUES ('${PERSON}', 'A Person');
`

let db
beforeEach(async () => {
  db = new PGlite()
  await runSql(db, SETUP)
  await runSql(db, MIG)
})
afterEach(async () => { await db.close() })

async function addIdentity(n) {
  const id = agentProfile(n)
  await db.query(`INSERT INTO public.profiles (id, full_name, active, is_service_account) VALUES ($1, $2, false, true)`, [id, `Agent ${n}`])
  return id
}
const addAgent = (profileId, { org = ORG_A, loc = LOC_A, name = 'Studio Agent', role = 'staff' } = {}) =>
  db.query(`INSERT INTO public.studio_agents (profile_id, organization_id, location_id, name, role) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [profileId, org, loc, name, role])

describe('migration 880: studio_agents', () => {
  it('applies twice without error', async () => {
    await runSql(db, MIG)
  })

  it('defaults: pay off, ceiling 200 cents, enabled, no overrides; existing profiles are not service accounts', async () => {
    const { rows } = await addAgent(await addIdentity(1))
    expect(rows[0]).toMatchObject({ may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, permissions: {} })
    const p = await db.query(`SELECT is_service_account FROM public.profiles WHERE id = $1`, [PERSON])
    expect(p.rows[0].is_service_account).toBe(false)
  })

  it.each(['owner', 'master', 'org_admin', ''])('refuses the role %s', async (role) => {
    await expect(addAgent(await addIdentity(1), { role })).rejects.toThrow(/studio_agents_role_check/)
  })

  it.each(['staff', 'reception', 'head_coach', 'manager'])('accepts the role %s', async (role) => {
    await expect(addAgent(await addIdentity(1), { role })).resolves.toBeTruthy()
  })

  it('refuses a studio outside the organisation', async () => {
    await expect(addAgent(await addIdentity(1), { org: ORG_A, loc: LOC_B })).rejects.toThrow(/studio_agents: studio is not in the organisation/)
  })

  it('refuses a profile that is not a service account', async () => {
    await expect(addAgent(PERSON)).rejects.toThrow(/studio_agents: profile is not a service account/)
  })

  it('refuses moving an agent to another studio, organisation or profile', async () => {
    const { rows } = await addAgent(await addIdentity(1))
    const other = await addIdentity(2)
    await expect(db.query(`UPDATE public.studio_agents SET location_id = $1, organization_id = $2 WHERE id = $3`, [LOC_B, ORG_B, rows[0].id])).rejects.toThrow(/studio_agents: studio, organisation and profile cannot change/)
    await expect(db.query(`UPDATE public.studio_agents SET profile_id = $1 WHERE id = $2`, [other, rows[0].id])).rejects.toThrow(/cannot change/)
  })

  it('refuses a sixth live agent at one studio, and allows it once one is removed', async () => {
    const ids = []
    for (let n = 1; n <= 5; n++) ids.push((await addAgent(await addIdentity(n), { name: `Agent ${n}` })).rows[0].id)
    const sixth = await addIdentity(6)
    await expect(addAgent(sixth, { name: 'Agent 6' })).rejects.toThrow(/studio_agents: limit of 5 live agents per studio/)
    await db.query(`UPDATE public.studio_agents SET removed_at = now(), enabled = false WHERE id = $1`, [ids[0]])
    await expect(addAgent(sixth, { name: 'Agent 6' })).resolves.toBeTruthy()
  })

  it('refuses a duplicate live name at one studio, whatever the case, and frees the name on removal', async () => {
    const first = (await addAgent(await addIdentity(1), { name: 'Stillorgan Agent' })).rows[0].id
    const second = await addIdentity(2)
    await expect(addAgent(second, { name: 'stillorgan agent' })).rejects.toThrow(/studio_agents_live_name/)
    await db.query(`UPDATE public.studio_agents SET removed_at = now(), enabled = false WHERE id = $1`, [first])
    await expect(addAgent(second, { name: 'stillorgan agent' })).resolves.toBeTruthy()
  })

  it('a removed agent cannot stay enabled', async () => {
    const { rows } = await addAgent(await addIdentity(1))
    await expect(db.query(`UPDATE public.studio_agents SET removed_at = now() WHERE id = $1`, [rows[0].id])).rejects.toThrow(/studio_agents_removed_is_off/)
  })

  it('a service account can hold no studio or organisation membership', async () => {
    const id = await addIdentity(1)
    await expect(db.query(`INSERT INTO public.profile_locations (profile_id, location_id, role) VALUES ($1,$2,'staff')`, [id, LOC_A])).rejects.toThrow(/a service account cannot hold a membership/)
    await expect(db.query(`INSERT INTO public.profile_organizations (profile_id, organization_id, role) VALUES ($1,$2,'org_admin')`, [id, ORG_A])).rejects.toThrow(/a service account cannot hold a membership/)
    const pl = await db.query(`INSERT INTO public.profile_locations (profile_id, location_id, role) VALUES ($1,$2,'staff') RETURNING id`, [PERSON, LOC_A])
    await expect(db.query(`UPDATE public.profile_locations SET profile_id = $1 WHERE id = $2`, [id, pl.rows[0].id])).rejects.toThrow(/a service account cannot hold a membership/)
  })

  it('a profile that holds a membership cannot be turned into a service account', async () => {
    await db.query(`INSERT INTO public.profile_locations (profile_id, location_id, role) VALUES ($1,$2,'staff')`, [PERSON, LOC_A])
    await expect(db.query(`UPDATE public.profiles SET is_service_account = true WHERE id = $1`, [PERSON])).rejects.toThrow(/a service account cannot hold a membership/)
  })

  it('a service account profile is never active', async () => {
    await expect(db.query(`INSERT INTO public.profiles (id, full_name, active, is_service_account) VALUES ($1, 'X', true, true)`, [agentProfile(9)])).rejects.toThrow(/profiles_service_account_inactive/)
  })

  it('is closed to client sessions: RLS on, no policy, no client privilege, flag column withheld', async () => {
    const rls = await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid = 'public.studio_agents'::regclass`)
    expect(rls.rows[0].relrowsecurity).toBe(true)
    const pol = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = 'studio_agents'`)
    expect(pol.rows[0].n).toBe(0)
    const priv = await db.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE table_name = 'studio_agents' AND grantee IN ('anon','authenticated')`)
    expect(priv.rows[0].n).toBe(0)
    expect(MIG).toMatch(/column-grant: withheld profiles\.is_service_account/)
    const fn = await db.query(`SELECT has_function_privilege('authenticated', 'private.studio_agents_guard()', 'EXECUTE') AS a, has_function_privilege('anon', 'private.refuse_service_account_membership()', 'EXECUTE') AS b`)
    expect(fn.rows[0]).toEqual({ a: false, b: false })
  })

  it('audits every change', async () => {
    const t = await db.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.studio_agents'::regclass AND tgname = 'audit_mutation'`)
    expect(t.rows).toHaveLength(1)
  })
})
