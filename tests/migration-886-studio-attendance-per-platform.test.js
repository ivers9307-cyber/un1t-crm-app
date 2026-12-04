// STUDIOATTEND.2 — behavioural test for migration 886: the studio attendance
// columns of both audience read surfaces are read PER PLATFORM. Mig 884 read
// un1t_clients at a un1t.online studio and the contact's own columns
// everywhere else; those columns are Glofox's, so a studio on neither platform
// showed a person's visits to the Glofox studio as attendance there.
//
// Models prod after mig 884 (the 884 test's model, then the REAL 884 file),
// runs the REAL 886 file and proves:
//   * at a studio on neither platform: NULL date, counters 0, whatever the
//     contact row says;
//   * at the Glofox studio: the contact's own columns, exactly as before;
//   * at the un1t.online studio: un1t_clients, exactly as before (two accounts
//     still one row);
//   * no column is added, renamed, retyped or moved on either view; OID,
//     owner, comment, security_invoker and ACL unchanged; closed to clients;
//     the scoped functions still answer; a second run changes nothing;
//   * the file refuses to run before mig 884, when a client role holds
//     anything on a view, or without WITH (security_invoker = on).
// Fictional ids only: the repo is public.

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG_DIR = path.resolve(import.meta.dirname, '../supabase/migrations')
const read = (f) => readFileSync(path.join(MIG_DIR, f), 'utf8')
const MIG_765 = read('765_contacts_read_by_contact_studios.sql')
const MIG_795 = read('795_audience_scoped_sources.sql')
const MIG_837 = read('837_contacts_utm_source_medium.sql')
const MIG_884 = read('884_studio_attendance_on_audience_views.sql')
const MIG_886 = read('886_studio_attendance_per_platform.sql')

const AUDIENCE = 'contact_location_audience'
const LIST = 'studio_contacts'
const head = (view) => `CREATE OR REPLACE VIEW public.${view} WITH (security_invoker = on) AS`
function viewStatement(sql, view) {
  const i = sql.indexOf(head(view))
  const j = sql.indexOf(';', i)
  if (i < 0 || j < 0) throw new Error(`${view}: view statement not found`)
  return sql.slice(i, j + 1)
}
/** The scoped function statements of mig 795, up to and including their REVOKEs. */
function scopedFunctions(sql) {
  const i = sql.indexOf('CREATE OR REPLACE FUNCTION public.contact_location_audience_scoped(')
  const last = 'REVOKE EXECUTE ON FUNCTION public.studio_contacts_scoped(uuid, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;'
  const j = sql.indexOf(last, i)
  if (i < 0 || j < 0) throw new Error('795 function statements not found')
  return sql.slice(i, j + last.length)
}

// The contacts columns studio_contacts carries, in order: 884 writes out what
// 765's c.* expanded to. Then the two the audience view added later (837).
const LIST_884 = viewStatement(MIG_884, LIST)
const CONTACT_COLS_765 = [...LIST_884.slice(0, LIST_884.indexOf('cs.location_id')).matchAll(/\bc\.([a-z0-9_]+)/g)].map((m) => m[1])
const LATER_CONTACT_COLS = ['utm_source', 'utm_medium']
const NEW_COLS = [['studio_last_attended_at', 'timestamp with time zone'], ['studio_attended_30d', 'integer'], ['studio_noshow_30d', 'integer']]

const colType = (c) => (c === 'id' ? 'uuid PRIMARY KEY'
  : ['location_id', 'user_id', 'organization_id'].includes(c) ? 'uuid'
  : c === 'email_marketing' ? 'boolean NOT NULL DEFAULT true'
  : c === 'tags' ? 'text[]'
  : c === 'last_attended_at' ? 'timestamptz'
  : ['total_attended_30d', 'total_noshow_30d', 'total_bookings_30d'].includes(c) ? 'integer NOT NULL DEFAULT 0'
  : 'text')

