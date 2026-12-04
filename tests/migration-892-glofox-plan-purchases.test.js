// TRIALPRODUCTS.1 — migration 892 (the Glofox plan purchase record and its one
// writer). Boots PGlite with reduced tables and replays the real file.
// Fictional ids and values only: the repo is public.

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'

const runSql = (db, text) => db['exec'](text)
const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/892_glofox_plan_purchases.sql'), 'utf8')
// The statements, without the header and the comments.
const SQL = sqlCode(MIG)

const LOC = '00000000-0000-4000-8000-0000000000a1'
const LOC_2 = '00000000-0000-4000-8000-0000000000a2'
const CONTACT = '00000000-0000-4000-8000-0000000000c1'
const CONTACT_2 = '00000000-0000-4000-8000-0000000000c2'
const FN = 'public.record_glofox_plan_purchases(jsonb)'

const SETUP = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE public.locations (id uuid PRIMARY KEY);
  CREATE TABLE public.contacts (id uuid PRIMARY KEY);
  INSERT INTO public.locations VALUES ('${LOC}'), ('${LOC_2}');
  INSERT INTO public.contacts VALUES ('${CONTACT}'), ('${CONTACT_2}');
`

let db
beforeAll(async () => {
  db = new PGlite()
  await runSql(db, SETUP)
  await runSql(db, MIG)
})
beforeEach(async () => { await runSql(db, 'DELETE FROM public.glofox_plan_purchases') })
afterAll(async () => { await db.close() })

const row = (over = {}) => ({
  location_id: LOC, contact_id: CONTACT, glofox_member_id: 'member-1', user_membership_id: 'instance-1',
  glofox_membership_id: 'catalogue-1', plan_code: null, plan_name: null,
  started_at: null, expires_at: null, cancelled_at: null, source: 'sync', ...over,
})
// The function's whole answer: { written, inserted: [{ location_id, user_membership_id }] }.
const recordFull = async (...rows) => (await db.query('SELECT public.record_glofox_plan_purchases($1::jsonb) AS n', [JSON.stringify(rows)])).rows[0].n
const record = async (...rows) => (await recordFull(...rows)).written
const all = async () => (await db.query('SELECT * FROM public.glofox_plan_purchases ORDER BY user_membership_id, location_id')).rows
const iso = (v) => (v ? new Date(v).toISOString() : null)

describe('migration 892: the file', () => {
  it('creates the table closed: row-level security on and no client privilege', () => {
    expect(SQL).toContain('CREATE TABLE IF NOT EXISTS public.glofox_plan_purchases (')
    expect(SQL).toContain('ALTER TABLE public.glofox_plan_purchases ENABLE ROW LEVEL SECURITY;')
    expect(SQL).toContain('REVOKE ALL ON public.glofox_plan_purchases FROM anon, authenticated;')
  })

  it('writes no policy, no audit trigger, and grants only the function to the service role', () => {
    expect(SQL).not.toMatch(/CREATE\s+POLICY/i)
    expect(SQL).not.toMatch(/CREATE\s+TRIGGER/i)
    expect(SQL.match(/\bGRANT\b[^;]*;/gi)).toEqual([`GRANT EXECUTE ON FUNCTION ${FN} TO service_role;`])
  })

  it('holds the unique key, the source list and the two indexes', () => {
    expect(SQL).toMatch(/UNIQUE \(location_id, user_membership_id\)/)
    expect(SQL).toContain(`CHECK (source IN ('sync', 'webhook'))`)
    expect(SQL).toMatch(/ON public\.glofox_plan_purchases \(location_id, contact_id\);/)
    expect(SQL).toMatch(/ON public\.glofox_plan_purchases \(location_id, glofox_membership_id\);/)
  })

  it('closes the writer to every client role', () => {
    expect(SQL).toContain(`REVOKE EXECUTE ON FUNCTION ${FN} FROM PUBLIC, anon, authenticated;`)
    expect(SQL).toMatch(/SECURITY INVOKER\s+SET search_path = ''/)
  })

  it('says it was not applied when written', () => {
    expect(MIG).toContain('NOT APPLIED when this file was written')
  })
})

describe('migration 892: the table', () => {
  it('applies twice without error', async () => {
    await expect(runSql(db, MIG)).resolves.toBeTruthy()
  })

  it('has exactly the columns of the purchase record', async () => {
    const { rows } = await db.query(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'glofox_plan_purchases' ORDER BY ordinal_position`)
    expect(rows.map((r) => `${r.column_name} ${r.data_type} ${r.is_nullable}`)).toEqual([
      'id uuid NO', 'location_id uuid NO', 'contact_id uuid YES', 'glofox_member_id text NO',
      'user_membership_id text NO', 'glofox_membership_id text NO', 'plan_code text YES', 'plan_name text YES',
      'started_at timestamp with time zone YES', 'expires_at timestamp with time zone YES',
      'cancelled_at timestamp with time zone YES', 'source text NO',
      'first_seen_at timestamp with time zone NO', 'updated_at timestamp with time zone NO',
    ])
  })

  it('is closed: row-level security on, no policy, no client privilege, no trigger', async () => {
    const rls = await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid = 'public.glofox_plan_purchases'::regclass`)
    expect(rls.rows[0].relrowsecurity).toBe(true)
    const pol = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = 'glofox_plan_purchases'`)
    expect(pol.rows[0].n).toBe(0)
    const priv = await db.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE table_name = 'glofox_plan_purchases' AND grantee IN ('anon','authenticated')`)
    expect(priv.rows[0].n).toBe(0)
    const trg = await db.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'public.glofox_plan_purchases'::regclass AND NOT tgisinternal`)
    expect(trg.rows[0].n).toBe(0)
  })

  it('the writer cannot be called by a client session, and can by the service role', async () => {
    const { rows } = await db.query(`SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS a, has_function_privilege('anon', $1, 'EXECUTE') AS b, has_function_privilege('service_role', $1, 'EXECUTE') AS s`, [FN])
    expect(rows[0]).toEqual({ a: false, b: false, s: true })
  })

  it('refuses a source outside the list, and a row with no instance or catalogue id', async () => {
    await expect(record(row({ source: 'manual' }))).rejects.toThrow(/glofox_plan_purchases_source_check/)
    await expect(record(row({ user_membership_id: null }))).rejects.toThrow(/user_membership_id/)
    await expect(record(row({ glofox_membership_id: null }))).rejects.toThrow(/glofox_membership_id/)
  })

  it('has the indexes the brief reads by', async () => {
    const { rows } = await db.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'glofox_plan_purchases' ORDER BY 1`)
    expect(rows.map((r) => r.indexname)).toEqual([
      'glofox_plan_purchases_location_contact_idx',
      'glofox_plan_purchases_location_membership_idx',
      'glofox_plan_purchases_location_user_membership_key',
      'glofox_plan_purchases_pkey',
    ])
  })
})

describe('migration 892: a contact merge', () => {
  // merge_contacts (mig 878) re-points every column that references contacts,
  // after deleting the loser's rows that would collide on a unique index that
  // holds the column. These are the three facts that make this table safe.
  it('contact_id is a foreign key to contacts that goes NULL when the contact is deleted', async () => {
    const { rows } = await db.query(`SELECT confdeltype FROM pg_constraint WHERE conrelid = 'public.glofox_plan_purchases'::regclass AND confrelid = 'public.contacts'::regclass`)
    expect(rows).toEqual([{ confdeltype: 'n' }])
  })

  it('no unique index holds contact_id, so the merge dedupe deletes nothing here', async () => {
    const { rows } = await db.query(`
      SELECT count(*)::int AS n
        FROM pg_index ix
        JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = ANY (ix.indkey)
       WHERE ix.indrelid = 'public.glofox_plan_purchases'::regclass AND ix.indisunique AND a.attname = 'contact_id'`)
    expect(rows[0].n).toBe(0)
  })

  it('the loser\'s rows are re-pointed at the survivor by a plain update, and both people\'s purchases remain', async () => {
    await record(row(), row({ user_membership_id: 'instance-2', contact_id: CONTACT_2 }))
    await db.query(`UPDATE public.glofox_plan_purchases SET contact_id = $1 WHERE contact_id = $2`, [CONTACT, CONTACT_2])
    expect((await all()).map((r) => r.contact_id)).toEqual([CONTACT, CONTACT])
  })
})

describe('migration 892: record_glofox_plan_purchases', () => {
  it('writes a new purchase and returns the count', async () => {
    expect(await record(row({ plan_name: 'Two Week Plan', expires_at: '2026-12-16T00:00:00Z' }))).toBe(1)
    const [r] = await all()
    expect(r).toMatchObject({ location_id: LOC, contact_id: CONTACT, glofox_member_id: 'member-1', user_membership_id: 'instance-1', glofox_membership_id: 'catalogue-1', plan_name: 'Two Week Plan', source: 'sync', started_at: null, cancelled_at: null })
    expect(iso(r.expires_at)).toBe('2026-12-16T00:00:00.000Z')
    expect(r.first_seen_at).toBeTruthy()
  })

  it('the same purchase by webhook and again by the sync is one row, with what each source knew', async () => {
    await record(row({ source: 'webhook', contact_id: null, started_at: '2026-12-02T09:00:00Z' }))
    await record(row({ source: 'sync', plan_name: 'Two Week Plan', plan_code: 'P14', expires_at: '2026-12-16T00:00:00Z' }))
    const rows = await all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'webhook', contact_id: CONTACT, plan_name: 'Two Week Plan', plan_code: 'P14' })
    expect(iso(rows[0].started_at)).toBe('2026-12-02T09:00:00.000Z')
    expect(iso(rows[0].expires_at)).toBe('2026-12-16T00:00:00.000Z')
  })

  it('a webhook delivered twice is one row', async () => {
    const hook = row({ source: 'webhook', started_at: '2026-12-02T09:00:00Z' })
    await record(hook)
    await record(hook)
    expect(await all()).toHaveLength(1)
  })

  it('a later record never replaces a known start, expiry, contact, plan code or plan name with null', async () => {
    await record(row({ started_at: '2026-12-02T09:00:00Z', expires_at: '2026-12-16T00:00:00Z', plan_code: 'P14', plan_name: 'Two Week Plan' }))
    await record(row({ contact_id: null }))
    const [r] = await all()
    expect(r).toMatchObject({ contact_id: CONTACT, plan_code: 'P14', plan_name: 'Two Week Plan' })
    expect(iso(r.started_at)).toBe('2026-12-02T09:00:00.000Z')
    expect(iso(r.expires_at)).toBe('2026-12-16T00:00:00.000Z')
  })

  it('the FIRST expiry is kept: a renewed one never replaces it, and a newly matched contact fills an empty one', async () => {
    await record(row({ contact_id: null, expires_at: '2026-12-16T00:00:00Z' }))
    await record(row({ expires_at: '2027-01-16T00:00:00Z' }))
    const [r] = await all()
    expect(r.contact_id).toBe(CONTACT)
    expect(iso(r.expires_at)).toBe('2026-12-16T00:00:00.000Z')
  })

  it('an expiry fills a row that had none (the webhook first, then the member read)', async () => {
    await record(row({ source: 'webhook', started_at: '2026-12-02T09:00:00Z' }))
    await record(row({ expires_at: '2026-12-16T00:00:00Z' }))
    await record(row({ expires_at: '2027-01-16T00:00:00Z' }))
    expect(iso((await all())[0].expires_at)).toBe('2026-12-16T00:00:00.000Z')
  })

  it('cancelled_at is set only by a record that carries one, and the first one is kept', async () => {
    await record(row())
    expect((await all())[0].cancelled_at).toBeNull()
    await record(row({ cancelled_at: '2026-12-05T10:00:00Z' }))
    await record(row({ cancelled_at: '2026-12-09T10:00:00Z' }))
    await record(row())
    expect(iso((await all())[0].cancelled_at)).toBe('2026-12-05T10:00:00.000Z')
  })

  it('a reinstated membership: cancelled, then a record that says it is NOT cancelled clears cancelled_at', async () => {
    await record(row({ is_cancelled: true, cancelled_at: '2026-12-05T10:00:00Z' }))
    expect(iso((await all())[0].cancelled_at)).toBe('2026-12-05T10:00:00.000Z')
    await record(row({ is_cancelled: false }))
    expect((await all())[0].cancelled_at).toBeNull()
  })

  it('seen active, then a late-delivered cancellation sets cancelled_at', async () => {
    await record(row({ is_cancelled: false }))
    expect((await all())[0].cancelled_at).toBeNull()
    await record(row({ source: 'webhook', is_cancelled: true, cancelled_at: '2026-12-05T10:00:00Z' }))
    expect(iso((await all())[0].cancelled_at)).toBe('2026-12-05T10:00:00.000Z')
  })

  it('a re-delivered cancellation keeps the first time', async () => {
    await record(row({ is_cancelled: true, cancelled_at: '2026-12-05T10:00:00Z' }))
    await record(row({ is_cancelled: true, cancelled_at: '2026-12-09T10:00:00Z' }))
    expect(iso((await all())[0].cancelled_at)).toBe('2026-12-05T10:00:00.000Z')
  })

  it('a record that does not say either way leaves a cancellation as it is', async () => {
    await record(row({ is_cancelled: true, cancelled_at: '2026-12-05T10:00:00Z' }))
    await record(row())
    await record(row({ is_cancelled: null }))
    expect(iso((await all())[0].cancelled_at)).toBe('2026-12-05T10:00:00.000Z')
  })

  it('a record that says cancelled with no time is stamped now; one that says not cancelled never stores a time', async () => {
    await record(row({ is_cancelled: true }))
    expect((await all())[0].cancelled_at).toBeTruthy()
    await record(row({ user_membership_id: 'instance-2', is_cancelled: false, cancelled_at: '2026-12-05T10:00:00Z' }))
    expect((await all())[1].cancelled_at).toBeNull()
  })

  it('in one call the LAST record of an instance decides whether it is cancelled', async () => {
    await record(row({ is_cancelled: true, cancelled_at: '2026-12-05T10:00:00Z' }))
    await record(row({ is_cancelled: false }), row({ is_cancelled: true, cancelled_at: '2026-12-09T10:00:00Z' }))
    expect(iso((await all())[0].cancelled_at)).toBe('2026-12-05T10:00:00.000Z')
    await record(row({ is_cancelled: true, cancelled_at: '2026-12-09T10:00:00Z' }), row({ is_cancelled: false }))
    expect((await all())[0].cancelled_at).toBeNull()
  })

  it('stamps updated_at on a repeat and leaves first_seen_at alone', async () => {
    await record(row())
    await db.query(`UPDATE public.glofox_plan_purchases SET first_seen_at = '2026-01-01T00:00:00Z', updated_at = '2026-01-01T00:00:00Z'`)
    await record(row())
    const [r] = await all()
    expect(iso(r.first_seen_at)).toBe('2026-01-01T00:00:00.000Z')
    expect(new Date(r.updated_at).getTime()).toBeGreaterThan(new Date('2026-01-01T00:00:00Z').getTime())
  })

  it('an instance that moved to another catalogue membership takes the new plan code and name as given', async () => {
    await record(row({ plan_code: 'P14', plan_name: 'Two Week Plan' }))
    await record(row({ glofox_membership_id: 'catalogue-2' }))
    expect((await all())[0]).toMatchObject({ glofox_membership_id: 'catalogue-2', plan_code: null, plan_name: null })
  })

  it('the same instance id at two studios is two rows', async () => {
    expect(await record(row(), row({ location_id: LOC_2 }))).toBe(2)
    expect(await all()).toHaveLength(2)
  })

  it('a call that names one instance twice writes one row, the last one given', async () => {
    expect(await record(row({ plan_name: 'First' }), row({ plan_name: 'Second' }))).toBe(1)
    expect((await all())[0].plan_name).toBe('Second')
  })

  it('refuses anything but an array, and writes nothing for an empty one', async () => {
    await expect(db.query(`SELECT public.record_glofox_plan_purchases('{}'::jsonb)`)).rejects.toThrow(/must be a JSON array/)
    await expect(db.query(`SELECT public.record_glofox_plan_purchases(NULL)`)).rejects.toThrow(/must be a JSON array/)
    expect(await record()).toBe(0)
  })

  it('answers the count written and the instances it INSERTED, never one that already existed', async () => {
    expect(await recordFull(row(), row({ user_membership_id: 'instance-2' }))).toEqual({
      written: 2,
      inserted: [
        { location_id: LOC, user_membership_id: 'instance-1' },
        { location_id: LOC, user_membership_id: 'instance-2' },
      ],
    })
    expect(await recordFull(row({ plan_name: 'Two Week Plan' }), row({ user_membership_id: 'instance-3' }))).toEqual({
      written: 2,
      inserted: [{ location_id: LOC, user_membership_id: 'instance-3' }],
    })
    expect(await recordFull(row())).toEqual({ written: 1, inserted: [] })
    expect(await recordFull(row({ is_cancelled: false }))).toEqual({ written: 1, inserted: [] })
    expect(await recordFull()).toEqual({ written: 0, inserted: [] })
  })

  it('returns jsonb', async () => {
    const { rows } = await db.query(`SELECT pg_catalog.format_type(prorettype, NULL) AS t FROM pg_proc WHERE oid = 'public.record_glofox_plan_purchases(jsonb)'::regprocedure`)
    expect(rows).toEqual([{ t: 'jsonb' }])
  })
})
