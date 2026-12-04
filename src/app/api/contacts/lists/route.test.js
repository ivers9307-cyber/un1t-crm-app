// AUDLISTS.1 — /api/contacts/lists and /api/contacts/lists/[id].
import { describe, it, expect, vi, beforeEach } from 'vitest'

const STILLORGAN = 'a0000000-0000-0000-0000-000000000001'
const HATCH = '28c78d6b-f7b3-4edf-8c7c-840bd047b3f4'
const OTHER = '9e069256-d7cb-45e7-891c-e573bd7e86b8'
const LIST = '11111111-1111-4111-8111-111111111111'

let user
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: vi.fn(async () => user),
}))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: () => ({ marker: 'db' }) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/contact-lists', async (importOriginal) => ({
  ...(await importOriginal()),
  listContactLists: vi.fn(),
  createContactList: vi.fn(),
  audienceContactIds: vi.fn(),
  contactIdsAtStudio: vi.fn(),
  loadContactList: vi.fn(),
  deleteContactList: vi.fn(),
}))

import { GET, POST } from './route.js'
import { DELETE } from './[id]/route.js'
import {
  listContactLists, createContactList, audienceContactIds, contactIdsAtStudio, loadContactList, deleteContactList, ContactListError,
} from '@/lib/contact-lists'

const owner = (...ids) => ({ id: 'u1', role: 'owner', activeLocation: { id: ids[0] }, locations: ids.map((id) => ({ id, role: 'owner' })) })
const post = (body) => POST(new Request('http://localhost/api/contacts/lists', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
const FILTER = { logic: 'and', filters: [{ field: 'campaign_sent', op: 'eq', value: LIST }] }

beforeEach(() => {
  vi.clearAllMocks()
  user = owner(STILLORGAN, HATCH)
})

describe('GET /api/contacts/lists', () => {
  it('lists the active studio\'s lists with their sizes, and nothing but the listed fields', async () => {
    listContactLists.mockResolvedValue([{ id: LIST, name: 'Sale buyers', description: null, source: 'audience', created_via: 'mcp', created_by: 'u9', created_at: 't', location_id: STILLORGAN, people: 12 }])
    const res = await GET(new Request('http://localhost/api/contacts/lists'))
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual([{ id: LIST, name: 'Sale buyers', description: null, source: 'audience', created_via: 'mcp', created_at: 't', people: 12 }])
    expect(listContactLists).toHaveBeenCalledWith(expect.anything(), STILLORGAN)
  })

  it('refuses a studio the caller is not at, before reading anything', async () => {
    const res = await GET(new Request(`http://localhost/api/contacts/lists?location_id=${OTHER}`))
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(listContactLists).not.toHaveBeenCalled()
  })
})

describe('POST /api/contacts/lists', () => {
  it('saves everyone a filter matches, marked as made on the web by this person', async () => {
    audienceContactIds.mockResolvedValue(['c1', 'c2'])
    createContactList.mockResolvedValue({ id: LIST, name: 'Sale buyers', people: 2 })
    const res = await post({ name: 'Sale buyers', location_id: HATCH, audience_filter: FILTER })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ id: LIST, name: 'Sale buyers', people: 2 })
    expect(audienceContactIds).toHaveBeenCalledWith(expect.anything(), { filter: FILTER, locationId: HATCH })
    expect(createContactList).toHaveBeenCalledWith(expect.anything(), {
      locationId: HATCH, name: 'Sale buyers', description: null, source: 'audience', createdVia: 'web', createdBy: 'u1', contactIds: ['c1', 'c2'],
    })
  })

  it('saves chosen people only after keeping those at the studio', async () => {
    contactIdsAtStudio.mockResolvedValue(['11111111-1111-4111-8111-11111111aaaa'])
    createContactList.mockResolvedValue({ id: LIST, name: 'Picked', people: 1 })
    const ids = ['11111111-1111-4111-8111-11111111aaaa', '11111111-1111-4111-8111-11111111bbbb']
    const res = await post({ name: 'Picked', contact_ids: ids })
    expect(res.status).toBe(200)
    expect(contactIdsAtStudio).toHaveBeenCalledWith(expect.anything(), STILLORGAN, ids)
    expect(createContactList.mock.calls[0][1]).toMatchObject({ source: 'people', contactIds: ['11111111-1111-4111-8111-11111111aaaa'] })
  })

  it('never saves "everyone": an empty filter, or neither / both sources, is a 400', async () => {
    expect((await post({ name: 'All', audience_filter: { logic: 'and', filters: [] } })).status).toBe(400)
    expect((await post({ name: 'None' })).status).toBe(400)
    expect((await post({ name: 'Both', audience_filter: FILTER, contact_ids: ['11111111-1111-4111-8111-11111111aaaa'] })).status).toBe(400)
    expect(createContactList).not.toHaveBeenCalled()
  })

  it('refuses a filter that cannot be run, a taken name and another studio', async () => {
    expect((await post({ name: 'Bad', audience_filter: { logic: 'and', filters: [{ field: 'current_member', op: 'eq', value: 'everywhere' }] } })).status).toBe(400)
    audienceContactIds.mockResolvedValue(['c1'])
    createContactList.mockRejectedValue(new ContactListError('conflict', 'A list with this name already exists at this studio.'))
    expect((await post({ name: 'Taken', audience_filter: FILTER })).status).toBe(409)
    createContactList.mockClear()
    expect((await post({ name: 'Elsewhere', location_id: OTHER, audience_filter: FILTER })).status).toBeGreaterThanOrEqual(400)
    expect(createContactList).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/contacts/lists/[id]', () => {
  const del = (id) => DELETE(new Request(`http://localhost/api/contacts/lists/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) })

  it('deletes a list found at one of the caller\'s own studios', async () => {
    loadContactList.mockImplementation(async (_db, loc) => (loc === HATCH ? { id: LIST, name: 'Old' } : null))
    deleteContactList.mockResolvedValue({ id: LIST, name: 'Old' })
    const res = await del(LIST)
    expect(res.status).toBe(200)
    expect(deleteContactList).toHaveBeenCalledWith(expect.anything(), HATCH, LIST)
  })

  it('answers 404, never 403, for a list at a studio the caller is not at, and for a malformed id', async () => {
    loadContactList.mockResolvedValue(null)
    expect((await del(LIST)).status).toBe(404)
    expect(loadContactList.mock.calls.map((c) => c[1]).sort()).toEqual([HATCH, STILLORGAN].sort())
    expect((await del('not-a-uuid')).status).toBe(404)
    expect(deleteContactList).not.toHaveBeenCalled()
  })

  it('answers 409 with the reason while something still uses the list', async () => {
    loadContactList.mockResolvedValue({ id: LIST, name: 'Old' })
    deleteContactList.mockRejectedValue(new ContactListError('in_use', 'This list is still used by the segment "Not buyers". Remove it from there first.'))
    const res = await del(LIST)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/Not buyers/)
  })
})
