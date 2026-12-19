// ROLESWEEP.2 — the four routes behind requireApiKeyOrManager (src/lib/api-auth.js)
// judge the cookie caller's role at the location they act on, never at the
// caller's ACTIVE studio. The helper's cookie branch is now a COARSE pre-check
// (Manager+ somewhere); each route decides at the target after its membership
// check. The per-org unitk_ key path never reaches getCurrentUser
// (src/lib/api-auth.test.js); the retired shared key is no credential at all
// (APIKEYS.4) and is refused below.
// Harness: tests/helpers/role-gate-probe.js (a refused caller never reaches a
// DB/network call past the gate reads; an allowed one gets past the gate).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }),
  headers: async () => ({ get: () => null }),
}))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(), createBrowserClient: vi.fn() }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { MANAGER_ROLES } from '@/lib/schemas'
import { describeGate, gateProbe, runProbed } from '../helpers/role-gate-probe.js'
import {
  roleCases, person, ORG, LOC_A, LOC_B, MASTER, MANAGER_A_STAFF_B, STAFF_A_MANAGER_B,
} from '../helpers/role-sweep-callers.js'
import * as contact from '@/app/api/contacts/[id]/route.js'
import * as contacts from '@/app/api/contacts/route.js'
import * as commandCentre from '@/app/api/contacts/[id]/command-centre/route.js'
import * as mobileSearch from '@/app/api/mobile/contacts/search/route.js'
import * as stages from '@/app/api/stages/route.js'
import * as eventType from '@/app/api/bookings/event-types/[id]/route.js'
import * as eventTypes from '@/app/api/bookings/event-types/route.js'

const T = { getCurrentUser, createServerClient, describe, it, expect }
const RETIRED_SHARED_KEY = 'a'.repeat(64)
const json = (method, body, headers = {}) => new Request('http://localhost/api/x', {
  method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
})
const get = (qs = '', headers = {}) => new Request(`http://localhost/api/x${qs ? `?${qs}` : ''}`, { headers })
const bare = (method) => new Request('http://localhost/api/x', { method })
const idParams = (id) => ({ params: Promise.resolve({ id }) })

const CONTACT_ID = 'c0000000-0000-4000-8000-0000000000c1'
const EVENT_TYPE_ID = 'e0000000-0000-4000-8000-0000000000e1'

// The shared helper's refusal: nobody is Manager+ anywhere.
const UNAUTHORIZED = { status: 401, body: { success: false, error: 'Unauthorized' } }
const NOT_MEMBER = { status: 403, body: { success: false, error: 'Forbidden — location not in your assignments' } }
const STAFF_BOTH = person({ [LOC_A]: { role: 'staff' }, [LOC_B]: { role: 'staff' } }, LOC_A)
// Every roleCases row, plus "Manager+ nowhere", which the helper refuses.
const CASES = [
  ...roleCases(MANAGER_ROLES),
  ['staff at both studios (main: unauth)', STAFF_BOTH, LOC_B, 'unauth'],
]

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllEnvs())

// ── PUT /api/contacts/[id]: the contact's location (detail route → 404) ────
const CONTACT_ROW = (loc) => [{ data: { tags: [], location_id: loc, email: 'member.one@example.com', email_status: 'active', glofox_member_id: null }, error: null }]
const PUT_NOT_FOUND = { status: 404, body: { success: false, error: 'not_found' } }
// ORGCONTACTS.4 — the gate also reads the contact's relationship studios
// (contact_studios, empty here): a manager with Contacts at one of them may
// edit; with none, only the primary rule applies, as before.
const STUDIO_ROWS = { data: [], error: null }
describeGate('PUT /api/contacts/[id] (MANAGER_ROLES at the contact, or at a relationship studio with Contacts)', {
  call: () => contact.PUT(json('PUT', { label: 'VIP' }), idParams(CONTACT_ID)),
  gateReads: (loc) => [...CONTACT_ROW(loc), STUDIO_ROWS],
  forbidden: PUT_NOT_FOUND, hidden: PUT_NOT_FOUND, unauth: UNAUTHORIZED,
  cases: CASES,
}, T)

// ── POST /api/contacts: the body's location, else the active one ──────────
const NEW_CONTACT = (loc) => ({ name: 'Member One', email: 'member.one@example.com', ...(loc ? { location_id: loc } : {}) })
describeGate('POST /api/contacts (MANAGER_ROLES at body.location_id)', {
  call: (loc) => contacts.POST(json('POST', NEW_CONTACT(loc))),
  forbidden: UNAUTHORIZED, hidden: NOT_MEMBER, unauth: UNAUTHORIZED,
  cases: CASES,
}, T)

