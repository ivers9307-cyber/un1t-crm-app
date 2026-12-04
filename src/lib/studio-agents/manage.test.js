// MCPAGENT.1 — creating, editing and removing a studio agent.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { listAgents, createAgent, updateAgent, removeAgent, agentOrganizationFor } from './manage'
import { AGENT_LIMIT_MESSAGE } from './constants'
import { AUTH_BAN_DURATION } from '@/lib/staff-tombstone'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const OTHER_ORG = '00000000-0000-4000-8000-0000000000b1'
const STUDIO = '00000000-0000-4000-8000-0000000000a2'
const STUDIO_2 = '00000000-0000-4000-8000-0000000000a3'
const FOREIGN_STUDIO = '00000000-0000-4000-8000-0000000000b2'
const ADMIN = '00000000-0000-4000-8000-0000000000c1'
const NEW_AUTH_ID = '00000000-0000-4000-8000-0000000000d1'

const loc = (id, organization_id, name, over = {}) => ({ id, organization_id, name, slug: name.toLowerCase().replace(/\s+/g, '-'), active: true, ...over })
const existing = (n, over = {}) => ({
  id: `00000000-0000-4000-8000-00000000e00${n}`, profile_id: `00000000-0000-4000-8000-00000000f00${n}`,
  organization_id: ORG, location_id: STUDIO, name: `Agent ${n}`, role: 'staff', permissions: {}, may_read_pay: false,
  daily_spend_cap_cents: 200, enabled: true, created_at: `2026-11-0${n}T10:00:00Z`, updated_at: `2026-11-0${n}T10:00:00Z`, removed_at: null, ...over,
})

function world({ agents = [], errors = {}, createUser } = {}) {
  const db = createFakeDb({
    tables: {
      locations: [loc(STUDIO, ORG, 'Test Studio'), loc(STUDIO_2, ORG, 'Second Studio'), loc(FOREIGN_STUDIO, OTHER_ORG, 'Elsewhere')],
      profiles: [],
      studio_agents: agents,
      profile_locations: [],
      profile_organizations: [],
    },
    errors,
  })
  db.auth = { admin: {
    createUser: createUser || vi.fn(async () => ({ data: { user: { id: NEW_AUTH_ID } }, error: null })),
    deleteUser: vi.fn(async () => ({ data: {}, error: null })),
  } }
  return db
}

beforeEach(() => vi.clearAllMocks())

