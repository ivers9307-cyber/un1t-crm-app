// SAAS-10 — cross-tenant boundary harness: the API-key route surface.
//
// Every spec below runs the REAL route handler + the REAL api-auth
// scoping helpers against the two-tenant world in fixture.js. Only the
// lowest seams are mocked: @/lib/supabase (in-memory double),
// next/headers, getCurrentUser, and pure side-effect libs (push,
// sequences, glofox) that would otherwise fire network calls. The
// per-org API keys resolve against the api_keys fixture rows by real
// SHA-256 hash — nothing about the tenant scoping itself is stubbed.
//
// Assertions per route kind:
//   list    — org-A key sees ONLY org-A rows (both its locations);
//             org-B key the mirror.
//   retired — (APIKEYS.4) every spec also sends the retired shared
//             integration key: it is refused with a 401 and nothing
//             is read or written.
//   detail  — org-A key reads its own row; a cross-tenant id → 404
//             (indistinguishable from missing).
//   mutate  — org-A key mutating a cross-tenant row → 404, the row is
//             byte-identical afterwards, and no write ever reached the
//             table. Positive control proves the block isn't vacuous.
//   create  — org-A key creating into org B (by location_id or via a
//             B contact anchor) → 403 and no insert.
//   reference — (W0.1b) a create/update INSIDE org A that references a
//             row of org B by id (contact_id, assignee_id, template_id)
//             → 404, nothing written; the org-A reference succeeds
//             (positive control).
//
// ADDING A ROUTE: one entry in the relevant spec table below.
// Routes that can't fit the pattern are listed in SKIPPED with the
// reason — keep that table honest.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }),
  headers: async () => ({ get: () => null }),
}))
vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, getCurrentUser: vi.fn(async () => null) }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(), createBrowserClient: vi.fn() }))
// Side-effect seams — never part of the tenant boundary under test.
vi.mock('@/lib/sequences', () => ({
  triggerSequencesForTagsAdded: vi.fn(async () => {}),
  triggerSequencesForPipelineStageChange: vi.fn(async () => {}),
}))
vi.mock('@/lib/sequences/triggers', () => ({ triggerSequencesForContactCreated: vi.fn(async () => {}) }))
vi.mock('@/lib/automations/glofox-lead-provisioning', () => ({ maybeProvisionLeadInGlofox: vi.fn(async () => {}) }))
vi.mock('@/lib/push-dedup', () => ({ sendPushToRolesAtLocationOnce: vi.fn(async () => {}) }))
vi.mock('@/lib/glofox-push', () => ({ findOrCreateGlofoxMember: vi.fn(async () => {}) }))
vi.mock('@/lib/contact-merge', () => ({ redactWhatsAppForContact: vi.fn(async () => {}), redactInBodyForContact: vi.fn(async () => {}) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/audience-filter', () => ({
  // AUDONCE.1 — callers resolve the virtual fields once and pass them on.
  resolveVirtualIdSets: async () => ({ include: null, exclude: new Set(), present: false }),
  applyAudienceFilterAsync: vi.fn(async ({ query }) => ({ query })),
  InvalidAudienceFilterError: class InvalidAudienceFilterError extends Error {},
  // FILTER-P1.5 — the campaigns POST/PUT now validate the audience filter at
  // save time. These org-boundary tests send no filter, so a no-op is right:
  // the real validation is covered in
  // src/app/api/campaigns/audience-filter-validation.test.js.
  validateAudienceFilter: vi.fn(() => {}),
}))
vi.mock('@/lib/contact-crossovers', () => ({ crossoverContactIds: vi.fn(async () => []), fetchCrossoverContext: vi.fn(async () => ({})) }))
vi.mock('@/lib/person-links', () => ({ attachLinkedCounts: vi.fn(async (_db, rows) => rows) }))

import { createServerClient } from '@/lib/supabase'
import {
  makeWorld, makeTenantDb, makeReq, jsonOf, propsOf, idsOf,
  RETIRED_SHARED_KEY, ORG_A_KEY, ORG_B_KEY,
  LOC_A1, LOC_B1,
  C_A1, C_B1,
  BK_A1, BK_A2, BK_B1, BK_B2,
  CAM_A1, CAM_A2, CAM_B1, CAM_B2,
  TASK_A1, TASK_A2, TASK_B1, TASK_B2,
  ET_A1, ET_A2, ET_B1, ET_B2,
  STG_A1, STG_A2, STG_B1, STG_B2,
  EMT_A1, EMT_B1,
  P_STAFF_A1, P_STAFF_B1, P_ORGADMIN_A,
} from './fixture.js'

