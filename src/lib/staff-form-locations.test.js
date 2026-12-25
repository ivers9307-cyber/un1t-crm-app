// STAFFFORMSETTINGS.1 — what the staff editor (StaffForm, a client component)
// may know about each studio: its identity (CLIENT_LOCATION_COLUMNS),
// whether UniFi is configured there (computed on the server by the SAME rule
// the save path uses) and whether AC is (ACALLOWLISTGATE.1: the AC control
// path's credential rule). Never `settings`: it carried customer_agent.test_phones
// (staff phone numbers) and every integration's config into the page.
// Fictional values only (public repo).

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { collectSchema, parseSelect } from '../../scripts/check-select-columns.mjs'
import { stripComments } from '../../tests/helpers/js-code.js'

vi.mock('./log.js', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('./connection-registry.js', async (importOriginal) => ({
  ...(await importOriginal()),
  overlayConnectionsMany: vi.fn(async (_db, rows) => rows),
}))

import { loadStaffFormLocations, STAFF_FORM_LOCATION_SELECT } from './staff-form-locations.js'
import { CLIENT_LOCATION_COLUMNS } from './location-secrets.js'
import { overlayConnectionsMany } from './connection-registry.js'
import { logError, logWarn } from './log.js'
import { SCAN_TIMEOUT_MS } from '../../tests/helpers/scan-timeout.js'

const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const C = 'c0000000-0000-4000-8000-00000000000c'

const UNIFI_OK = { host: 'https://unifi.example.test', api_token: 'SYNTH-UT', staff_policy_id: 'p-staff', manager_policy_id: 'p-mgr' }

const row = (id, name, settings = {}) => ({
  id, name, slug: name.toLowerCase(), address: null, phone: null, email: null, timezone: 'Europe/Dublin',
  active: true, created_at: 'T', updated_at: 'T', country: 'IE', features: { pipeline: true },
  organization_id: 'o0000000-0000-4000-8000-000000000001', is_host_anchor: false, membership_source: 'none',
  settings,
  // a credential the select names for the server-side AC check; it must never reach the result
  sensibo_api_key: 'SYNTH-SENSIBO',
})

function makeDb(result) {
  const calls = { select: null, filters: [], order: null }
  const chain = {
    select: (cols) => { calls.select = cols; return chain },
    eq: (col, val) => { calls.filters.push([col, val]); return chain },
    order: (col) => { calls.order = col; return chain },
    then: (res, rej) => Promise.resolve(result).then(res, rej),
  }
  return { db: { from: (t) => { calls.table = t; return chain } }, calls }
}

beforeEach(() => { vi.clearAllMocks() })

describe('loadStaffFormLocations (STAFFFORMSETTINGS.1)', () => {
  it('names its columns (no *): the identity list plus settings and the AC credentials, read on the server only', async () => {
    const { db, calls } = makeDb({ data: [], error: null })
    await loadStaffFormLocations(db)
    expect(calls.table).toBe('locations')
    expect(calls.select).toBe(STAFF_FORM_LOCATION_SELECT)
    expect(STAFF_FORM_LOCATION_SELECT).toBe([...CLIENT_LOCATION_COLUMNS, 'settings', 'sensibo_api_key', 'thinq_pat', 'thinq_client_id'].join(', '))
    expect(STAFF_FORM_LOCATION_SELECT).not.toContain('*')
    expect(calls.filters).toEqual([['active', true], ['is_host_anchor', false]])
    expect(calls.order).toBe('name')
  })

  it('each studio is the identity columns + unifi_configured + ac_configured, and nothing else', async () => {
    const { db } = makeDb({ data: [row(A, 'Alpha', { unifi: UNIFI_OK })], error: null })
    const { locations, error } = await loadStaffFormLocations(db)
    expect(error).toBeNull()
    expect(Object.keys(locations[0]).sort()).toEqual([...CLIENT_LOCATION_COLUMNS, 'unifi_configured', 'ac_configured'].sort())
    expect(locations[0]).toMatchObject({ id: A, name: 'Alpha', slug: 'alpha', features: { pipeline: true } })
  })

  it('no test phone, no setting and no credential reaches the result', async () => {
    const { db } = makeDb({
      data: [row(A, 'Alpha', {
        unifi: UNIFI_OK,
        customer_agent: { enabled: true, test_phones: ['+353000000000'] },
        glofox: { branch_id: 'b1', api_key: 'SYNTH-GK' },
        wati: { api_key: 'SYNTH-WATI' },
      })],
      error: null,
    })
    const { locations } = await loadStaffFormLocations(db)
    const json = JSON.stringify(locations)
    expect(json).not.toMatch(/SYNTH-|\+353000000000|test_phones|customer_agent|settings/)
  })

  it('unifi_configured follows the save path\'s rule (getLocationUnifiConfig)', async () => {
    const { db } = makeDb({
      data: [
        row(A, 'Alpha', { unifi: UNIFI_OK }),
        row(B, 'Bravo', { unifi: { ...UNIFI_OK, manager_policy_id: '' } }),
        row(C, 'Charlie', { unifi: { ...UNIFI_OK, api_token: '   ' } }),
      ],
      error: null,
    })
    const { locations } = await loadStaffFormLocations(db)
    expect(locations.map((l) => [l.name, l.unifi_configured])).toEqual([['Alpha', true], ['Bravo', false], ['Charlie', false]])
  })

  it('a studio configured only in the registry counts (one batched overlay for UniFi and AC)', async () => {
    overlayConnectionsMany.mockImplementationOnce(async (_db, rows) =>
      rows.map((r) => (r.id === B ? { ...r, settings: { ...r.settings, unifi: UNIFI_OK } } : r)))
    const { db } = makeDb({ data: [row(A, 'Alpha'), row(B, 'Bravo')], error: null })
    const { locations } = await loadStaffFormLocations(db)
    expect(overlayConnectionsMany).toHaveBeenCalledTimes(1)
    expect(overlayConnectionsMany.mock.calls[0][2]).toEqual(['unifi', 'sensibo', 'thinq'])
    expect(locations.map((l) => l.unifi_configured)).toEqual([false, true])
    expect(JSON.stringify(locations)).not.toContain('SYNTH-UT')
  })

  it('a failed read is logged (code only) and yields no studios, as the page always rendered it', async () => {
    const { db } = makeDb({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
    const { locations, error } = await loadStaffFormLocations(db)
    expect(locations).toEqual([])
    expect(error).toEqual({ code: '57014' })
    expect(logError).toHaveBeenCalledWith('staff-form-locations', expect.stringMatching(/locations read failed/), { code: '57014' })
    expect(overlayConnectionsMany).not.toHaveBeenCalled()
  })

  // Review N2: getLocationUnifiConfig calls .trim() on each field, so a
  // non-string one (a hand-edited settings blob, a registry config) threw and
  // 500'd both staff pages. One bad studio now reads "not configured" and the
  // rest of the list is untouched.
  it('a malformed UniFi config is "not configured" for that studio only, logged by id and code', async () => {
    const { db } = makeDb({
      data: [
        row(A, 'Alpha', { unifi: { ...UNIFI_OK, host: 42 } }),
        row(B, 'Bravo', { unifi: UNIFI_OK }),
        row(C, 'Charlie', { unifi: { ...UNIFI_OK, api_token: { nested: 'SYNTH-UT' } } }),
      ],
      error: null,
    })
    const { locations, error } = await loadStaffFormLocations(db)
    expect(error).toBeNull()
    expect(locations.map((l) => [l.name, l.unifi_configured])).toEqual([['Alpha', false], ['Bravo', true], ['Charlie', false]])
    expect(logWarn).toHaveBeenCalledTimes(2)
    expect(logWarn).toHaveBeenCalledWith('staff-form-locations', expect.stringMatching(/unifi/i), { locationId: A, code: 'TypeError' })
    expect(logWarn).toHaveBeenCalledWith('staff-form-locations', expect.stringMatching(/unifi/i), { locationId: C, code: 'TypeError' })
    expect(JSON.stringify(logWarn.mock.calls)).not.toContain('SYNTH-')
  })

  it('no rows is no studios, not an error', async () => {
    const { db } = makeDb({ data: [], error: null })
    expect(await loadStaffFormLocations(db)).toEqual({ locations: [], error: null })
  })

  // ACALLOWLISTGATE.1 — the AC allowlist picker's gate: AC credentials, not UniFi.
  it('ac_configured follows the AC credential rule, independently of UniFi', async () => {
    const plain = (id, name, cols = {}, settings = {}) => ({ ...row(id, name, settings), sensibo_api_key: null, thinq_pat: null, thinq_client_id: null, ...cols })
    const { db } = makeDb({
      data: [
        plain(A, 'Alpha', { sensibo_api_key: 'SYNTH-S' }),                        // AC, no UniFi
        plain(B, 'Bravo', {}, { unifi: UNIFI_OK }),                                // UniFi, no AC
        plain(C, 'Charlie', { thinq_pat: 'SYNTH-T' }),                             // ThinQ without client id
      ],
      error: null,
    })
    const { locations } = await loadStaffFormLocations(db)
    expect(locations.map((l) => [l.name, l.unifi_configured, l.ac_configured])).toEqual([
      ['Alpha', false, true],
      ['Bravo', true, false],
      ['Charlie', false, false],
    ])
    expect(JSON.stringify(locations)).not.toContain('SYNTH-')
  })

  it('a studio with AC only in the registry counts', async () => {
    overlayConnectionsMany.mockImplementationOnce(async (_db, rows) =>
      rows.map((r) => (r.id === B ? { ...r, sensibo_api_key: 'SYNTH-S-REG' } : r)))
    const { db } = makeDb({ data: [{ ...row(A, 'Alpha'), sensibo_api_key: null }, { ...row(B, 'Bravo'), sensibo_api_key: null }], error: null })
    const { locations } = await loadStaffFormLocations(db)
    expect(locations.map((l) => l.ac_configured)).toEqual([false, true])
    expect(JSON.stringify(locations)).not.toContain('SYNTH-')
  })
})

describe('StaffForm reads no location settings (STAFFFORMSETTINGS.1 D4)', () => {
  it('names .settings nowhere in code', () => {
    const dir = path.resolve(import.meta.dirname, '../components')
    // The form and every group it is split into.
    const groups = readdirSync(path.join(dir, 'staff-form')).filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f))
    expect(groups).toContain('StudiosSection.jsx')
    // Comments blanked by the TypeScript parser's ranges, never a regex (GUARDSTRIP.1).
    const code = ['StaffForm.jsx', ...groups.map((f) => `staff-form/${f}`)]
      .map((f) => stripComments(readFileSync(path.join(dir, f), 'utf8'))).join('\n')
    expect(code).not.toMatch(/\.settings\b/)
    expect(code).toMatch(/unifi_configured/)
  })
})

// CLAUDE.md: a column named in a .select() is a claim about the schema, and no
// mock checks it. check:select-columns skips this one (it reaches .select()
// through a constant), so resolve it against the same migration replay.
describe('STAFF_FORM_LOCATION_SELECT names only real columns (the check:select-columns replay)', () => {
  it('every column exists on locations', () => {
    const { schema } = collectSchema('supabase/migrations')
    const refs = parseSelect(STAFF_FORM_LOCATION_SELECT, 'locations', schema)
    expect(refs.filter((r) => !schema.get(r.table)?.has(r.column))).toEqual([])
    // The replay really read the list (a floor that read nothing proves nothing).
    for (const column of ['features', 'settings', 'is_host_anchor', 'sensibo_api_key', 'thinq_pat', 'thinq_client_id']) {
      expect(refs).toContainEqual({ table: 'locations', column })
    }
  }, SCAN_TIMEOUT_MS)
})
