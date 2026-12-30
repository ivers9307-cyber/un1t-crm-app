// ROLEDEFAULTS.1 — migration 944 against the REAL files: 690, 691, 699, then
// 944, compared with the real JS resolver on today's defaults.
// The two studio ids are the ones the migration names; people are fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asUser } from './helpers/member-write-sweep.js'
import { bootProd, mig, signedOut } from './helpers/contacts-resolvers-699-fixture.js'
import { hasPermissionForLocation, hasMobilePermissionForLocation } from '../src/lib/permissions.js'
import { mergeTemplates } from '../shared/permissions.js'

const MIG_944 = mig('944_role_defaults_follow_the_studios.sql')
const TEST_STUDIO = '9e069256-d7cb-45e7-891c-e573bd7e86b8'
const STILLORGAN = 'a0000000-0000-0000-0000-000000000001'
const PLAIN = 'e1000000-0000-0000-0000-000000000001'
const TEMPLATED = 'e1000000-0000-0000-0000-000000000002'
const LOCS = [TEST_STUDIO, STILLORGAN, PLAIN, TEMPLATED]
const ROLES = ['owner', 'manager', 'head_coach', 'staff', 'reception']
const KEYS = ['pipeline', 'tasks', 'bookings', 'whatsapp']
const OVERRIDES = [{}, { contacts: true }, { contacts: false, mobile: { contacts: false, whatsapp: true } }]
const person = (n) => `e2000000-0000-0000-0000-${String(n).padStart(12, '0')}`

let db
const people = []
const idsOf = async (p, key) => {
  const fn = key === 'contacts' ? 'private.auth_contact_read_location_ids()' : `private.auth_mobile_can_location_ids('${key}')`
  const [row] = await asUser(db, p.id, `SELECT coalesce(${fn}, '{}') AS ids`)
  return new Set(row.ids)
}
const templates = async () => (await db.query('SELECT location_id, role, employment_type, permissions FROM public.location_role_permissions ORDER BY 1, 2, 3')).rows
const reach = async () => {
  const out = new Map()
  for (const p of people) for (const key of ['contacts', ...KEYS]) {
    const ids = await idsOf(p, key)
    for (const l of LOCS) out.set(`${p.role}/${p.emp}/${p.o}/${key}/${l}`, ids.has(l))
  }
  return out
}
let before
let after
beforeAll(async () => {
  db = await bootProd({ migrate: [mig('699_org_admins_in_resolvers_uid_resolver_closed.sql')] })
  await signedOut(db)
  await db.query('ALTER TABLE public.location_role_permissions ADD COLUMN IF NOT EXISTS updated_at timestamptz')
  for (const id of LOCS) await db.query('INSERT INTO public.locations (id, active) VALUES ($1, true) ON CONFLICT (id) DO NOTHING', [id])
  const tpl = (l, role, emp, p) => db.query('INSERT INTO public.location_role_permissions (location_id, role, employment_type, permissions) VALUES ($1, $2, $3, $4::jsonb)', [l, role, emp, JSON.stringify(p)])
  // The studio had already said no to Pipeline, and yes to Bookings on the phone.
  await tpl(STILLORGAN, 'staff', 'fte', { pipeline: false, races: false, mobile: { bookings: true } })
  await tpl(STILLORGAN, 'staff', 'contractor', { contacts: false, mobile: { contacts: false } })
  await tpl(TEMPLATED, 'staff', 'all', { contacts: true })
  await tpl(TEMPLATED, 'head_coach', 'all', { mobile: { whatsapp: true } })
  let n = 0
  for (const role of ROLES) for (const emp of ['fte', 'contractor']) for (const [o, permissions] of OVERRIDES.entries()) {
    const p = { id: person(++n), role, emp, o, permissions }
    people.push(p)
    await db.query('INSERT INTO public.profiles (id, role, employment_type, active) VALUES ($1, $2, $3, true)', [p.id, 'staff', emp])
    for (const l of LOCS) await db.query('INSERT INTO public.profile_locations (profile_id, location_id, role, permissions) VALUES ($1, $2, $3, $4::jsonb)', [p.id, l, role, JSON.stringify(permissions)])
  }
  before = await reach()
  await signedOut(db)
  await db['exec'](MIG_944)
  after = await reach()
}, 180_000)
afterAll(async () => { await db?.close() })

describe('migration 944', () => {
  it('agrees with the real resolver for every role, studio, override and key', async () => {
    const rows = await templates()
    const wrong = []
    for (const p of people) for (const l of LOCS) {
      const at = (e) => rows.find((r) => r.location_id === l && r.role === p.role && r.employment_type === e)?.permissions || null
      const user = {
        role: 'staff', locations: [{ id: l, features: {} }],
        assignmentsByLocation: { [l]: { role: p.role, permissions: p.permissions } },
        roleTemplatesByLocation: { [l]: mergeTemplates(at('all'), at(p.emp)) },
      }
      for (const key of ['contacts', ...KEYS]) {
        const js = key === 'contacts'
          ? hasPermissionForLocation(user, l, key) || hasMobilePermissionForLocation(user, l, key)
          : hasMobilePermissionForLocation(user, l, key)
        if (after.get(`${p.role}/${p.emp}/${p.o}/${key}/${l}`) !== js) wrong.push({ role: p.role, emp: p.emp, o: p.o, key, l, js })
      }
    }
    expect(wrong).toEqual([])
  })

  it('takes away only a coach\'s Contacts and a head coach\'s phone WhatsApp, and only where nothing was set', () => {
    const lost = [...before].filter(([k, v]) => v && !after.get(k)).map(([k]) => k)
    expect(lost.length).toBeGreaterThan(0)
    for (const k of lost) expect(k).toMatch(/^(staff\/\w+\/\d\/contacts|head_coach\/\w+\/\d\/whatsapp)\//)
    // the Test Studio's coaches and Stillorgan's full-time ones keep Contacts
    expect(lost.filter((k) => k.startsWith('staff/') && k.endsWith(TEST_STUDIO))).toEqual([])
    expect(lost.filter((k) => k.startsWith('staff/fte/') && k.endsWith(STILLORGAN))).toEqual([])
    expect(lost.filter((k) => k.endsWith(TEMPLATED))).toEqual([])
    expect([...after].filter(([k, v]) => v && !before.get(k))).toEqual([])
  })

  it('writes down what two roles have, and a choice the studio already made wins', async () => {
    const rows = await templates()
    const row = (l, e) => rows.find((r) => r.location_id === l && r.role === 'staff' && r.employment_type === e)?.permissions
    expect(row(STILLORGAN, 'fte')).toEqual({
      contacts: true, pipeline: false, activities: true, events: true, races: false, bookings: true,
      mobile: { contacts: true, bookings: true },
    })
    expect(row(STILLORGAN, 'contractor')).toEqual({ contacts: false, mobile: { contacts: false } })
    expect(row(TEST_STUDIO, 'all')).toMatchObject({ contacts: true, bookings: true, mobile: { contacts: true } })
    expect(row(PLAIN, 'all')).toBeUndefined()
  })

  it('running it twice changes nothing more', async () => {
    const once = await templates()
    await signedOut(db)
    await db['exec'](MIG_944)
    expect(await templates()).toEqual(once)
    expect(await reach()).toEqual(after)
  })
})
