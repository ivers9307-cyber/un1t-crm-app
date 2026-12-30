// ONBOARD.4 — migration 938 against the REAL file.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/938_contract_template_auto_for.sql'), 'utf8')
const O = '10000000-0000-0000-0000-000000000001'
let db
const add = (autoFor, type = 'fte', active = true, org = O) => db.query(
  'INSERT INTO contract_templates (organization_id, employment_type, active, auto_for) VALUES ($1, $2, $3, $4)', [org, type, active, autoFor])
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE TABLE public.contract_templates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, employment_type text NOT NULL, active boolean NOT NULL);
    INSERT INTO contract_templates (organization_id, employment_type, active) VALUES ('${O}', 'fte', true), ('${O}', 'fte', true);`)
  await db.exec(MIG); await db.exec(MIG) // re-runnable
})
afterAll(() => db.close())

it('changes no template, and allows one active template a kind in an organisation', async () => {
  expect((await db.query('SELECT 1 FROM contract_templates WHERE auto_for IS NOT NULL')).rows).toHaveLength(0)
  await add('salary')
  await expect(add('salary')).rejects.toThrow(/contract_templates_one_auto_for/)
  await add('salary', 'fte', false)
  await add('salary', 'fte', true, '20000000-0000-0000-0000-000000000002')
  await add('contractor', 'both')
})
it('refuses a kind the employment type does not fit', async () => {
  await expect(add('contractor', 'fte')).rejects.toThrow(/auto_for_check/)
  await expect(add('hourly', 'contractor')).rejects.toThrow(/auto_for_check/)
  await expect(add('casual', 'both')).rejects.toThrow(/auto_for_check/)
})