const LOC_U = 'a0000000-0000-0000-0000-00000000000a' // on un1t.online
const LOC_G = 'b0000000-0000-0000-0000-00000000000b' // on Glofox
const LOC_N = 'c0000000-0000-0000-0000-00000000000c' // neither
const LOC_U2 = 'd0000000-0000-0000-0000-00000000000d' // a second un1t.online studio
const C = (n) => `30000000-0000-0000-0000-00000000000${n}`
const GLOFOX_VISIT = '2026-10-01T09:00:00Z'
const COMMENTS = { [AUDIENCE]: 'LOCCOMMS.3 — send-path read surface.', [LIST]: 'ORGCONTACTS.2 (mig 765): the lists read this.' }

const BASE_SCHEMA = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;

  CREATE TABLE public.locations (id uuid PRIMARY KEY, membership_source text NOT NULL DEFAULT 'none');
  CREATE TABLE public.contacts (${CONTACT_COLS_765.map((c) => `${c} ${colType(c)}`).join(', ')});
  CREATE TABLE public.contact_location_preferences (
    contact_id uuid, location_id uuid, email_marketing boolean NOT NULL DEFAULT true,
    sms_marketing boolean NOT NULL DEFAULT true, whatsapp_marketing boolean NOT NULL DEFAULT true
  );
  CREATE TABLE public.contact_studios (
    contact_id uuid NOT NULL, location_id uuid NOT NULL, kind text, status text, source text, stage_slug text,
    first_seen_at timestamptz, last_seen_at timestamptz, PRIMARY KEY (contact_id, location_id)
  );
  -- unique per (studio, un1t.online account), NOT per (studio, contact): prod's shape
  CREATE TABLE public.un1t_clients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, un1t_user_id text NOT NULL,
    contact_id uuid, last_attended_at timestamptz, bookings_30d_attended integer, bookings_30d_no_show integer,
    UNIQUE (location_id, un1t_user_id)
  );
  CREATE INDEX un1t_clients_location_contact ON public.un1t_clients (location_id, contact_id);
  REVOKE ALL ON public.contacts, public.contact_studios, public.contact_location_preferences, public.un1t_clients, public.locations
    FROM PUBLIC, anon, authenticated;

  -- studio_contacts as mig 765 left it: c.* expanded over the contacts of that day
  ${viewStatement(MIG_765, LIST).replace('CREATE OR REPLACE VIEW', 'CREATE VIEW')}
  REVOKE ALL ON public.studio_contacts FROM anon, authenticated, PUBLIC;
  COMMENT ON VIEW public.studio_contacts IS '${COMMENTS[LIST]}';

  -- contacts columns added after 765, then the audience view as mig 837 left it
  ALTER TABLE public.contacts ${LATER_CONTACT_COLS.map((c) => `ADD COLUMN ${c} text`).join(', ')};
  ${viewStatement(MIG_837, AUDIENCE).replace('CREATE OR REPLACE VIEW', 'CREATE VIEW')}
  REVOKE ALL ON public.contact_location_audience FROM anon, authenticated, PUBLIC;
  COMMENT ON VIEW public.contact_location_audience IS '${COMMENTS[AUDIENCE]}';

  ${scopedFunctions(MIG_795)}
  -- prod's default privileges hand service_role EXECUTE (mig 667); the model states it
  GRANT EXECUTE ON FUNCTION public.contact_location_audience_scoped(uuid, uuid[], uuid[]),
    public.studio_contacts_scoped(uuid, uuid[], uuid[]) TO service_role;

  INSERT INTO public.locations (id, membership_source) VALUES
    ('${LOC_U}', 'un1t_online'), ('${LOC_G}', 'glofox'), ('${LOC_N}', 'none'), ('${LOC_U2}', 'un1t_online');

  -- Every contact carries a Glofox visit and Glofox counters on its own row.
  INSERT INTO public.contacts (id, name, location_id, last_attended_at, total_attended_30d, total_noshow_30d)
  SELECT ('30000000-0000-0000-0000-00000000000' || n)::uuid, 'Synth ' || n, '${LOC_G}', '${GLOFOX_VISIT}', 7, 2
    FROM generate_series(1, 5) AS n;

  -- C1 one account; C2 two accounts; C3 none here (one at the other un1t
  -- studio); C4 an account with nothing recorded; C5 only at the Glofox studio.
  INSERT INTO public.un1t_clients (location_id, un1t_user_id, contact_id, last_attended_at, bookings_30d_attended, bookings_30d_no_show) VALUES
    ('${LOC_U}',  'u-1',  '${C(1)}', '2026-11-28T18:00:00Z', 3, 1),
    ('${LOC_U}',  'u-2a', '${C(2)}', '2026-11-10T18:00:00Z', 2, 0),
    ('${LOC_U}',  'u-2b', '${C(2)}', '2026-11-25T07:00:00Z', 4, 1),
    ('${LOC_U2}', 'u-3',  '${C(3)}', '2026-11-29T07:00:00Z', 9, 9),
    ('${LOC_U}',  'u-4',  '${C(4)}', NULL, NULL, NULL),
    ('${LOC_U}',  'u-x',  NULL,      '2026-11-30T07:00:00Z', 5, 5);

  INSERT INTO public.contact_location_preferences (contact_id, location_id)
  SELECT c.id, l.id FROM public.contacts c CROSS JOIN public.locations l
   WHERE l.id <> '${LOC_U2}' AND NOT (c.id = '${C(5)}' AND l.id <> '${LOC_G}');
  INSERT INTO public.contact_studios (contact_id, location_id, kind, status, stage_slug)
  SELECT contact_id, location_id, 'lead', 'active', 'lead' FROM public.contact_location_preferences;
