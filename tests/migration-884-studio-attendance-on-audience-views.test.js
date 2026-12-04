// STUDIOATTEND.1 — behavioural test for migration 884: both audience read
// surfaces (contact_location_audience, studio_contacts) gain attendance AT the
// studio: studio_last_attended_at, studio_attended_30d, studio_noshow_30d.
//
// Models prod after mig 837: contacts with the 109 columns studio_contacts
// expanded from c.* (mig 765) and the later ones the audience view names; the
// audience view from the 837 file's own statement and studio_contacts from the
// 765 file's, so nothing is transcribed; both security_invoker and closed to
// clients; the two scoped functions from the 795 file. Then runs the REAL 884
// file and proves:
//   * every existing column of both views is unchanged and in order, the three
//     appended with their types (the file's own self-check compares the
//     catalog before and after, so a wrong written-out list aborts it);
//   * at a studio on un1t.online the values come from un1t_clients for that
//     (studio, contact): latest date, counters summed over two accounts, and
//     NULL / 0 / 0 for a person with no account there, whatever their contact
//     row says; an account at another studio, or one linked to no contact,
//     counts for nothing;
//   * at every other studio the values are the contact's own columns;
//   * a person with two un1t.online accounts is still ONE row (a join would
//     send them the message twice);
//   * the scoped functions return the new columns;
//   * OID, owner, comment, security_invoker and ACL are unchanged; no client
//     role can read either view; a second run changes nothing;
//   * the file refuses to run when a client role holds anything on a view, or
//     without WITH (security_invoker = on) on either statement.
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
const LIST_STUDIO_COLS = ['studio_location_id', 'studio_kind', 'studio_status', 'studio_source', 'studio_stage_slug',
  'studio_first_seen_at', 'studio_last_seen_at', 'studio_is_crossover']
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
  if (before) await runSql(before)
}
const iso = (v) => (v == null ? null : new Date(v).toISOString())
/** contact → [last attended, attended 30d, no-shows 30d] at one studio. */
async function attendance(view, studioCol, loc) {
  const rows = await asRole('service_role', `SELECT id, studio_last_attended_at AS d, studio_attended_30d AS a, studio_noshow_30d AS n
    FROM public.${view} WHERE ${studioCol} = '${loc}' ORDER BY id`)
  return rows.map((r) => [r.id.slice(-1), iso(r.d), r.a, r.n])
}

describe('before 884', () => {
  beforeAll(() => boot(), 60_000)
  afterAll(() => db?.close())

  it('the model is the two views prod has (not vacuous)', async () => {
    expect(CONTACT_COLS_765).toHaveLength(109)
    expect(CONTACT_COLS_765.slice(-2)).toEqual(['un1t_user_id', 'un1t_synced_at'])
    const list = (await viewCols(LIST)).map((r) => r.attname)
    expect(list).toEqual([...CONTACT_COLS_765, ...LIST_STUDIO_COLS])
    expect(list).toHaveLength(117)
    const audience = (await viewCols(AUDIENCE)).map((r) => r.attname)
    expect(audience).toHaveLength(116)
    expect(audience.slice(-4)).toEqual(['studio_kind', 'studio_status', 'utm_source', 'utm_medium'])
    for (const view of [AUDIENCE, LIST]) expect((await viewState(view)).opts).toBe('{security_invoker=on}')
  })

  it('the 884 audience statement is 837\'s select list with only columns appended', () => {
    const list = (sql) => {
      const stmt = viewStatement(sql, AUDIENCE)
      return stmt.slice(head(AUDIENCE).length, stmt.indexOf('FROM public.contacts c')).trim()
    }
    expect(list(MIG_884).startsWith(`${list(MIG_837)},`)).toBe(true)
  })
})

