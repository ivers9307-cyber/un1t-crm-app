// EVENTFORM.1 — migration 920: race_events.phone_required.
//
// The owner's decision: every event that exists keeps requiring a phone, a new
// event does not, and the switch works both ways. So the column is added with
// DEFAULT true (existing rows TRUE) and the default is then set to false.
//
// Static checks on the file, plus PGlite running the file itself.

import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'

const MIG = path.resolve(import.meta.dirname, '../supabase/migrations/920_race_events_phone_required.sql')
const mig = () => readFileSync(MIG, 'utf8')

let db
const runSql = (text) => db['exec'](text)
const q = async (text, params) => (await db.query(text, params)).rows

// race_events as the migration meets it: a table with rows, RLS on, and no
// privilege for a client role (mig 682).
const SCHEMA = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE TABLE public.race_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL
  );
  ALTER TABLE public.race_events ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.race_events FROM anon, authenticated;
  INSERT INTO public.race_events (name) VALUES ('Existing one'), ('Existing two'), ('Existing three');
`
async function fresh() {
  db = new PGlite()
  await runSql(SCHEMA)
}
afterEach(async () => { await db?.close(); db = null })

const settings = async () => Object.fromEntries((await q(`SELECT name, phone_required FROM public.race_events ORDER BY name`)).map((r) => [r.name, r.phone_required]))

describe('migration 920 — the file', () => {
  it('adds the column with DEFAULT true and then sets the default to false, in one transaction', () => {
    const code = sqlCode(mig()).replace(/\s+/g, ' ')
    const add = code.indexOf('ADD COLUMN IF NOT EXISTS phone_required boolean NOT NULL DEFAULT true')
    const flip = code.indexOf('ALTER COLUMN phone_required SET DEFAULT false')
    expect(add).toBeGreaterThan(-1)
    expect(flip).toBeGreaterThan(add)
    expect(code.indexOf('BEGIN;')).toBeLessThan(add)
    expect(code.lastIndexOf('COMMIT;')).toBeGreaterThan(flip)
  })
  it('updates no row, grants nothing and comments the column', () => {
    const code = sqlCode(mig())
    expect(code).not.toMatch(/\bUPDATE\s+public\.race_events\b/i)
    expect(code).not.toMatch(/\bGRANT\b/i)
    expect(code).toMatch(/COMMENT ON COLUMN public\.race_events\.phone_required/)
  })
  it('says when to apply it', () => {
    expect(mig()).toMatch(/apply it BEFORE the code\s+-- deploys/)
  })
})

describe('migration 920 — applied', () => {
  it('every existing event requires a phone; an event made afterwards does not', async () => {
    await fresh()
    await runSql(mig())
    expect(await settings()).toEqual({ 'Existing one': true, 'Existing two': true, 'Existing three': true })
    await q(`INSERT INTO public.race_events (name) VALUES ('New one')`)
    expect((await settings())['New one']).toBe(false)
    const [col] = await q(`SELECT is_nullable, column_default, data_type FROM information_schema.columns WHERE table_name = 'race_events' AND column_name = 'phone_required'`)
    expect(col).toEqual({ is_nullable: 'NO', column_default: 'false', data_type: 'boolean' })
  })

  it('the switch works both ways afterwards', async () => {
    await fresh()
    await runSql(mig())
    await q(`UPDATE public.race_events SET phone_required = false WHERE name = 'Existing one'`)
    await q(`INSERT INTO public.race_events (name, phone_required) VALUES ('New required', true)`)
    expect(await settings()).toMatchObject({ 'Existing one': false, 'Existing two': true, 'New required': true })
  })

  it('a second run changes nothing: an event switched to optional since stays optional', async () => {
    await fresh()
    await runSql(mig())
    await q(`UPDATE public.race_events SET phone_required = false WHERE name = 'Existing two'`)
    await q(`INSERT INTO public.race_events (name) VALUES ('New one')`)
    const before = await settings()
    await runSql(mig())
    expect(await settings()).toEqual(before)
    await q(`INSERT INTO public.race_events (name) VALUES ('Newer one')`)
    expect((await settings())['Newer one']).toBe(false)
  })

  it('no client role can read or write the column', async () => {
    await fresh()
    await runSql(mig())
    for (const role of ['anon', 'authenticated']) {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE']) {
        const [{ has }] = await q(`SELECT has_column_privilege($1, 'public.race_events', 'phone_required', $2) AS has`, [role, priv])
        expect(has).toBe(false)
      }
    }
  })

  it('the self-check refuses a database where a client role holds the table', async () => {
    await fresh()
    await runSql(`GRANT SELECT ON public.race_events TO authenticated;`)
    await expect(runSql(mig())).rejects.toThrow(/mig 920: role authenticated holds a privilege/)
    // Nothing was applied: the transaction rolled back.
    await runSql('ROLLBACK;').catch(() => {})
    const cols = await q(`SELECT 1 FROM information_schema.columns WHERE table_name = 'race_events' AND column_name = 'phone_required'`)
    expect(cols).toHaveLength(0)
  })
})