import * as contactsRoute from '@/app/api/contacts/route.js'
import * as contactDetailRoute from '@/app/api/contacts/[id]/route.js'
import * as bookingsRoute from '@/app/api/bookings/route.js'
import * as bookingDetailRoute from '@/app/api/bookings/[id]/route.js'
import * as campaignsRoute from '@/app/api/campaigns/route.js'
import * as campaignDetailRoute from '@/app/api/campaigns/[id]/route.js'
import * as tasksRoute from '@/app/api/tasks/route.js'
import * as taskDetailRoute from '@/app/api/tasks/[id]/route.js'
import * as stagesRoute from '@/app/api/stages/route.js'
import * as eventTypesRoute from '@/app/api/bookings/event-types/route.js'

let world
let db
function freshWorld() {
  world = makeWorld()
  db = makeTenantDb(world)
  vi.mocked(createServerClient).mockReturnValue(db)
  return { world, db }
}

beforeEach(() => {
  vi.mocked(createServerClient).mockReset()
  freshWorld()
})

const dataIds = (json) => idsOf(json?.data)

// ─── spec table: LIST routes ─────────────────────────────────────────
const LIST_SPECS = [
  {
    name: 'GET /api/bookings (bookings list)',
    call: () => bookingsRoute.GET(makeReq('/api/bookings', { bearer: currentKey })),
    ids: dataIds,
    orgA: [BK_A1, BK_A2], orgB: [BK_B1, BK_B2],
  },
  {
    name: 'GET /api/campaigns (campaigns list)',
    call: () => campaignsRoute.GET(makeReq('/api/campaigns', { bearer: currentKey })),
    ids: dataIds,
    orgA: [CAM_A1, CAM_A2], orgB: [CAM_B1, CAM_B2],
  },
  {
    name: 'GET /api/tasks (tasks list)',
    call: () => tasksRoute.GET(makeReq('/api/tasks', { bearer: currentKey })),
    ids: dataIds,
    orgA: [TASK_A1, TASK_A2], orgB: [TASK_B1, TASK_B2],
  },
  {
    name: 'GET /api/bookings/event-types (event types list)',
    call: () => eventTypesRoute.GET(makeReq('/api/bookings/event-types', { bearer: currentKey })),
    ids: dataIds,
    orgA: [ET_A1, ET_A2], orgB: [ET_B1, ET_B2],
  },
  {
    name: 'GET /api/stages (pipeline stages list, API-key path)',
    call: () => stagesRoute.GET(makeReq('/api/stages', { bearer: currentKey })),
    ids: dataIds,
    orgA: [STG_A1, STG_A2], orgB: [STG_B1, STG_B2],
  },
]

// The key the spec's call() should use — set per `it` before invoking.
let currentKey = null

describe.each(LIST_SPECS)('$name — org boundary', (spec) => {
  it('org-A key sees only org-A rows (both A locations, never org B)', async () => {
    currentKey = ORG_A_KEY
    const { status, json } = await jsonOf(await spec.call())
    expect(status).toBe(200)
    expect(spec.ids(json)).toEqual([...spec.orgA].sort())
  })

  it('org-B key sees only org-B rows (mirror)', async () => {
    currentKey = ORG_B_KEY
    const { status, json } = await jsonOf(await spec.call())
    expect(status).toBe(200)
    expect(spec.ids(json)).toEqual([...spec.orgB].sort())
  })

  it('the retired shared key → 401, nothing listed (APIKEYS.4)', async () => {
    currentKey = RETIRED_SHARED_KEY
    const { status, json } = await jsonOf(await spec.call())
    expect(status).toBe(401)
    expect(json?.data).toBeUndefined()
  })
})

// ─── spec table: DETAIL routes ───────────────────────────────────────
const DETAIL_SPECS = [
  {
    name: 'GET /api/contacts/[id] (contact detail)',
    call: (id) => contactDetailRoute.GET(makeReq(`/api/contacts/${id}`, { bearer: currentKey }), propsOf({ id })),
    aId: C_A1, bId: C_B1,
  },
  {
    name: 'GET /api/campaigns/[id] (campaign detail)',
    call: (id) => campaignDetailRoute.GET(makeReq(`/api/campaigns/${id}`, { bearer: currentKey }), propsOf({ id })),
    aId: CAM_A1, bId: CAM_B1,
  },
  {
    name: 'GET /api/tasks/[id] (task detail)',
    call: (id) => taskDetailRoute.GET(makeReq(`/api/tasks/${id}`, { bearer: currentKey }), propsOf({ id })),
    aId: TASK_A1, bId: TASK_B1,
  },
]