describe('after 884', () => {
  let before
  let colsBefore
  beforeAll(async () => {
    await boot()
    before = { [AUDIENCE]: await viewState(AUDIENCE), [LIST]: await viewState(LIST) }
    colsBefore = { [AUDIENCE]: await viewCols(AUDIENCE), [LIST]: await viewCols(LIST) }
    await runSql(MIG_884)
  }, 60_000)
  afterAll(() => db?.close())

  it.each([AUDIENCE, LIST])('%s: existing columns unchanged and in order; the three at the end, typed', async (view) => {
    const cols = await viewCols(view)
    expect(cols.slice(0, colsBefore[view].length)).toEqual(colsBefore[view])
    expect(cols.slice(colsBefore[view].length).map((r) => [r.attname, r.typ])).toEqual(NEW_COLS)
  })

  it.each([[AUDIENCE, 'audience_location_id'], [LIST, 'studio_location_id']])(
    '%s: at a un1t.online studio the values are that studio\'s un1t_clients rows', async (view, studioCol) => {
      expect(await attendance(view, studioCol, LOC_U)).toEqual([
        ['1', '2026-11-28T18:00:00.000Z', 3, 1], // one account
        ['2', '2026-11-25T07:00:00.000Z', 6, 1], // two accounts: latest date, counters summed, ONE row
        ['3', null, 0, 0], // no account here: the other studio's and the Glofox visit count for nothing
        ['4', null, 0, 0], // an account with nothing recorded: never NULL counters
      ])
    })

  it.each([[AUDIENCE, 'audience_location_id'], [LIST, 'studio_location_id']])(
    '%s: at every other studio the values are the contact\'s own', async (view, studioCol) => {
      const glofox = iso(GLOFOX_VISIT)
      expect(await attendance(view, studioCol, LOC_G)).toEqual(['1', '2', '3', '4', '5'].map((n) => [n, glofox, 7, 2]))
      expect(await attendance(view, studioCol, LOC_N)).toEqual(['1', '2', '3', '4'].map((n) => [n, glofox, 7, 2]))
    })

  it('nobody is repeated or dropped: one row per person per studio, as before', async () => {
    const [{ n: prefs }] = await asRole('service_role', 'SELECT count(*)::int AS n FROM public.contact_location_preferences')
    const [{ n: rels }] = await asRole('service_role', 'SELECT count(*)::int AS n FROM public.contact_studios')
    expect(await asRole('service_role', `SELECT count(*)::int AS n, count(DISTINCT (id, audience_location_id))::int AS d FROM public.${AUDIENCE}`))
      .toEqual([{ n: prefs, d: prefs }])
    expect(await asRole('service_role', `SELECT count(*)::int AS n, count(DISTINCT (id, studio_location_id))::int AS d FROM public.${LIST}`))
      .toEqual([{ n: rels, d: rels }])
  })

  it('the filter the fix is for: "has not attended here in 30 days, or never"', async () => {
    const rows = await asRole('service_role', `SELECT id FROM public.${AUDIENCE}
      WHERE audience_location_id = '${LOC_U}'
        AND (studio_last_attended_at < '2026-11-20T00:00:00Z' OR studio_last_attended_at IS NULL) ORDER BY id`)
    // Before 884 this read the Glofox date (1 Oct) and returned all four,
    // including the two who trained here that week.
    expect(rows.map((r) => r.id.slice(-1))).toEqual(['3', '4'])
  })

  it('the scoped functions (mig 795) return the new columns', async () => {
    const a = await asRole('service_role', `SELECT id, studio_attended_30d AS a FROM public.contact_location_audience_scoped('${LOC_U}', ARRAY['${C(2)}']::uuid[], NULL)`)
    expect(a.map((r) => [r.id.slice(-1), r.a])).toEqual([['2', 6]])
    const s = await asRole('service_role', `SELECT id, studio_last_attended_at AS d FROM public.studio_contacts_scoped('${LOC_U}', NULL, ARRAY['${C(1)}', '${C(2)}']::uuid[]) ORDER BY id`)
    expect(s.map((r) => [r.id.slice(-1), iso(r.d)])).toEqual([['3', null], ['4', null]])
  })

  it.each([AUDIENCE, LIST])('%s: security_invoker, OID, owner, comment and ACL as before, closed to clients', async (view) => {
    const s = await viewState(view)
    expect(s).toEqual(before[view])
    expect(s.opts).toBe('{security_invoker=on}')
    expect(s.comment).toBe(COMMENTS[view])
    expect(s.acl.every((i) => i.startsWith('postgres:') || i.startsWith('service_role:'))).toBe(true)
    for (const role of ['authenticated', 'anon']) {
      await expect(asRole(role, `SELECT id FROM public.${view}`))
        .rejects.toThrow(new RegExp(`permission denied for (view|table|relation) ${view}`))
    }
  })

  it('idempotent: a second run passes and changes nothing', async () => {
    const state = { [AUDIENCE]: await viewState(AUDIENCE), [LIST]: await viewState(LIST) }
    const cols = { [AUDIENCE]: await viewCols(AUDIENCE), [LIST]: await viewCols(LIST) }
    await expect(runSql(MIG_884)).resolves.toBeDefined()
    for (const view of [AUDIENCE, LIST]) {
      expect(await viewCols(view)).toEqual(cols[view])
      expect(await viewState(view)).toEqual(state[view])
    }
  })
})

describe('the file aborts as a whole', () => {
  afterEach(async () => { await db?.close() })
  const unchanged = async () => {
    expect(await viewCols(AUDIENCE)).toHaveLength(116)
    expect(await viewCols(LIST)).toHaveLength(117)
  }

  it.each([AUDIENCE, LIST])('when a client role holds anything on %s', async (view) => {
    await boot(`GRANT SELECT ON public.${view} TO authenticated;`)
    expect(await abortMessage(MIG_884)).toMatch(new RegExp(`mig 884: a client role holds a privilege on public\\.${view}`))
    await unchanged()
  }, 60_000)

  it.each([AUDIENCE, LIST])('the OR REPLACE trap on %s: without WITH (security_invoker = on) the self-check refuses and nothing is left behind', async (view) => {
    await boot()
    const trapped = MIG_884.replace(head(view), `CREATE OR REPLACE VIEW public.${view} AS`)
    expect(trapped).not.toBe(MIG_884)
    expect(await abortMessage(trapped)).toMatch(new RegExp(`mig 884: ${view} lost security_invoker`))
    for (const v of [AUDIENCE, LIST]) expect((await viewState(v)).opts).toBe('{security_invoker=on}')
    await unchanged()
  }, 60_000)

  it('when a written-out column is out of place (the catalog comparison, not this file, decides)', async () => {
    await boot()
    const swapped = MIG_884.replace('c.un1t_user_id, c.un1t_synced_at,', 'c.un1t_synced_at, c.un1t_user_id,')
    expect(swapped).not.toBe(MIG_884)
    // Postgres itself refuses to rename a view column under OR REPLACE.
    expect(await abortMessage(swapped)).toMatch(/cannot change name of view column|mig 884: existing studio_contacts columns changed/)
    await unchanged()
  }, 60_000)
})
