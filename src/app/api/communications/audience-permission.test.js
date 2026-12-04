// POST /api/communications/audience-preview and /audience-count list and
// count a studio's contacts on the service role, so membership of the studio
// is not enough. Each asks for the permission of the screen that owns the
// audience, judged AT THE STUDIO IN THE REQUEST: WhatsApp for a WhatsApp
// audience, Email for an email one, and Email or WhatsApp for the
// channel-less match the sequence builder shows. Through the real withAuth
// wrapper, the real permission resolver and the real filter.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B, LOC_OTHER, ORG } from '../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))
// The channel branches' own counting is their own tests'; here only the gate.
vi.mock('@/lib/whatsapp', () => ({ computeWhatsAppReachabilitySummary: vi.fn(async () => ({ matched: 2, reachable: 1, excluded: {} })) }))
vi.mock('@/lib/email-audience-counts', () => ({ emailAudienceCounts: vi.fn(async () => ({ matched: 2, eligible: 1, excluded: { suppressed: 0 } })) }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { POST: previewRoute } = await import('./audience-preview/route.js')
const { POST: countRoute } = await import('./audience-count/route.js')

const C1 = 'cccccccc-0000-4000-8000-000000000001'
const C2 = 'cccccccc-0000-4000-8000-000000000002'
const off = { contacts: false, email: false, whatsapp: false }
const staff = (permissions, extra = {}) => person({ [LOC_A]: { role: 'staff', permissions }, ...extra }, LOC_A)

const contact = (id, n) => ({
  id, studio_location_id: LOC_A, location_id: LOC_A, name: `Pat Example ${n}`, first_name: 'Pat', last_name: `Example ${n}`,
  email: `pat${n}@example.test`, phone: `+35387000000${n}`, wa_phone: null, studio_stage_slug: 'lead',
})

let db
const post = (route, path, body) => route(new Request(`http://localhost/api/communications/${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}))
const preview = (body) => post(previewRoute, 'audience-preview', body)
const count = (body) => post(countRoute, 'audience-count', body)
const pinned = (value) => ({ logic: 'and', filters: [{ field: 'id', op: 'in', value: [C1] }, { field: 'email', op: 'contains', value }] })
const contactReads = () => db.calls.filter((c) => c.table === 'studio_contacts').length

beforeEach(() => {
  vi.clearAllMocks()
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC_A, organization_id: ORG, name: 'Studio A' }, { id: LOC_B, organization_id: ORG, name: 'Studio B' }],
      studio_contacts: [contact(C1, 1), contact(C2, 2)],
    },
  })
  createServerClient.mockReturnValue(db)
})

describe('audience preview and count — the permission of the screen that owns the audience', () => {
  it('a member with Contacts, Email and WhatsApp all off is refused, and nothing is read', async () => {
    getCurrentUser.mockResolvedValue(staff(off))
    for (const body of [{ location_id: LOC_A }, { location_id: LOC_A, audience_filter: pinned('pat1@') }, { location_id: LOC_A, channel: 'whatsapp' }, { location_id: LOC_A, channel: 'email' }]) {
      for (const res of [await preview(body), await count(body)]) {
        expect(res.status).toBe(403)
        expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
      }
    }
    expect(contactReads()).toBe(0)
  })

  it('Contacts alone does not open them: no screen that holds only Contacts asks', async () => {
    getCurrentUser.mockResolvedValue(staff({ ...off, contacts: true }))
    expect((await preview({ location_id: LOC_A })).status).toBe(403)
    expect((await count({ location_id: LOC_A })).status).toBe(403)
    expect(contactReads()).toBe(0)
  })

  it.each([['WhatsApp', { ...off, whatsapp: true }], ['Email', { ...off, email: true }]])(
    'a holder of %s gets the channel-less match (the sequence builder)', async (_label, permissions) => {
      getCurrentUser.mockResolvedValue(staff(permissions))
      const shown = await preview({ location_id: LOC_A })
      expect(shown.status).toBe(200)
      const body = await shown.json()
      expect(body.data.rows.map((r) => r.id)).toEqual([C1, C2])
      expect(body.data.total).toBe(2)
      const counted = await count({ location_id: LOC_A, audience_filter: pinned('pat1@') })
      expect(counted.status).toBe(200)
      expect(await counted.json()).toEqual({ success: true, count: 1 })
    },
  )

  it('a channel is asked for with that channel\'s own permission', async () => {
    getCurrentUser.mockResolvedValue(staff({ ...off, whatsapp: true }))
    expect((await count({ location_id: LOC_A, channel: 'whatsapp' })).status).toBe(200)
    expect((await count({ location_id: LOC_A, channel: 'email' })).status).toBe(403)
    expect((await preview({ location_id: LOC_A, channel: 'email' })).status).toBe(403)

    getCurrentUser.mockResolvedValue(staff({ ...off, email: true }))
    expect((await count({ location_id: LOC_A, channel: 'email' })).status).toBe(200)
    expect((await count({ location_id: LOC_A, channel: 'whatsapp' })).status).toBe(403)
    expect((await preview({ location_id: LOC_A, channel: 'whatsapp' })).status).toBe(403)
  })

  it('the permission is judged at the studio in the request, not the active one', async () => {
    getCurrentUser.mockResolvedValue(staff({ ...off, whatsapp: true, email: true }, { [LOC_B]: { role: 'staff', permissions: off } }))
    expect((await preview({ location_id: LOC_B })).status).toBe(403)
    expect((await count({ location_id: LOC_B })).status).toBe(403)
    expect((await preview({ location_id: LOC_A })).status).toBe(200)
  })

  it('a studio the caller is not in answers as before (404 preview, 403 count)', async () => {
    getCurrentUser.mockResolvedValue(staff({ ...off, whatsapp: true }))
    expect((await preview({ location_id: LOC_OTHER })).status).toBe(404)
    expect((await count({ location_id: LOC_OTHER })).status).toBe(403)
  })
})
