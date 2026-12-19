// UN1THARD.8 — the phone directory lists the studio's crossovers (a member of
// another studio with a membership or un1t.online client row here), as the
// web contacts list does. The ids come from a route; the rows from RLS.
//
// `./api` and `./supabase` are mocked BEFORE import: they pull the
// React-Native runtime, which must never load under vitest's Node environment.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { from: vi.fn() } }))
vi.mock('./pipeline-api', () => ({ listActivitiesForContact: vi.fn(), listNotesForContact: vi.fn() }))

import { api } from './api'
import { supabase } from './supabase'
import {
  searchContacts, crossoverIdsFor, _resetCrossoverCache, MOBILE_CONTACT_SEARCH_PATH,
  contactCreateAccess, createContact, updateContact, listLeadSources,
} from './contacts-api'

const HATCH = 'a0000000-0000-0000-0000-000000000002'
const C1 = '11111111-1111-1111-1111-111111111111'
const C2 = '22222222-2222-2222-2222-222222222222'

let calls
function queryDouble(result = { data: [{ id: C1 }], error: null }) {
  calls = []
  const q = {}
  for (const m of ['select', 'eq', 'or', 'order', 'limit']) {
    q[m] = (...args) => { calls.push([m, ...args]); return m === 'limit' ? Promise.resolve(result) : q }
  }
  return q
}

beforeEach(() => {
  vi.clearAllMocks()
  _resetCrossoverCache()
  supabase.from.mockImplementation(() => queryDouble())
})