describe.each(DETAIL_SPECS)('$name — org boundary', (spec) => {
  it('org-A key reads its own row', async () => {
    currentKey = ORG_A_KEY
    const { status, json } = await jsonOf(await spec.call(spec.aId))
    expect(status).toBe(200)
    expect(json.data.id).toBe(spec.aId)
  })

  it('org-A key fetching a cross-tenant id gets 404 — indistinguishable from missing', async () => {
    currentKey = ORG_A_KEY
    const { status, json } = await jsonOf(await spec.call(spec.bId))
    expect(status).toBe(404)
    expect(JSON.stringify(json)).not.toContain(spec.bId)
  })

  it('the retired shared key reading an org-A row → 401, nothing returned (APIKEYS.4)', async () => {
    currentKey = RETIRED_SHARED_KEY
    const { status, json } = await jsonOf(await spec.call(spec.aId))
    expect(status).toBe(401)
    expect(JSON.stringify(json)).not.toContain(spec.aId)
  })
})

// ─── spec table: MUTATION routes ─────────────────────────────────────
const MUTATION_SPECS = [
  {
    name: 'PUT /api/contacts/[id] (contact update)',
    call: (id) => contactDetailRoute.PUT(makeReq(`/api/contacts/${id}`, { method: 'PUT', bearer: currentKey, body: { name: 'Hacked Name' } }), propsOf({ id })),
    table: 'contacts', aId: C_A1, bId: C_B1, changed: (row) => row.name === 'Hacked Name',
  },
  {
    name: 'PUT /api/bookings/[id] (booking update)',
    call: (id) => bookingDetailRoute.PUT(makeReq(`/api/bookings/${id}`, { method: 'PUT', bearer: currentKey, body: { status: 'cancelled' } }), propsOf({ id })),
    table: 'bookings', aId: BK_A1, bId: BK_B1, changed: (row) => row.status === 'cancelled',
  },
  {
    name: 'PUT /api/campaigns/[id] (campaign update)',
    call: (id) => campaignDetailRoute.PUT(makeReq(`/api/campaigns/${id}`, { method: 'PUT', bearer: currentKey, body: { name: 'Hacked Campaign' } }), propsOf({ id })),
    table: 'campaigns', aId: CAM_A1, bId: CAM_B1, changed: (row) => row.name === 'Hacked Campaign',
  },
  {
    name: 'DELETE /api/campaigns/[id] (campaign delete)',
    call: (id) => campaignDetailRoute.DELETE(makeReq(`/api/campaigns/${id}`, { method: 'DELETE', bearer: currentKey }), propsOf({ id })),
    table: 'campaigns', aId: CAM_A1, bId: CAM_B1, deletes: true,
  },
  {
    name: 'PATCH /api/tasks/[id] (task update)',
    call: (id) => taskDetailRoute.PATCH(makeReq(`/api/tasks/${id}`, { method: 'PATCH', bearer: currentKey, body: { subject: 'Hacked Task' } }), propsOf({ id })),
    table: 'activities', aId: TASK_A1, bId: TASK_B1, changed: (row) => row.subject === 'Hacked Task',
  },
  {
    name: 'DELETE /api/tasks/[id] (task delete)',
    call: (id) => taskDetailRoute.DELETE(makeReq(`/api/tasks/${id}`, { method: 'DELETE', bearer: currentKey }), propsOf({ id })),
    table: 'activities', aId: TASK_A1, bId: TASK_B1, deletes: true,
  },
]

describe.each(MUTATION_SPECS)('$name — org boundary', (spec) => {
  it('org-A key mutating a cross-tenant row: 404, row untouched, no write issued', async () => {
    currentKey = ORG_A_KEY
    const before = structuredClone(world[spec.table].find((r) => r.id === spec.bId))
    const { status } = await jsonOf(await spec.call(spec.bId))
    expect(status).toBe(404)
    const after = world[spec.table].find((r) => r.id === spec.bId)
    expect(after).toEqual(before) // byte-identical — nothing leaked through
    const touched = db._writesTo(spec.table).filter((w) => (w.matchedIds || []).includes(spec.bId))
    expect(touched).toEqual([])
  })

  it('org-A key mutating its own row succeeds (positive control — the block is not vacuous)', async () => {
    currentKey = ORG_A_KEY
    const { status } = await jsonOf(await spec.call(spec.aId))
    expect(status).toBe(200)
    const row = world[spec.table].find((r) => r.id === spec.aId)
    if (spec.deletes) expect(row).toBeUndefined()
    else expect(spec.changed(row)).toBe(true)
  })

  it('the retired shared key mutating an org-A row: 401, row untouched, no write issued (APIKEYS.4)', async () => {
    currentKey = RETIRED_SHARED_KEY
    const before = structuredClone(world[spec.table].find((r) => r.id === spec.aId))
    const { status } = await jsonOf(await spec.call(spec.aId))
    expect(status).toBe(401)
    expect(world[spec.table].find((r) => r.id === spec.aId)).toEqual(before)
    expect(db._writesTo(spec.table)).toEqual([])
  })
})