describe('createAgent', () => {
  const args = { orgId: ORG, locationId: STUDIO, name: 'Test Studio Agent', role: 'staff', actorId: ADMIN }

  it('makes a login that can never be used: no password, no staff marker, banned, undeliverable address', async () => {
    const db = world()
    const out = await createAgent(db, args)
    expect(out.ok).toBe(true)
    expect(db.auth.admin.createUser).toHaveBeenCalledTimes(1)
    const attrs = db.auth.admin.createUser.mock.calls[0][0]
    expect(attrs.email).toMatch(/^agent\+[0-9a-f-]{36}@agents\.invalid$/)
    expect(attrs.email_confirm).toBe(true)
    expect(attrs.ban_duration).toBe(AUTH_BAN_DURATION)
    expect(attrs).not.toHaveProperty('password')
    expect(attrs.user_metadata?.invited_for).toBeUndefined()
    expect(attrs.app_metadata?.invited_for).toBeUndefined()
  })

  it('writes an identity row that is never a person, and the agent with safe defaults', async () => {
    const db = world()
    const out = await createAgent(db, args)
    expect(db.tables.profiles).toHaveLength(1)
    expect(db.tables.profiles[0]).toMatchObject({ id: NEW_AUTH_ID, full_name: 'Test Studio Agent', role: 'staff', active: false, is_service_account: true })
    expect(db.tables.studio_agents).toHaveLength(1)
    expect(db.tables.studio_agents[0]).toMatchObject({
      profile_id: NEW_AUTH_ID, organization_id: ORG, location_id: STUDIO, name: 'Test Studio Agent', role: 'staff',
      permissions: {}, may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, created_by: ADMIN, updated_by: ADMIN,
    })
    expect(out.agent).toMatchObject({ name: 'Test Studio Agent', location_id: STUDIO, location_name: 'Test Studio', role: 'staff', enabled: true, may_read_pay: false })
    expect(out.agent).not.toHaveProperty('profile_id')
  })

  it('gives the agent no studio or organisation membership', async () => {
    const db = world()
    await createAgent(db, args)
    expect(db.tables.profile_locations).toEqual([])
    expect(db.tables.profile_organizations).toEqual([])
  })

  it('refuses a studio in another organisation, an inactive one and an unknown one before making any login', async () => {
    for (const locationId of [FOREIGN_STUDIO, '00000000-0000-4000-8000-0000000000ff']) {
      const db = world()
      expect(await createAgent(db, { ...args, locationId })).toEqual({ ok: false, code: 'studio_not_found' })
      expect(db.auth.admin.createUser).not.toHaveBeenCalled()
    }
  })

  it('refuses a role an agent may not hold', async () => {
    for (const role of ['owner', 'master', 'org_admin', undefined]) {
      const db = world()
      expect(await createAgent(db, { ...args, role })).toEqual({ ok: false, code: 'invalid_role' })
      expect(db.auth.admin.createUser).not.toHaveBeenCalled()
    }
  })

  it('refuses a live name already used at the studio, whatever the case, before making any login', async () => {
    const db = world({ agents: [existing(1, { name: 'test studio AGENT' })] })
    expect(await createAgent(db, args)).toEqual({ ok: false, code: 'name_taken' })
    expect(db.auth.admin.createUser).not.toHaveBeenCalled()
  })

  it('a removed agent does not hold its name or count towards the limit', async () => {
    const removed = [1, 2, 3, 4, 5].map((n) => existing(n, { removed_at: '2026-11-20T10:00:00Z', enabled: false, name: n === 1 ? 'Test Studio Agent' : `Agent ${n}` }))
    const out = await createAgent(world({ agents: removed }), args)
    expect(out.ok).toBe(true)
  })

  it('refuses a sixth live agent at the studio before making any login', async () => {
    const db = world({ agents: [1, 2, 3, 4, 5].map((n) => existing(n)) })
    expect(await createAgent(db, args)).toEqual({ ok: false, code: 'limit_reached' })
    expect(db.auth.admin.createUser).not.toHaveBeenCalled()
  })

  it('five agents at another studio do not block this one', async () => {
    const db = world({ agents: [1, 2, 3, 4, 5].map((n) => existing(n, { location_id: STUDIO_2 })) })
    expect((await createAgent(db, args)).ok).toBe(true)
  })

  it('a login that cannot be made fails cleanly and writes nothing', async () => {
    const db = world({ createUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'auth down' } })) })
    expect(await createAgent(db, args)).toEqual({ ok: false, code: 'failed' })
    expect(db.tables.profiles).toEqual([])
    expect(db.tables.studio_agents).toEqual([])
  })

  it('if the identity row cannot be written, the new login is removed again and nothing is left', async () => {
    const db = world({ errors: { profiles: { insert: { message: 'boom' } } } })
    expect(await createAgent(db, args)).toEqual({ ok: false, code: 'failed' })
    expect(db.auth.admin.deleteUser).toHaveBeenCalledWith(NEW_AUTH_ID)
    expect(db.tables.studio_agents).toEqual([])
  })

  it('if the agent row cannot be written, the identity row is retired and never deleted', async () => {
    const db = world({ errors: { studio_agents: { insert: { message: 'boom' } } } })
    expect(await createAgent(db, args)).toEqual({ ok: false, code: 'failed' })
    expect(db.tables.profiles).toHaveLength(1)
    expect(db.tables.profiles[0].deleted_at).toBeTruthy()
    expect(db.tables.profiles[0].active).toBe(false)
    // The live CHECK profiles_tombstone_is_inactive (mig 622) refuses deleted_at
    // without deleted_role: a retire that sets only deleted_at never lands.
    expect(db.tables.profiles[0]).toMatchObject({ deleted_role: 'staff', deleted_by: ADMIN, role: 'staff' })
    expect(db.auth.admin.deleteUser).not.toHaveBeenCalled()
  })

  it('a race the database catches is reported as what it is', async () => {
    const dup = world({ errors: { studio_agents: { insert: { code: '23505', message: 'duplicate key value violates unique constraint "studio_agents_live_name"' } } } })
    expect(await createAgent(dup, args)).toEqual({ ok: false, code: 'name_taken' })
    const full = world({ errors: { studio_agents: { insert: { code: '23514', message: AGENT_LIMIT_MESSAGE } } } })
    expect(await createAgent(full, args)).toEqual({ ok: false, code: 'limit_reached' })
  })
})