describe('POST /api/contacts — no location_id in the body', () => {
  const run = async (caller, body) => {
    getCurrentUser.mockResolvedValue(caller)
    const probe = gateProbe()
    createServerClient.mockReturnValue(probe.db)
    const out = await runProbed(probe, () => contacts.POST(json('POST', body)))
    return { probe, ...out }
  }

  it('defaults to the active studio and is judged there (manager at A, A active → created at A)', async () => {
    const { probe } = await run(MANAGER_A_STAFF_B, NEW_CONTACT(null))
    expect(probe.passed).toBe(true)
    const insert = probe.tripped.chain.find((c) => c[0] === 'insert')
    expect(insert[1].location_id).toBe(LOC_A)
  })

  it('defaults to the active studio and is judged there (staff at A, A active → refused, never created at B)', async () => {
    const { probe, status, body } = await run(STAFF_A_MANAGER_B, NEW_CONTACT(null))
    expect(probe.passed).toBe(false)
    expect({ status, body }).toEqual(UNAUTHORIZED)
  })

  it('a cookie caller with no location at all is refused (400), never a location-less contact', async () => {
    const { probe, status, body } = await run({ ...MANAGER_A_STAFF_B, activeLocation: null }, NEW_CONTACT(null))
    expect(probe.passed).toBe(false)
    expect({ status, body }).toEqual({ status: 400, body: { success: false, error: 'location_id required' } })
  })
})

// ── MOBILE-CONTACTS.1: the staff phone's two buttons ───────────────────────
// The phone shows Edit on the drawer bundle's `permissions.edit` and its add
// button on the search answer's `can_create`. Neither is an access gate: the
// PUT and the POST above still decide. They are those two decisions told to
// the phone in advance, so each runs on the very case table its route runs on:
// 'pass' → the flag is true, anything else → it is not. A flag that said yes
// where the route says no would show a button that fails; the other way round
// would hide one that works.
const EMPTY = { data: [], error: null }

describe('GET /api/contacts/[id]/command-centre?scope=drawer — permissions.edit = the PUT\'s decision', () => {
  // The contact read is scripted at the target; every other read answers an
  // empty list (no relationship studios, as in the PUT's sweep above), so the
  // route runs to completion and the flag is asserted.
  it.each(CASES)('%s', async (_label, caller, target, outcome) => {
    getCurrentUser.mockResolvedValue(caller)
    const probe = gateProbe([
      { data: { id: CONTACT_ID, name: 'Member One', location_id: target }, error: null },
      ...Array.from({ length: 30 }, () => EMPTY),
    ])
    createServerClient.mockReturnValue(probe.db)
    const { status, body } = await runProbed(probe, () => commandCentre.GET(get('scope=drawer'), idParams(CONTACT_ID)))
    if (outcome === 'hidden') {
      // A non-member with no relationship at their studio cannot open the
      // contact at all: no bundle, so no flag.
      expect(status).toBe(404)
      expect(body?.permissions).toBeUndefined()
      return
    }
    expect(status).toBe(200)
    expect(body.permissions.edit).toBe(outcome === 'pass')
  })
})

describe('GET /api/mobile/contacts/search — can_create = the POST\'s decision at the active studio', () => {
  // The phone creates at its ACTIVE studio (it sends that id as location_id),
  // so each caller is made active at the case's target. A non-member cannot
  // make a studio active; that row forges it, and the flag must still be no.
  const activeAt = (caller, target) => ({
    ...caller,
    activeLocation: (caller.locations || []).find((l) => l.id === target) || { id: target, organization_id: ORG, active: true, features: {} },
    activeAssignment: caller.assignmentsByLocation?.[target] || null,
    activeRoleTemplate: caller.roleTemplatesByLocation?.[target] || null,
    role: caller.isMaster ? 'master' : (caller.rolesByLocation?.[target] || caller.role),
  })

  it.each(CASES)('%s', async (_label, caller, target, outcome) => {
    getCurrentUser.mockResolvedValue(activeAt(caller, target))
    const probe = gateProbe([EMPTY])
    createServerClient.mockReturnValue(probe.db)
    const { status, body } = await runProbed(probe, () => mobileSearch.GET(get()))
    // Every role holds the phone's Contacts permission by default, so each
    // caller gets an answer and the flag is what differs.
    expect(status).toBe(200)
    expect(body.data.can_create).toBe(outcome === 'pass')
  })
})

// ── GET /api/stages ────────────────────────────────────────────────────────
describeGate('GET /api/stages?location_id= (MANAGER_ROLES at the location)', {
  call: (loc) => stages.GET(get(`location_id=${loc}`)),
  forbidden: UNAUTHORIZED, hidden: NOT_MEMBER, unauth: UNAUTHORIZED,
  cases: CASES,
}, T)

