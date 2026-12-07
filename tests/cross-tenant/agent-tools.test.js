// SAAS-10 — cross-tenant boundary harness: the agent tool bodies in
// src/lib/agent-tools/, run against the SAME canonical two-tenant world as
// the route files (fixture.js).
//
// ASSISTRETIRE.1 — this file used to drive the tools through the in-app
// assistant's own door onto the registry. The assistant is retired, so the
// same tools, the same world and the same assertions now go through
// the staff MCP door, `runTool` in src/lib/agent-tools/registry.js. It is the
// only test that runs the tool bodies against a database double holding two
// tenants' rows and REALLY applying the filters, so a body that forgets its
// studio or organisation filter receives the other tenant's rows and fails
// here. Per-tool behaviour is covered beside each tool (*.test.js in
// src/lib/agent-tools/).
//
// What differs from the old door, and is asserted below: the studio is one
// the person holds Connect an Agent (`mcp_access`) at, the organisation's MCP
// switch must be on, a studio of another tenant cannot even be named, and
// every call leaves one `mcp_tool_calls` row stamped with the caller's own
// organisation and studio.

import { describe, it, expect, beforeEach } from 'vitest'

import { runTool } from '@/lib/agent-tools/registry'
import { TOOLS } from '@/lib/agent-tools'
import {
  makeWorld, makeTenantDb, users,
  ORG_A, ORG_B,
  LOC_A1, LOC_B1,
  C_A1, C_B1,
  SHT_A1, SHT_B1,
  P_STAFF_A1, P_MGR_A1, P_OWNER_A1, P_STAFF_B1,
} from './fixture.js'

const tool = (name) => {
  const found = TOOLS.find((t) => t.name === name)
  if (!found) throw new Error(`no such tool: ${name}`)
  return found
}

// Manager at org-A location A1, holding Connect an Agent there (it is off by
// default for a manager). The role clears the gate of every tool under test.
function managerA1() {
  const user = users.managerA1()
  user.assignmentsByLocation[LOC_A1].permissions = { mcp_access: true }
  return user
}

// Owner at A1: create_contact asks for an admin role.
function ownerA1() {
  const user = users.ownerA1()
  user.assignmentsByLocation[LOC_A1].permissions = { mcp_access: true }
  return user
}

const authFor = (user, enabledOrgIds = [ORG_A]) => ({ clientId: 'test-client', extra: { user, enabledOrgIds } })

let world
let db

beforeEach(() => {
  world = makeWorld()
  db = makeTenantDb(world)
  // The MCP door's rate limiter is one rpc; the fixture double has none.
  db.rpc = async () => ({ data: 1, error: null })
})

const call = (name, input, user = managerA1(), enabledOrgIds) => runTool(tool(name), input, authFor(user, enabledOrgIds), { db })

describe('runTool search_contacts — canonical two-tenant world', () => {
  it('a shared search token matches every tenant in the DB but only org-A/loc-A1 rows come back', async () => {
    // Every fixture contact matches 'lead' — an unscoped query would
    // return all four tenants' contacts.
    const res = await call('search_contacts', { query: 'lead' })
    expect(res.ok).toBe(true)
    expect(res.data.contacts.map((c) => c.id)).toEqual([C_A1])
    expect(res.data.contacts.some((c) => c.location_id !== LOC_A1)).toBe(false)
  })
})

describe('runTool list_staff — canonical two-tenant world', () => {
  it('lists only staff linked to A1, never another tenant’s roster', async () => {
    const res = await call('list_staff', {})
    expect(res.ok).toBe(true)
    expect(res.data.staff.map((s) => s.id).sort()).toEqual([P_MGR_A1, P_OWNER_A1, P_STAFF_A1].sort())
    expect(res.data.staff.some((s) => s.id === P_STAFF_B1)).toBe(false)
  })
})

describe('runTool create_activity — canonical two-tenant world', () => {
  it('refuses to attach an activity to another tenant’s contact and writes nothing', async () => {
    const res = await call('create_activity', { subject: 'Call Bob', type: 'call', contact_id: C_B1 })
    expect(res).toMatchObject({ ok: false, code: 'not_found' })
    expect(db._writesTo('activities').filter((w) => w.op === 'insert')).toEqual([])
  })

  it('stamps the resolved studio on an own-tenant activity (positive control)', async () => {
    const res = await call('create_activity', { subject: 'Call Alice', type: 'call', contact_id: C_A1 })
    expect(res.ok).toBe(true)
    const insert = db._writesTo('activities').find((w) => w.op === 'insert')
    expect(insert.payload.location_id).toBe(LOC_A1)
  })
})

describe('runTool list_shift_templates — canonical two-tenant world', () => {
  it('returns only A1 templates, never another tenant’s', async () => {
    const res = await call('list_shift_templates', {})
    expect(res.ok).toBe(true)
    expect(res.data.templates.map((t) => t.id)).toEqual([SHT_A1])
    expect(res.data.templates.some((t) => t.id === SHT_B1)).toBe(false)
  })
})

describe('runTool create_contact — canonical two-tenant world', () => {
  it('ignores a smuggled cross-tenant location_id and stamps the resolved studio', async () => {
    const res = await call('create_contact', { name: 'New Lead', email: 'new.lead@example.test', location_id: LOC_B1 }, ownerA1())
    // The body answers { existing, contact } (an email already in the org is
    // reported, not failed). location_id is not in its schema, so zod strips
    // the smuggled one before any write; the row is stamped with the studio
    // the door resolved.
    expect(res.ok).toBe(true)
    expect(res.data.existing).toBe(false)
    const insert = db._writesTo('contacts').find((w) => w.op === 'insert')
    expect(insert.payload.location_id).toBe(LOC_A1)
  })
})

describe('the MCP door itself — another tenant’s studio cannot be reached', () => {
  it('naming another tenant’s studio answers as an unknown studio, and no tool body runs', async () => {
    const before = JSON.stringify(world.contacts)
    const read = await call('search_contacts', { query: 'lead', studio_id: LOC_B1 })
    expect(read).toMatchObject({ ok: false, code: 'studio_not_found' })
    const write = await call('create_contact', { name: 'New Lead', email: 'new.lead@example.test', studio_id: LOC_B1 }, ownerA1())
    expect(write).toMatchObject({ ok: false, code: 'studio_not_found' })
    expect(db._writesTo('contacts')).toEqual([])
    expect(JSON.stringify(world.contacts)).toBe(before)
  })

  it('another organisation’s MCP switch does not open this one', async () => {
    const res = await call('search_contacts', { query: 'lead' }, managerA1(), [ORG_B])
    expect(res).toMatchObject({ ok: false, code: 'mcp_disabled' })
  })

  it('a person without Connect an Agent at their studio is refused before any read', async () => {
    const res = await call('search_contacts', { query: 'lead' }, users.managerA1())
    expect(res).toMatchObject({ ok: false, code: 'mcp_access_permission' })
  })

  it('every call, refused or not, leaves one log row stamped with the caller’s own tenant', async () => {
    await call('list_staff', {})
    await call('create_activity', { subject: 'Call Bob', type: 'call', contact_id: C_B1 })
    const rows = db._writesTo('mcp_tool_calls').filter((w) => w.op === 'insert').map((w) => w.payload)
    expect(rows.map((r) => [r.tool, r.ok, r.error_code])).toEqual([
      ['list_staff', true, null],
      ['create_activity', false, 'not_found'],
    ])
    for (const row of rows) {
      expect(row).toMatchObject({ profile_id: P_MGR_A1, organization_id: ORG_A, location_id: LOC_A1, client_id: 'test-client' })
    }
  })
})
