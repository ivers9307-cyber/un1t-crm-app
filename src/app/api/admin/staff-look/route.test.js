import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeFakeDb } from '@/lib/api-auth.test-helpers.js'

let db
let tables
let currentUser
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn(async () => currentUser) }))

import { PUT } from './route.js'

const ORG = 'a0000000-0000-4000-8000-0000000000a1'
const OTHER_ORG = 'a0000000-0000-4000-8000-0000000000a2'
const STAFF = 'b0000000-0000-4000-8000-0000000000b1'
const AGENT = 'b0000000-0000-4000-8000-0000000000b2'
const person = (id, more = {}) => ({ id, staff_look: null, deleted_at: null, is_service_account: false, ...more })
const put = (body) => PUT(new Request('http://localhost/api/admin/staff-look', {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), {})

beforeEach(() => {
  tables = {
    profiles: [person('u-master'), person('u-other'), person(STAFF), person(AGENT, { is_service_account: true })],
    organizations: [{ id: ORG, staff_look: 'classic' }, { id: OTHER_ORG, staff_look: 'classic' }],
  }
  db = makeFakeDb(tables)
  currentUser = { id: 'u-master', profileRole: 'master', isMaster: true }
})

describe('PUT /api/admin/staff-look', () => {
  it('sets only the caller\'s own look, and null clears it', async () => {
    expect((await put({ scope: 'me', look: 'green' })).status).toBe(200)
    expect(tables.profiles.map((p) => p.staff_look)).toEqual(['green', null, null, null])
    expect((await put({ scope: 'me', look: null })).status).toBe(200)
    expect(tables.profiles[0].staff_look).toBe(null)
  })
  it('sets one named person, and null gives them their company look again', async () => {
    expect((await put({ scope: 'person', profileId: STAFF, look: 'green' })).status).toBe(200)
    expect(tables.profiles.map((p) => p.staff_look)).toEqual([null, null, 'green', null])
    expect((await put({ scope: 'person', profileId: STAFF, look: null })).status).toBe(200)
    expect(tables.profiles[2].staff_look).toBe(null)
  })
  it('never sets a studio agent or a person nobody has heard of', async () => {
    expect((await put({ scope: 'person', profileId: AGENT, look: 'green' })).status).toBe(404)
    expect((await put({ scope: 'person', profileId: OTHER_ORG, look: 'green' })).status).toBe(404)
    expect(tables.profiles.every((p) => p.staff_look === null)).toBe(true)
  })
  it('sets one organisation and leaves the others', async () => {
    expect((await put({ scope: 'organization', organizationId: ORG, look: 'green' })).status).toBe(200)
    expect(tables.organizations.map((o) => o.staff_look)).toEqual(['green', 'classic'])
  })
  it('refuses anyone but a master, and a master viewing as someone', async () => {
    currentUser = { id: 'u-other', profileRole: 'owner', role: 'owner' }
    expect((await put({ scope: 'organization', organizationId: ORG, look: 'green' })).status).toBe(403)
    expect((await put({ scope: 'person', profileId: STAFF, look: 'green' })).status).toBe(403)
    currentUser = { id: 'u-other', profileRole: 'master', impersonatingFrom: { id: 'u-master' } }
    expect((await put({ scope: 'me', look: 'green' })).status).toBe(403)
    expect(tables.profiles.every((p) => p.staff_look === null)).toBe(true)
  })
  it('refuses an unknown look and an organisation without a look', async () => {
    expect((await put({ scope: 'me', look: 'blue' })).status).toBe(400)
    expect((await put({ scope: 'organization', organizationId: ORG, look: null })).status).toBe(400)
  })
})