// ─── spec table: CREATE routes (cross-org create refused) ────────────
const CREATE_SPECS = [
  {
    name: 'POST /api/contacts (contact create)',
    call: (target) => contactsRoute.POST(makeReq('/api/contacts', { method: 'POST', bearer: currentKey, body: { name: 'New Lead', email: 'new@example.com', location_id: target } })),
    table: 'contacts', aTarget: LOC_A1, bTarget: LOC_B1,
    stamped: (row) => row.location_id === LOC_A1,
  },
  {
    name: 'POST /api/tasks (task create)',
    call: (target) => tasksRoute.POST(makeReq('/api/tasks', { method: 'POST', bearer: currentKey, body: { location_id: target, subject: 'New Task' } })),
    table: 'activities', aTarget: LOC_A1, bTarget: LOC_B1,
    stamped: (row) => row.location_id === LOC_A1,
  },
  {
    name: 'POST /api/campaigns (campaign create)',
    call: (target) => campaignsRoute.POST(makeReq('/api/campaigns', { method: 'POST', bearer: currentKey, body: { location_id: target, name: 'New Campaign' } })),
    table: 'campaigns', aTarget: LOC_A1, bTarget: LOC_B1,
    stamped: (row) => row.location_id === LOC_A1,
  },
  {
    name: 'POST /api/bookings/event-types (event type create)',
    call: (target) => eventTypesRoute.POST(makeReq('/api/bookings/event-types', { method: 'POST', bearer: currentKey, body: { name: 'New Type', location_id: target } })),
    table: 'event_types', aTarget: LOC_A1, bTarget: LOC_B1,
    stamped: (row) => row.location_id === LOC_A1,
  },
]

describe.each(CREATE_SPECS)('$name — org boundary', (spec) => {
  it('org-A key creating into org B is refused (403) and nothing is inserted', async () => {
    currentKey = ORG_A_KEY
    const countBefore = world[spec.table].length
    const { status } = await jsonOf(await spec.call(spec.bTarget))
    expect(status).toBe(403)
    expect(world[spec.table].length).toBe(countBefore)
    expect(db._writesTo(spec.table).filter((w) => w.op === 'insert')).toEqual([])
  })

  it('the retired shared key creating inside org A is refused (401) and nothing is inserted (APIKEYS.4)', async () => {
    currentKey = RETIRED_SHARED_KEY
    const countBefore = world[spec.table].length
    const { status } = await jsonOf(await spec.call(spec.aTarget))
    expect(status).toBe(401)
    expect(world[spec.table].length).toBe(countBefore)
    expect(db._writesTo(spec.table).filter((w) => w.op === 'insert')).toEqual([])
  })

  it('org-A key creating inside its own org succeeds and is stamped in org A (positive control)', async () => {
    currentKey = ORG_A_KEY
    const countBefore = world[spec.table].length
    const { status, json } = await jsonOf(await spec.call(spec.aTarget))
    expect(status).toBe(200)
    expect(json.success).toBe(true)
    expect(world[spec.table].length).toBe(countBefore + 1)
    expect(spec.stamped(world[spec.table][world[spec.table].length - 1])).toBe(true)
  })
})