`

let db
const runSql = (text) => db['exec'](text)
async function asRole(role, sql) {
  await runSql('BEGIN')
  try {
    await runSql(`SET LOCAL ROLE ${role}`)
    return (await db.query(sql)).rows
  } finally { await runSql('ROLLBACK') }
}
async function viewCols(view) {
  const { rows } = await db.query(`SELECT attname, format_type(atttypid, atttypmod) AS typ FROM pg_attribute
    WHERE attrelid = 'public.${view}'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`)
  return rows
}
async function aclItems(rel) {
  const { rows } = await db.query(`
    SELECT coalesce(r.rolname, 'PUBLIC') || ':' || a.privilege_type || ':' || a.is_grantable || ':' || g.rolname AS item
      FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      LEFT JOIN pg_roles r ON r.oid = a.grantee JOIN pg_roles g ON g.oid = a.grantor
     WHERE c.oid = $1::regclass ORDER BY 1`, [rel])
  return rows.map((r) => r.item)
}
async function viewState(view) {
  const { rows: [r] } = await db.query(`SELECT oid::int AS oid, reloptions::text AS opts,
      pg_get_userbyid(relowner) AS owner, obj_description(oid, 'pg_class') AS comment
    FROM pg_class WHERE oid = 'public.${view}'::regclass`)
  return { ...r, acl: await aclItems(`public.${view}`) }
}
async function abortMessage(sql) {
  try { await runSql(sql); return null } catch (e) { await runSql('ROLLBACK'); return String(e.message || e) }
}
async function boot(before = '') {
  db = new PGlite()
  await runSql(BASE_SCHEMA)
  await runSql(MIG_884) // prod as mig 884 left it
  if (before) await runSql(before)
}
const iso = (v) => (v == null ? null : new Date(v).toISOString())
/** contact → [last attended, attended 30d, no-shows 30d] at one studio. */
async function attendance(view, studioCol, loc) {
  const rows = await asRole('service_role', `SELECT id, studio_last_attended_at AS d, studio_attended_30d AS a, studio_noshow_30d AS n
    FROM public.${view} WHERE ${studioCol} = '${loc}' ORDER BY id`)
  return rows.map((r) => [r.id.slice(-1), iso(r.d), r.a, r.n])
}

describe('before 886 (mig 884 as it stands)', () => {
  beforeAll(() => boot(), 60_000)
  afterAll(() => db?.close())

  it('the gap: a studio on neither platform shows the Glofox visit as its own', async () => {
    const glofox = iso(GLOFOX_VISIT)
    expect(await attendance(AUDIENCE, 'audience_location_id', LOC_N)).toEqual(['1', '2', '3', '4'].map((n) => [n, glofox, 7, 2]))
  })

  it('886 changes only the three expressions: every other line of both view statements is 884\'s', () => {
    for (const view of [AUDIENCE, LIST]) {
      const strip = (sql) => viewStatement(sql, view).split('\n')
        .filter((l) => !/^\s+(WHEN l\.membership_source = 'glofox' THEN|ELSE) /.test(l)).join('\n')
      expect(strip(MIG_886), view).toBe(strip(MIG_884))
    }
  })
})

describe('after 886', () => {
  let before
  let colsBefore
  beforeAll(async () => {
    await boot()
    before = { [AUDIENCE]: await viewState(AUDIENCE), [LIST]: await viewState(LIST) }
    colsBefore = { [AUDIENCE]: await viewCols(AUDIENCE), [LIST]: await viewCols(LIST) }
    await runSql(MIG_886)
  }, 60_000)
  afterAll(() => db?.close())

  it.each([AUDIENCE, LIST])('%s: no column added, renamed, retyped or moved', async (view) => {
    expect(await viewCols(view)).toEqual(colsBefore[view])
    expect((await viewCols(view)).slice(-3).map((r) => [r.attname, r.typ])).toEqual(NEW_COLS)
  })

  it.each([[AUDIENCE, 'audience_location_id'], [LIST, 'studio_location_id']])(
    '%s: a studio on neither platform has no attendance, whatever the contact row says', async (view, studioCol) => {
      expect(await attendance(view, studioCol, LOC_N)).toEqual(['1', '2', '3', '4'].map((n) => [n, null, 0, 0]))
    })

  it.each([[AUDIENCE, 'audience_location_id'], [LIST, 'studio_location_id']])(
    '%s: the Glofox studio still reads the contact\'s own columns', async (view, studioCol) => {
      expect(await attendance(view, studioCol, LOC_G)).toEqual(['1', '2', '3', '4', '5'].map((n) => [n, iso(GLOFOX_VISIT), 7, 2]))
    })

  it.each([[AUDIENCE, 'audience_location_id'], [LIST, 'studio_location_id']])(
    '%s: the un1t.online studio still reads un1t_clients, one row per person', async (view, studioCol) => {
      expect(await attendance(view, studioCol, LOC_U)).toEqual([
        ['1', '2026-11-28T18:00:00.000Z', 3, 1],
        ['2', '2026-11-25T07:00:00.000Z', 6, 1],
        ['3', null, 0, 0],
        ['4', null, 0, 0],
      ])
    })

  it('a membership_source the views do not know reads as no attendance, never as Glofox', async () => {
    await runSql(`UPDATE public.locations SET membership_source = 'un1t' WHERE id = '${LOC_N}'`)
    try {
      expect(await attendance(AUDIENCE, 'audience_location_id', LOC_N)).toEqual(['1', '2', '3', '4'].map((n) => [n, null, 0, 0]))
    } finally {
      await runSql(`UPDATE public.locations SET membership_source = 'none' WHERE id = '${LOC_N}'`)
    }
  })

  it('the filter the fix is for: "has not attended here in 30 days, or never" at a studio on neither platform', async () => {
    const rows = await asRole('service_role', `SELECT id FROM public.${AUDIENCE}
      WHERE audience_location_id = '${LOC_N}'
        AND (studio_last_attended_at < '2026-09-01T00:00:00Z' OR studio_last_attended_at IS NULL) ORDER BY id`)
    // Before 886 the Glofox visit (1 Oct) made all four look recently active here: nobody matched.
    expect(rows.map((r) => r.id.slice(-1))).toEqual(['1', '2', '3', '4'])
  })

  it('the scoped functions (mig 795) still answer with the columns', async () => {
    const a = await asRole('service_role', `SELECT id, studio_attended_30d AS a FROM public.contact_location_audience_scoped('${LOC_N}', ARRAY['${C(2)}']::uuid[], NULL)`)
    expect(a.map((r) => [r.id.slice(-1), r.a])).toEqual([['2', 0]])
    const s = await asRole('service_role', `SELECT id, studio_attended_30d AS a FROM public.studio_contacts_scoped('${LOC_U}', ARRAY['${C(2)}']::uuid[], NULL)`)
    expect(s.map((r) => [r.id.slice(-1), r.a])).toEqual([['2', 6]])
  })

  it.each([AUDIENCE, LIST])('%s: security_invoker, OID, owner, comment and ACL as before, closed to clients', async (view) => {
    const s = await viewState(view)
    expect(s).toEqual(before[view])
    expect(s.opts).toBe('{security_invoker=on}')
    expect(s.acl.every((i) => i.startsWith('postgres:') || i.startsWith('service_role:'))).toBe(true)
    for (const role of ['authenticated', 'anon']) {
      await expect(asRole(role, `SELECT id FROM public.${view}`))
        .rejects.toThrow(new RegExp(`permission denied for (view|table|relation) ${view}`))
    }
  })

  it('idempotent: a second run passes and changes nothing', async () => {
    const state = { [AUDIENCE]: await viewState(AUDIENCE), [LIST]: await viewState(LIST) }
    await expect(runSql(MIG_886)).resolves.toBeDefined()
    for (const view of [AUDIENCE, LIST]) {
      expect(await viewCols(view)).toEqual(colsBefore[view])
      expect(await viewState(view)).toEqual(state[view])
    }
  })
})

describe('the file aborts as a whole', () => {
  afterEach(async () => { await db?.close() })

  it('before mig 884: the columns it re-defines are not there', async () => {
    db = new PGlite()
    await runSql(BASE_SCHEMA)
    expect(await abortMessage(MIG_886)).toMatch(/mig 886: public\.contact_location_audience lacks the studio attendance columns; apply 884/)
    expect(await viewCols(AUDIENCE)).toHaveLength(116)
  }, 60_000)

  it.each([AUDIENCE, LIST])('when a client role holds anything on %s', async (view) => {
    await boot(`GRANT SELECT ON public.${view} TO authenticated;`)
    expect(await abortMessage(MIG_886)).toMatch(new RegExp(`mig 886: a client role holds a privilege on public\\.${view}`))
    expect(await attendance(AUDIENCE, 'audience_location_id', LOC_N)).toEqual(['1', '2', '3', '4'].map((n) => [n, iso(GLOFOX_VISIT), 7, 2]))
  }, 60_000)

  it.each([AUDIENCE, LIST])('the OR REPLACE trap on %s: without WITH (security_invoker = on) nothing is left behind', async (view) => {
    await boot()
    const trapped = MIG_886.replace(head(view), `CREATE OR REPLACE VIEW public.${view} AS`)
    expect(trapped).not.toBe(MIG_886)
    expect(await abortMessage(trapped)).toMatch(new RegExp(`mig 886: ${view} lost security_invoker`))
    for (const v of [AUDIENCE, LIST]) expect((await viewState(v)).opts).toBe('{security_invoker=on}')
    expect(await attendance(AUDIENCE, 'audience_location_id', LOC_N)).toEqual(['1', '2', '3', '4'].map((n) => [n, iso(GLOFOX_VISIT), 7, 2]))
  }, 60_000)
})
