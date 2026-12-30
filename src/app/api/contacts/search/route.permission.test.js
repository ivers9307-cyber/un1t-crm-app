// POST /api/contacts/search runs on the service role, so membership of the
// studio is not enough: the studio's contact list is for a caller who holds
// Contacts AT THAT STUDIO (the rule the /contacts page and the database's own
// contacts policy apply). Two screens offer a contact picker to people who may
// not hold it, the send composer (WhatsApp) and Linked accounts (contact
// linking): they get the picker and no more. Everyone else is refused.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B, ORG } from '../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { POST } = await import('./route.js')

const C1 = 'cccccccc-0000-4000-8000-000000000001'
const C2 = 'cccccccc-0000-4000-8000-000000000002'
const C3 = 'cccccccc-0000-4000-8000-000000000003'
const allOff = { contacts: false, email: false, whatsapp: false, contact_linking: false, mobile: { contacts: false, whatsapp: false } }
const staff = (permissions, extra = {}) => person({ [LOC_A]: { role: 'staff', permissions }, ...extra }, LOC_A)

const row = (id, studio, n) => ({
  id, studio_location_id: studio, location_id: studio, is_primary_contact: true, studio_is_crossover: false,
  name: `Pat Example ${n}`, first_name: 'Pat', last_name: `Example ${n}`, email: `pat${n}@example.test`, phone: `+35387000000${n}`,
  lead_source: 'website', pipeline_stage_slug: 'lead', studio_stage_slug: 'lead', glofox_membership_status: 'member',
  created_at: `2026-11-0${n}T00:00:00Z`,
})

let db
const search = (body) => POST(new Request('http://localhost/api/contacts/search', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}))
const EMPTY = { logic: 'and', filters: [] }

beforeEach(() => {
  vi.clearAllMocks()
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC_A, organization_id: ORG, name: 'Studio A' }, { id: LOC_B, organization_id: ORG, name: 'Studio B' }],
      studio_contacts: [row(C1, LOC_A, 1), row(C2, LOC_A, 2), row(C3, LOC_B, 3)],
    },
  })
  createServerClient.mockImplementation(() => db)
})

describe('POST /api/contacts/search — who may read a studio\'s contacts', () => {
  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await search({ filter: EMPTY, location_id: LOC_A })).status).toBe(401)
  })

  it('a member with Contacts, WhatsApp and contact linking all off is refused, and reads nothing', async () => {
    getCurrentUser.mockResolvedValue(staff(allOff))
    for (const body of [{ filter: EMPTY, location_id: LOC_A }, { search: 'pat', location_id: LOC_A, limit: 20, filter: EMPTY }, {}]) {
      const res = await search(body)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
    }
    expect(db.calls.filter((c) => c.table === 'studio_contacts')).toHaveLength(0)
  })

  it('a member who holds Contacts lists the studio as before, with the total', async () => {
    getCurrentUser.mockResolvedValue(staff({ contacts: true }))
    const res = await search({ filter: EMPTY, location_id: LOC_A })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contacts.map((c) => c.id).sort()).toEqual([C1, C2])
    expect(body.count).toBe(2)
    expect(body.contacts[0]).toMatchObject({ email: expect.any(String), phone: expect.any(String), lead_source: 'website', studio_stage_slug: 'lead' })
  })

  it('Contacts is judged at the studio asked for, not the active one', async () => {
    getCurrentUser.mockResolvedValue(staff({ contacts: true }, { [LOC_B]: { role: 'staff', permissions: allOff } }))
    expect((await search({ filter: EMPTY, location_id: LOC_B })).status).toBe(403)
    expect((await search({ filter: EMPTY, location_id: LOC_A })).status).toBe(200)
  })

  describe.each([
    ['WhatsApp (the send composer\'s people-picker)', { ...allOff, whatsapp: true }],
    ['contact linking (the Linked accounts search)', { ...allOff, contact_linking: true }],
  ])('without Contacts, a holder of %s', (_label, permissions) => {
    beforeEach(() => getCurrentUser.mockResolvedValue(staff(permissions)))

    it('gets the picker\'s rows for a typed search: its columns only, one short page, no total', async () => {
      const res = await search({ search: 'pat', location_id: LOC_A, limit: 500, offset: 1, primary_only: true, filter: EMPTY })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.contacts.map((c) => c.id).sort()).toEqual([C1, C2])
      for (const c of body.contacts) {
        expect(Object.keys(c).sort()).toEqual(['email', 'glofox_membership_status', 'id', 'name', 'phone'])
      }
      expect(body).toMatchObject({ count: 2, limit: 20, offset: 0, crossoverContext: {}, listFlags: {} })
    })

    it('is refused the list itself: no typed search, or an audience filter', async () => {
      expect((await search({ filter: EMPTY, location_id: LOC_A })).status).toBe(403)
      expect((await search({ search: 'p', location_id: LOC_A, filter: EMPTY })).status).toBe(403)
      expect((await search({
        search: 'pat', location_id: LOC_A, filter: { logic: 'and', filters: [{ field: 'email', op: 'contains', value: 'pat1@' }] },
      })).status).toBe(403)
      expect(db.calls.filter((c) => c.table === 'studio_contacts')).toHaveLength(0)
    })
  })
})
