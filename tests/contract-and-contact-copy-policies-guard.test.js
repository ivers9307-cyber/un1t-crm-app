// Static guards for migrations 901 and 902.
//
// 901: contracts is read-only for client sessions. A contract is frozen when
// it is issued and its status moves only through the service-role routes, so
// no client-bound file may write the table, and no later migration may give a
// client role a write on it, add a write policy or switch RLS off.
//
// 902: the one read policy on contact_imports, contact_import_rows,
// class_bookings and glofox_invoices asks the Contacts resolver
// (private.auth_contact_read_location_ids, the rule contacts_select has had
// since mig 690). No later migration may create or alter a read policy on one
// of the four without it.
//
// A floor, not a proof: a table name held in a variable, a chain split across
// statements or a policy built inside a DO block is invisible. The behaviour
// itself is pinned on real Postgres by tests/role-access.test.js.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { sqlCode } from './helpers/sql-code.js'
import { codeOf, isClientFile } from './helpers/js-code.js'
import { SCAN_TIMEOUT_MS } from './helpers/scan-timeout.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const MIG_DIR = path.join(ROOT, 'supabase', 'migrations')
const migNum = (f) => Number((/^(\d+)/.exec(f) || [])[1])
const laterMigrations = (n) => readdirSync(MIG_DIR)
  .filter((f) => f.endsWith('.sql') && migNum(f) > n)
  .map((f) => [f, sqlCode(readFileSync(path.join(MIG_DIR, f), 'utf8'))])

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'ios', 'android', 'dist', 'web-build'].includes(name) || name.startsWith('.')) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(js|jsx|ts|tsx|mjs)$/.test(name) && !/\.test\.(js|jsx|ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

const CONTRACTS_WRITE = /\.from\(\s*['"`]contracts['"`]\s*\)[\s\S]{0,300}?\.(update|insert|upsert|delete)\(/
const RAW_URL = /\/rest\/v1\/contracts\b/
const CLIENT_WRITE_GRANT = /\bGRANT\s+[^;]*?\b(INSERT|UPDATE|DELETE|TRUNCATE|ALL)\b[^;]*?\bON\s+(TABLE\s+)?(public\.)?"?contracts"?(?![\w"])[^;]*?\bTO\s+[^;]*?\b(anon|authenticated|PUBLIC)\b/i
const WRITE_POLICY = /\bCREATE\s+POLICY\s+[^;]*?\bON\s+(public\.)?"?contracts"?(?![\w"])(?![^;]*?\bFOR\s+SELECT\b)[^;]*;/i
const RLS_OFF = /\bALTER\s+TABLE\s+[^;]*?(public\.)?"?contracts"?(?![\w"])[^;]*?\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i

describe('contracts stays read-only for client sessions (mig 901)', () => {
  it('the migration that closes it exists', () => {
    expect(readdirSync(MIG_DIR).some((f) => migNum(f) === 901 && /contracts_client_writes_off/.test(f))).toBe(true)
  })

  it('no browser file under src/, and nothing in mobile/ or shared/, writes contracts or names its raw REST URL', () => {
    const offenders = []
    for (const f of walk(path.join(ROOT, 'src'))) {
      const s = readFileSync(f, 'utf8')
      if (isClientFile(s) && (CONTRACTS_WRITE.test(codeOf(s, f)) || RAW_URL.test(s))) offenders.push(path.relative(ROOT, f))
    }
    for (const d of ['mobile', 'shared']) {
      for (const f of walk(path.join(ROOT, d))) {
        const s = readFileSync(f, 'utf8')
        if (CONTRACTS_WRITE.test(s) || RAW_URL.test(s)) offenders.push(path.relative(ROOT, f))
      }
    }
    expect(offenders, 'A contract is written only by the service-role /api/contracts routes, which check who is asking and which status move is allowed.').toEqual([])
  }, SCAN_TIMEOUT_MS)

  it('no later migration reopens a client write (grant, write policy, RLS off)', () => {
    const offenders = []
    for (const [f, code] of laterMigrations(901)) {
      for (const [name, re] of [['grant', CLIENT_WRITE_GRANT], ['write policy', WRITE_POLICY], ['rls off', RLS_OFF]]) {
        if (re.test(code)) offenders.push(`${f}: ${name}`)
      }
    }
    expect(offenders).toEqual([])
  }, SCAN_TIMEOUT_MS)

  it('the detectors see the shapes', () => {
    expect(CONTRACTS_WRITE.test("await supabase.from('contracts')\n  .update({ status: 'signed' })\n  .eq('id', id)")).toBe(true)
    expect(CONTRACTS_WRITE.test("await supabase.from('contracts').select('id').eq('id', id)")).toBe(false)
    expect(CONTRACTS_WRITE.test("await supabase.from('contract_templates').update({ name })")).toBe(false)
    expect(RAW_URL.test('fetch(`${url}/rest/v1/contracts?id=eq.1`, { method: "PATCH" })')).toBe(true)
    expect(CLIENT_WRITE_GRANT.test('GRANT UPDATE ON public.contracts TO authenticated;')).toBe(true)
    expect(CLIENT_WRITE_GRANT.test('GRANT ALL ON TABLE contracts TO anon;')).toBe(true)
    expect(CLIENT_WRITE_GRANT.test('GRANT SELECT ON public.contracts TO authenticated;')).toBe(false)
    expect(CLIENT_WRITE_GRANT.test('GRANT UPDATE ON public.contracts TO service_role;')).toBe(false)
    expect(CLIENT_WRITE_GRANT.test('GRANT UPDATE ON public.contract_templates TO authenticated;')).toBe(false)
    expect(WRITE_POLICY.test('CREATE POLICY x ON public.contracts FOR UPDATE TO authenticated USING (true);')).toBe(true)
    expect(WRITE_POLICY.test('CREATE POLICY x ON public.contracts TO authenticated USING (true);')).toBe(true)
    expect(WRITE_POLICY.test('CREATE POLICY x ON public.contracts FOR SELECT TO authenticated USING (true);')).toBe(false)
    expect(WRITE_POLICY.test('CREATE POLICY x ON public.contract_templates FOR UPDATE TO authenticated USING (true);')).toBe(false)
    expect(RLS_OFF.test('ALTER TABLE public.contracts DISABLE ROW LEVEL SECURITY;')).toBe(true)
  })
})

const COPIES = ['contact_imports', 'contact_import_rows', 'class_bookings', 'glofox_invoices']
const COPY_POLICY = new RegExp(`\\b(?:CREATE|ALTER)\\s+POLICY\\s+(?:"[^"]+"|\\w+)\\s+ON\\s+(?:public\\.)?"?(${COPIES.join('|')})"?(?![\\w"])[^;]*`, 'gi')
const WRITE_ONLY = /\bFOR\s+(INSERT|UPDATE|DELETE)\b/i
const RENAME = /\bRENAME\s+TO\b/i
const RESOLVER = /\bauth_contact_read_location_ids\s*\(/
/** Every read policy statement on one of the four tables that does not ask the Contacts resolver. */
const readPoliciesOffContacts = (code) => [...code.matchAll(COPY_POLICY)]
  .map((m) => m[0])
  .filter((stmt) => !WRITE_ONLY.test(stmt) && !RENAME.test(stmt) && !RESOLVER.test(stmt))

describe('copies of contact data stay on the Contacts read rule (mig 902)', () => {
  it('the migration puts all four read policies on the Contacts resolver', () => {
    const file = readdirSync(MIG_DIR).find((f) => migNum(f) === 902 && /contact_copies_read_needs_contacts_permission/.test(f))
    expect(file).toBeTruthy()
    const code = sqlCode(readFileSync(path.join(MIG_DIR, file), 'utf8'))
    const altered = [...code.matchAll(COPY_POLICY)]
    expect(altered.map((m) => m[1]).sort()).toEqual([...COPIES].sort())
    expect(readPoliciesOffContacts(code)).toEqual([])
  })

  it('no later migration creates or alters a read policy on one of the four without it', () => {
    const offenders = laterMigrations(902).flatMap(([f, code]) => readPoliciesOffContacts(code).map((stmt) => `${f}: ${stmt.slice(0, 80)}`))
    expect(offenders, 'A table that holds its own copy of contact details is read directly only with Contacts at the studio: keep location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[]) in its read policy.').toEqual([])
  }, SCAN_TIMEOUT_MS)

  it('the detector sees the shapes', () => {
    const ok = 'ALTER POLICY class_bookings_location_read ON public.class_bookings USING (location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[]));'
    expect(readPoliciesOffContacts(ok)).toEqual([])
    expect(readPoliciesOffContacts('ALTER POLICY class_bookings_location_read ON public.class_bookings USING (private.auth_is_in_location(location_id));')).toHaveLength(1)
    expect(readPoliciesOffContacts('CREATE POLICY p ON glofox_invoices FOR SELECT USING (true);')).toHaveLength(1)
    expect(readPoliciesOffContacts('CREATE POLICY "Members can view" ON public.contact_imports USING (true);')).toHaveLength(1)
    expect(readPoliciesOffContacts('CREATE POLICY p ON public.contact_import_rows FOR INSERT WITH CHECK (false);')).toEqual([])
    expect(readPoliciesOffContacts('CREATE POLICY p ON public.class_bookings_archive FOR SELECT USING (true);')).toEqual([])
    expect(readPoliciesOffContacts('ALTER POLICY p ON public.glofox_invoices RENAME TO q;')).toEqual([])
  })
})