// ORGCONTACTS.5 (final review I4) — the directory search is served by
// GET /api/mobile/contacts/search (public.studio_contacts at the studio, no
// id cap); the RLS read with the capped crossover ids is the fallback when the
// route fails or refuses.
describe('searchContacts — the server search (ORGCONTACTS.5)', () => {
  it('returns the route\'s rows and reads nothing itself; the term and limit travel in the query, the studio in the header', async () => {
    api.mockResolvedValue({ success: true, data: { contacts: [{ id: C1 }, { id: C2 }] } })
    const r = await searchContacts({ locationId: HATCH, query: 'ann o', limit: 25 })
    // canCreate: this answer carries no `can_create` (a server from before MOBILE-CONTACTS.1).
    expect(r).toEqual({ success: true, data: [{ id: C1 }, { id: C2 }], canCreate: false })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith(`${MOBILE_CONTACT_SEARCH_PATH}?q=ann%20o&limit=25`, { locationId: HATCH })
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it('falls back to its own RLS read (own contacts + the capped crossover ids) when the route fails or refuses', async () => {
    for (const answer of [{ success: false, transport: true, error: 'Network error' }, { success: false, error: 'Forbidden' }, { success: true, data: {} }]) {
      _resetCrossoverCache()
      api.mockImplementation(async (path) => (path.startsWith(MOBILE_CONTACT_SEARCH_PATH) ? answer : { success: true, data: { ids: [C2] } }))
      const r = await searchContacts({ locationId: HATCH, query: 'ann' })
      expect(r).toEqual({ success: true, data: [{ id: C1 }], canCreate: false })
      expect(calls).toContainEqual(['or', `location_id.eq.${HATCH},id.in.(${C2})`])
    }
  })
})

// MOBILE-CONTACTS.1 — the phone adds and edits contacts through the web's own
// routes. Whether to show the buttons is the server's answer, never a role
// check on the phone.
describe('searchContacts — canCreate (MOBILE-CONTACTS.1)', () => {
  it('is true only when the route says can_create: true', async () => {
    for (const [flag, want] of [[true, true], [false, false], [undefined, false], ['true', false], [1, false], [null, false]]) {
      api.mockResolvedValue({ success: true, data: { contacts: [], can_create: flag } })
      expect((await searchContacts({ locationId: HATCH })).canCreate, String(flag)).toBe(want)
    }
  })

  it('is false on the RLS fallback, which cannot know', async () => {
    api.mockImplementation(async (path) => (path.startsWith(MOBILE_CONTACT_SEARCH_PATH) ? { success: false, status: 500, error: 'Could not search contacts' } : { success: true, data: { ids: [] } }))
    expect((await searchContacts({ locationId: HATCH })).canCreate).toBe(false)
  })

  it('a failed fallback read stays a failure, with no flag invented', async () => {
    api.mockResolvedValue({ success: false, error: 'Forbidden' })
    supabase.from.mockImplementation(() => queryDouble({ data: null, error: { message: 'boom' } }))
    expect(await searchContacts({ locationId: HATCH })).toEqual({ success: false, error: 'boom' })
  })
})

describe('contactCreateAccess — the add form asks the server before it shows itself', () => {
  it('asks the search route at the studio for one row and reads only the flag', async () => {
    api.mockResolvedValue({ success: true, data: { contacts: [{ id: C1 }], can_create: true } })
    expect(await contactCreateAccess(HATCH)).toEqual({ success: true, canCreate: true })
    expect(api).toHaveBeenCalledWith(`${MOBILE_CONTACT_SEARCH_PATH}?q=&limit=1`, { locationId: HATCH })
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it('no flag, or anything but true, is no', async () => {
    for (const data of [{ contacts: [] }, { contacts: [], can_create: false }, { contacts: [], can_create: 'true' }]) {
      api.mockResolvedValue({ success: true, data })
      expect(await contactCreateAccess(HATCH)).toEqual({ success: true, canCreate: false })
    }
  })

  it('a 403 is an answer: no Contacts on the phone at this studio, so no', async () => {
    api.mockResolvedValue({ success: false, status: 403, error: 'Forbidden' })
    expect(await contactCreateAccess(HATCH)).toEqual({ success: true, canCreate: false })
  })

  it('a dropped connection or a failed route is not an answer, and never a yes', async () => {
    api.mockResolvedValue({ success: false, transport: true, error: 'Network error: timed out' })
    expect(await contactCreateAccess(HATCH)).toEqual({ success: false, error: 'Network error: timed out' })
    api.mockResolvedValue({ success: false, status: 500 })
    expect(await contactCreateAccess(HATCH)).toEqual({ success: false, error: 'Could not check whether you can add contacts here.' })
  })

  it('asks every time: a second person on the same phone never inherits the first one\'s answer', async () => {
    api.mockResolvedValueOnce({ success: true, data: { contacts: [], can_create: true } })
    expect((await contactCreateAccess(HATCH)).canCreate).toBe(true)
    api.mockResolvedValueOnce({ success: true, data: { contacts: [], can_create: false } })
    expect((await contactCreateAccess(HATCH)).canCreate).toBe(false)
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('needs a studio', async () => {
    expect(await contactCreateAccess(null)).toEqual({ success: false, error: 'locationId required' })
    expect(api).not.toHaveBeenCalled()
  })
})

describe('createContact — POST /api/contacts', () => {
  const BODY = { name: 'Alex Example', first_name: 'Alex', last_name: 'Example', email: 'alex@example.test', phone: null }

  it('posts the body with the studio named in it, and in the active-location header', async () => {
    api.mockResolvedValue({ success: true, data: { id: C1 } })
    expect(await createContact(BODY, { locationId: HATCH })).toEqual({ success: true, data: { id: C1 } })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/contacts', { method: 'POST', body: { ...BODY, location_id: HATCH }, locationId: HATCH })
  })

  it('takes the studio from the body when it is not passed beside it', async () => {
    api.mockResolvedValue({ success: true, data: { id: C1 } })
    await createContact({ ...BODY, location_id: HATCH })
    expect(api).toHaveBeenCalledWith('/api/contacts', { method: 'POST', body: { ...BODY, location_id: HATCH }, locationId: HATCH })
  })

  it('never posts without a studio: the route would pick the session\'s own', async () => {
    expect(await createContact(BODY)).toEqual({ success: false, error: 'locationId required' })
    expect(api).not.toHaveBeenCalled()
  })

  it('hands back the route\'s refusal as it came (a 409 duplicate keeps its words)', async () => {
    const refusal = { success: false, status: 409, error: 'A contact with this phone number already exists in your organisation' }
    api.mockResolvedValue(refusal)
    expect(await createContact(BODY, { locationId: HATCH })).toEqual(refusal)
  })

  it('writes nothing itself', async () => {
    api.mockResolvedValue({ success: true, data: { id: C1 } })
    await createContact(BODY, { locationId: HATCH })
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe('updateContact — PUT /api/contacts/[id]', () => {
  it('puts exactly the body it was given to the contact\'s route', async () => {
    api.mockResolvedValue({ success: true, data: { id: C1 } })
    expect(await updateContact(C1, { phone: '0855550199' })).toEqual({ success: true, data: { id: C1 } })
    expect(api).toHaveBeenCalledWith(`/api/contacts/${C1}`, { method: 'PUT', body: { phone: '0855550199' } })
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it('needs an id', async () => {
    expect(await updateContact('', { phone: '0855550199' })).toEqual({ success: false, error: 'id required' })
    expect(api).not.toHaveBeenCalled()
  })

  it('hands back the route\'s refusal as it came', async () => {
    const refusal = { success: false, status: 404, error: 'not_found' }
    api.mockResolvedValue(refusal)
    expect(await updateContact(C1, { phone: '0855550199' })).toEqual(refusal)
  })
})

describe('listLeadSources — GET /api/locations/[id]/lead-sources', () => {
  it('returns the studio\'s vocabulary as the route lists it', async () => {
    const sources = [{ value: 'booking', label: 'Booking', origin: 'default' }, { value: 'corp_promo', label: 'corp_promo', origin: 'seen' }]
    api.mockResolvedValue({ success: true, data: { sources, studio_sources: [], can_edit: false } })
    expect(await listLeadSources(HATCH)).toEqual(sources)
    expect(api).toHaveBeenCalledWith(`/api/locations/${HATCH}/lead-sources`)
  })

  it('is null, never an empty list, when the route refuses or fails: the form then offers the defaults', async () => {
    for (const answer of [
      { success: false, status: 403, error: 'Forbidden' },
      { success: false, status: 404, error: 'Not found' },
      { success: false, status: 503, error: 'Could not load lead sources' },
      { success: false, transport: true, error: 'Network error' },
      { success: true, data: {} },
    ]) {
      api.mockResolvedValue(answer)
      expect(await listLeadSources(HATCH)).toBeNull()
    }
  })

  it('asks nothing without a studio', async () => {
    expect(await listLeadSources(null)).toBeNull()
    expect(api).not.toHaveBeenCalled()
  })
})

describe('searchContacts — the RLS fallback and its crossover ids (UN1THARD.8)', () => {
  beforeEach(() => {
    // the server search refuses in every case below; `api` answers the ids route
    api.mockImplementation(async (path) => (path.startsWith(MOBILE_CONTACT_SEARCH_PATH) ? { success: false, error: 'Forbidden' } : apiIds()))
  })
  let apiIds = () => ({ success: true, data: { ids: [] } })
  const idsAnswer = (v) => { apiIds = () => v }

  it('lists own contacts OR the crossover ids, at the studio the ids were asked for', async () => {
    idsAnswer({ success: true, data: { ids: [C1, C2] } })
    const r = await searchContacts({ locationId: HATCH })
    expect(r).toEqual({ success: true, data: [{ id: C1 }], canCreate: false })
    expect(api).toHaveBeenCalledWith('/api/mobile/contacts/crossover-ids', { locationId: HATCH })
    expect(calls).toContainEqual(['or', `location_id.eq.${HATCH},id.in.(${C1},${C2})`])
    expect(calls).toContainEqual(['eq', 'is_primary_contact', true])
    expect(calls.find((c) => c[0] === 'eq' && c[1] === 'location_id')).toBeUndefined()
  })

  it('keeps the search term as its own filter alongside the crossover one', async () => {
    idsAnswer({ success: true, data: { ids: [C1] } })
    await searchContacts({ locationId: HATCH, query: 'ann' })
    const ors = calls.filter((c) => c[0] === 'or').map((c) => c[1])
    expect(ors).toEqual([`location_id.eq.${HATCH},id.in.(${C1})`, expect.stringContaining('name.ilike.%ann%')])
  })

  it('lists own contacts only when there are no crossovers, or the route fails or refuses', async () => {
    for (const answer of [
      { success: true, data: { ids: [] } },
      { success: false, transport: true, error: 'Network error' },
      { success: false, error: 'Forbidden' },
    ]) {
      _resetCrossoverCache()
      idsAnswer(answer)
      const r = await searchContacts({ locationId: HATCH })
      expect(r.success).toBe(true)
      expect(calls).toContainEqual(['eq', 'location_id', HATCH])
      expect(calls.find((c) => c[0] === 'or')).toBeUndefined()
    }
  })

  it('drops anything that is not an id before it reaches the filter', async () => {
    idsAnswer({ success: true, data: { ids: [C1, 'x),location_id.neq.(y', 42, null] } })
    expect(await crossoverIdsFor(HATCH)).toEqual([C1])
  })

  it('asks once a minute per studio, and retries at once after a failed ask', async () => {
    api.mockResolvedValueOnce({ success: false, transport: true })
    expect(await crossoverIdsFor(HATCH, 1_000)).toEqual([])
    api.mockResolvedValue({ success: true, data: { ids: [C1] } })
    expect(await crossoverIdsFor(HATCH, 2_000)).toEqual([C1])
    expect(await crossoverIdsFor(HATCH, 50_000)).toEqual([C1])
    expect(api).toHaveBeenCalledTimes(2)
    expect(await crossoverIdsFor(HATCH, 63_000)).toEqual([C1])
    expect(api).toHaveBeenCalledTimes(3)
  })
})