describe('GET /api/stages with no location_id lists only the studios where the caller is Manager+', () => {
  const listed = async (caller) => {
    getCurrentUser.mockResolvedValue(caller)
    const probe = gateProbe()
    createServerClient.mockReturnValue(probe.db)
    await runProbed(probe, () => stages.GET(get()))
    expect(probe.passed, 'refused').toBe(true)
    return probe.tripped.chain.find((c) => c[0] === 'in' && c[1] === 'location_id')?.[2]
  }

  it('staff at A (active), manager at B → B only (main: refused)', async () => {
    expect(await listed(STAFF_A_MANAGER_B)).toEqual([LOC_B])
  })
  it('manager at A (active), staff at B → A only (main: A and B)', async () => {
    expect(await listed(MANAGER_A_STAFF_B)).toEqual([LOC_A])
  })
  it('a master → every location they can see', async () => {
    expect(await listed(MASTER)).toEqual([LOC_A, LOC_B])
  })
})

// ── GET/PUT/DELETE /api/bookings/event-types/[id]: the row's location ─────
const EVENT_TYPE_ROW = (loc) => [{ data: { id: EVENT_TYPE_ID, location_id: loc }, error: null }]
const ET_NOT_FOUND = { status: 404, body: { success: false, error: 'Not found' } }
describeGate('GET /api/bookings/event-types/[id] (MANAGER_ROLES at the event type)', {
  call: () => eventType.GET(bare('GET'), idParams(EVENT_TYPE_ID)),
  gateReads: EVENT_TYPE_ROW, forbidden: ET_NOT_FOUND, hidden: ET_NOT_FOUND, unauth: UNAUTHORIZED, cases: CASES,
}, T)
describeGate('PUT /api/bookings/event-types/[id] (MANAGER_ROLES at the event type)', {
  call: () => eventType.PUT(json('PUT', { name: 'Consult' }), idParams(EVENT_TYPE_ID)),
  gateReads: EVENT_TYPE_ROW, forbidden: ET_NOT_FOUND, hidden: ET_NOT_FOUND, unauth: UNAUTHORIZED, cases: CASES,
}, T)
describeGate('DELETE /api/bookings/event-types/[id] (MANAGER_ROLES at the event type)', {
  call: () => eventType.DELETE(bare('DELETE'), idParams(EVENT_TYPE_ID)),
  gateReads: EVENT_TYPE_ROW, forbidden: ET_NOT_FOUND, hidden: ET_NOT_FOUND, unauth: UNAUTHORIZED, cases: CASES,
}, T)

describe('event-types/[id]: a missing or unreadable row is never let through', () => {
  const run = async (answer) => {
    getCurrentUser.mockResolvedValue(MANAGER_A_STAFF_B)
    const probe = gateProbe([answer])
    createServerClient.mockReturnValue(probe.db)
    const out = await runProbed(probe, () => eventType.PUT(json('PUT', { name: 'Consult' }), idParams(EVENT_TYPE_ID)))
    return { probe, ...out }
  }
  it('no such id → 404 Not found, nothing written', async () => {
    const { probe, status, body } = await run({ data: null, error: null })
    expect(probe.passed).toBe(false)
    expect({ status, body }).toEqual(ET_NOT_FOUND)
  })
  it('a failed read → 500, nothing written (main: fell through to the write)', async () => {
    const { probe, status, body } = await run({ data: null, error: { message: 'boom' } })
    expect(probe.passed).toBe(false)
    expect({ status, body }).toEqual({ status: 500, body: { success: false, error: 'Could not load event type' } })
  })
})

// ── POST /api/bookings/event-types: the body's location (EVENTTYPERLS.1) ──
// Main: API-key only, every cookie caller 401 — the form created through RLS
// instead, which let any member of the studio do it.
describeGate('POST /api/bookings/event-types (MANAGER_ROLES at body.location_id)', {
  call: (loc) => eventTypes.POST(json('POST', { name: 'Consult', location_id: loc })),
  forbidden: UNAUTHORIZED, hidden: NOT_MEMBER, unauth: UNAUTHORIZED, cases: CASES,
}, T)

// ── APIKEYS.4: the retired shared key is no credential ─────────────────────
// The shared integration key's branch was removed, so the old key is
// just an unrecognised Bearer: the helper falls through to the cookie branch,
// finds no session, and the route answers 401 before reading anything.
describe('the retired shared integration key is refused (401)', () => {
  const auth = { authorization: `Bearer ${RETIRED_SHARED_KEY}` }
  it.each([
    ['PUT /api/contacts/[id]', () => contact.PUT(json('PUT', { label: 'VIP' }, auth), idParams(CONTACT_ID))],
    ['POST /api/contacts', () => contacts.POST(json('POST', NEW_CONTACT(LOC_B), auth))],
    ['GET /api/stages', () => stages.GET(get(`location_id=${LOC_B}`, auth))],
    ['GET /api/bookings/event-types/[id]', () => eventType.GET(new Request('http://localhost/api/x', { headers: auth }), idParams(EVENT_TYPE_ID))],
  ])('%s', async (_label, call) => {
    getCurrentUser.mockResolvedValue(null)
    const probe = gateProbe([])
    createServerClient.mockReturnValue(probe.db)
    const { status } = await runProbed(probe, call)
    expect(status).toBe(401)
    expect(probe.passed).toBe(false)
  })
})