describe('listAgents', () => {
  it('lists the organisation\'s live agents by studio then name, without identity ids', async () => {
    const db = world({ agents: [
      existing(1, { name: 'Zed' }),
      existing(2, { name: 'Alpha' }),
      existing(3, { location_id: STUDIO_2, name: 'Mid' }),
      existing(4, { removed_at: '2026-11-20T10:00:00Z', enabled: false }),
      existing(5, { organization_id: OTHER_ORG, location_id: FOREIGN_STUDIO }),
    ] })
    const out = await listAgents(db, ORG)
    expect(out.map((a) => `${a.location_name}/${a.name}`)).toEqual(['Second Studio/Mid', 'Test Studio/Alpha', 'Test Studio/Zed'])
    for (const a of out) expect(a).not.toHaveProperty('profile_id')
  })
})

describe('updateAgent', () => {
  const one = () => world({ agents: [existing(1), existing(2)] })
  const id = existing(1).id

  it('changes the role, the switches, the ceiling and the overrides, stamping who did it', async () => {
    const db = one()
    const out = await updateAgent(db, { orgId: ORG, agentId: id, actorId: ADMIN, patch: {
      role: 'manager', enabled: false, may_read_pay: true, daily_spend_cap_cents: 500,
      permissions: { contacts: false, mobile: { whatsapp: true }, mcp_access: true, nonsense: true },
    } })
    expect(out.ok).toBe(true)
    expect(db.tables.studio_agents[0]).toMatchObject({
      role: 'manager', enabled: false, may_read_pay: true, daily_spend_cap_cents: 500, permissions: { contacts: false }, updated_by: ADMIN,
    })
    expect(out.agent.permissions).toEqual({ contacts: false })
  })

  it('never moves an agent: a studio, organisation or identity in the patch is ignored', async () => {
    const db = one()
    await updateAgent(db, { orgId: ORG, agentId: id, actorId: ADMIN, patch: { location_id: STUDIO_2, organization_id: OTHER_ORG, profile_id: ADMIN, name: 'Renamed' } })
    expect(db.tables.studio_agents[0]).toMatchObject({ location_id: STUDIO, organization_id: ORG, profile_id: existing(1).profile_id, name: 'Renamed' })
  })

  it('a new name is also written to the identity row, so history shows it', async () => {
    const db = one()
    db.tables.profiles.push({ id: existing(1).profile_id, email: 'agent+x@agents.invalid', full_name: 'Agent 1', role: 'staff', active: false, is_service_account: true })
    await updateAgent(db, { orgId: ORG, agentId: id, actorId: ADMIN, patch: { name: 'Morning Brief' } })
    expect(db.tables.profiles[0].full_name).toBe('Morning Brief')
  })

  it('refuses a name another live agent at the studio holds, and a role an agent may not hold', async () => {
    expect(await updateAgent(one(), { orgId: ORG, agentId: id, actorId: ADMIN, patch: { name: 'agent 2' } })).toEqual({ ok: false, code: 'name_taken' })
    expect(await updateAgent(one(), { orgId: ORG, agentId: id, actorId: ADMIN, patch: { role: 'owner' } })).toEqual({ ok: false, code: 'invalid_role' })
  })

  it('an agent of another organisation, a removed one and an unknown id are all "not found"', async () => {
    const db = world({ agents: [existing(1, { organization_id: OTHER_ORG, location_id: FOREIGN_STUDIO }), existing(2, { removed_at: '2026-11-20T10:00:00Z', enabled: false })] })
    for (const agentId of [existing(1).id, existing(2).id, '00000000-0000-4000-8000-0000000000ff']) {
      expect(await updateAgent(db, { orgId: ORG, agentId, actorId: ADMIN, patch: { enabled: false } })).toEqual({ ok: false, code: 'not_found' })
    }
    expect(db.tables.studio_agents[0].enabled).toBe(true)
  })

  it('an empty patch changes nothing and still answers the agent', async () => {
    const db = one()
    const out = await updateAgent(db, { orgId: ORG, agentId: id, actorId: ADMIN, patch: {} })
    expect(out.ok).toBe(true)
    expect(db.calls.some((c) => c.table === 'studio_agents' && c.op === 'update')).toBe(false)
  })
})