// ─── spec table: cross-org REFERENCES (W0.1b) ────────────────────────
// The target row/location is inside org A; only the REFERENCED id
// belongs to org B. Before W0.1b assertCreateInOrg ignored contact_id
// whenever location_id was also given, tasks PATCH never looked at
// contact_id / assignee_id, and the campaign routes never looked at
// template_id — so a keyed caller could stitch org A rows to org B's.
// 404 (not 403), the assertRowInOrg idiom: the id's existence is not
// confirmed across orgs.
const REFERENCE_SPECS = [
  {
    name: 'POST /api/tasks (location_id in A, contact_id →)',
    call: (ref) => tasksRoute.POST(makeReq('/api/tasks', { method: 'POST', bearer: currentKey, body: { location_id: LOC_A1, subject: 'Ref Task', contact_id: ref } })),
    table: 'activities', aRef: C_A1, bRef: C_B1, creates: true,
  },
  {
    name: 'POST /api/tasks (location_id in A, assignee_id →)',
    call: (ref) => tasksRoute.POST(makeReq('/api/tasks', { method: 'POST', bearer: currentKey, body: { location_id: LOC_A1, subject: 'Ref Task', assignee_id: ref } })),
    table: 'activities', aRef: P_STAFF_A1, bRef: P_STAFF_B1, creates: true,
  },
  {
    name: 'POST /api/campaigns (location_id in A, template_id →)',
    call: (ref) => campaignsRoute.POST(makeReq('/api/campaigns', { method: 'POST', bearer: currentKey, body: { location_id: LOC_A1, name: 'Ref Campaign', template_id: ref } })),
    table: 'campaigns', aRef: EMT_A1, bRef: EMT_B1, creates: true,
  },
  {
    name: 'PATCH /api/tasks/[id] (own task, contact_id →)',
    call: (ref) => taskDetailRoute.PATCH(makeReq(`/api/tasks/${TASK_A1}`, { method: 'PATCH', bearer: currentKey, body: { contact_id: ref } }), propsOf({ id: TASK_A1 })),
    table: 'activities', rowId: TASK_A1, aRef: C_A1, bRef: C_B1, changed: (row, ref) => row.contact_id === ref,
  },
  {
    name: 'PATCH /api/tasks/[id] (own task, assignee_id → staff)',
    call: (ref) => taskDetailRoute.PATCH(makeReq(`/api/tasks/${TASK_A1}`, { method: 'PATCH', bearer: currentKey, body: { assignee_id: ref } }), propsOf({ id: TASK_A1 })),
    table: 'activities', rowId: TASK_A1, aRef: P_STAFF_A1, bRef: P_STAFF_B1, changed: (row, ref) => row.assignee_id === ref,
  },
  {
    name: 'PATCH /api/tasks/[id] (own task, assignee_id → org admin)',
    call: (ref) => taskDetailRoute.PATCH(makeReq(`/api/tasks/${TASK_A1}`, { method: 'PATCH', bearer: currentKey, body: { assignee_id: ref } }), propsOf({ id: TASK_A1 })),
    table: 'activities', rowId: TASK_A1, aRef: P_ORGADMIN_A, bRef: P_STAFF_B1, changed: (row, ref) => row.assignee_id === ref,
  },
  {
    name: 'PUT /api/campaigns/[id] (own campaign, template_id →)',
    call: (ref) => campaignDetailRoute.PUT(makeReq(`/api/campaigns/${CAM_A1}`, { method: 'PUT', bearer: currentKey, body: { template_id: ref } }), propsOf({ id: CAM_A1 })),
    table: 'campaigns', rowId: CAM_A1, aRef: EMT_A1, bRef: EMT_B1, changed: (row, ref) => row.template_id === ref,
  },
]

describe.each(REFERENCE_SPECS)('$name — cross-org reference (W0.1b)', (spec) => {
  async function expectRefused(key, ref = spec.bRef, code = 404) {
    currentKey = key
    const countBefore = world[spec.table].length
    const before = spec.rowId ? structuredClone(world[spec.table].find((r) => r.id === spec.rowId)) : null
    const { status, json } = await jsonOf(await spec.call(ref))
    expect(status).toBe(code)
    expect(JSON.stringify(json)).not.toContain(ref)
    expect(world[spec.table].length).toBe(countBefore)
    if (spec.rowId) expect(world[spec.table].find((r) => r.id === spec.rowId)).toEqual(before)
    expect(db._writesTo(spec.table)).toEqual([])
  }

  it('org-A key referencing an org-B row: 404, nothing written', async () => {
    await expectRefused(ORG_A_KEY)
  })

  it('the retired shared key referencing an org-A row: 401, nothing written (APIKEYS.4)', async () => {
    await expectRefused(RETIRED_SHARED_KEY, spec.aRef, 401)
  })

  it('org-A key referencing an org-A row succeeds (positive control)', async () => {
    currentKey = ORG_A_KEY
    const countBefore = world[spec.table].length
    const { status, json } = await jsonOf(await spec.call(spec.aRef))
    expect(status).toBe(200)
    expect(json.success).toBe(true)
    if (spec.creates) {
      expect(world[spec.table].length).toBe(countBefore + 1)
    } else {
      expect(spec.changed(world[spec.table].find((r) => r.id === spec.rowId), spec.aRef)).toBe(true)
    }
  })
})

// ─── routes that don't fit the pattern (kept honest here) ────────────
// - GET  /api/bookings/[id]    — no detail GET (PUT covered above).
describe('spec-table completeness', () => {
  it('documents the deliberately-skipped routes', () => {
    expect(true).toBe(true)
  })
})