describe('removeAgent', () => {
  it('switches the agent off and marks it removed; nothing is deleted', async () => {
    const db = world({ agents: [existing(1)] })
    expect(await removeAgent(db, { orgId: ORG, agentId: existing(1).id, actorId: ADMIN })).toEqual({ ok: true })
    expect(db.tables.studio_agents).toHaveLength(1)
    expect(db.tables.studio_agents[0]).toMatchObject({ enabled: false, removed_by: ADMIN, updated_by: ADMIN })
    expect(db.tables.studio_agents[0].removed_at).toBeTruthy()
    expect(db.calls.some((c) => c.op === 'delete')).toBe(false)
  })

  it('a second remove, and another organisation\'s agent, are "not found"', async () => {
    const db = world({ agents: [existing(1), existing(2, { organization_id: OTHER_ORG, location_id: FOREIGN_STUDIO })] })
    await removeAgent(db, { orgId: ORG, agentId: existing(1).id, actorId: ADMIN })
    expect(await removeAgent(db, { orgId: ORG, agentId: existing(1).id, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
    expect(await removeAgent(db, { orgId: ORG, agentId: existing(2).id, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
    expect(db.tables.studio_agents[1].removed_at).toBeNull()
  })
})

describe('agentOrganizationFor', () => {
  const agents = [existing(1), existing(2, { organization_id: OTHER_ORG, location_id: FOREIGN_STUDIO })]

  it('answers the organisation of an agent inside the organisations the caller administers', async () => {
    expect(await agentOrganizationFor(world({ agents }), { agentId: existing(1).id, adminOrgIds: [ORG] })).toBe(ORG)
  })

  it('answers null for an agent outside them, an unknown id and a malformed id, and the read itself is scoped', async () => {
    const db = world({ agents })
    expect(await agentOrganizationFor(db, { agentId: existing(2).id, adminOrgIds: [ORG] })).toBeNull()
    expect(db.calls.at(-1).filters).toContainEqual({ column: 'organization_id', op: 'in', value: [ORG] })
    expect(await agentOrganizationFor(db, { agentId: '00000000-0000-4000-8000-0000000000ff', adminOrgIds: [ORG] })).toBeNull()
    expect(await agentOrganizationFor(db, { agentId: 'not-an-id', adminOrgIds: [ORG] })).toBeNull()
  })

  it('an admin of no organisation finds nothing; a master (adminOrgIds null) finds any', async () => {
    expect(await agentOrganizationFor(world({ agents }), { agentId: existing(1).id, adminOrgIds: [] })).toBeNull()
    expect(await agentOrganizationFor(world({ agents }), { agentId: existing(2).id, adminOrgIds: null })).toBe(OTHER_ORG)
  })
})
