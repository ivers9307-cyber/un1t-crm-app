// MCPAGENT.1 — the user object an agent runs as, and the fresh read behind it.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { buildAgentUser, loadAgentUser, sanitizeAgentPermissions } from './agent-user'
import { hasPermissionForLocation } from '@/lib/permissions'
import { roleAt } from '@/lib/mcp/context'
import { DEFAULT_WEB_PERMISSIONS_BY_ROLE, WEB_PERMISSION_KEYS } from 'shared/permissions'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const OTHER_ORG = '00000000-0000-4000-8000-0000000000b1'
const STUDIO = '00000000-0000-4000-8000-0000000000a2'
const OTHER_STUDIO = '00000000-0000-4000-8000-0000000000a3'
const PROFILE = '00000000-0000-4000-8000-0000000000d1'
const AGENT = '00000000-0000-4000-8000-0000000000e1'

const studio = (over = {}) => ({ id: STUDIO, name: 'Test Studio', organization_id: ORG, active: true, timezone: 'Europe/London', features: {}, ...over })
const organization = { id: ORG, name: 'Test Org', slug: 'test-org', active: true }
const profile = (over = {}) => ({ id: PROFILE, full_name: 'Test Studio Agent', role: 'staff', active: false, deleted_at: null, is_service_account: true, ...over })
const agent = (over = {}) => ({
  id: AGENT, profile_id: PROFILE, organization_id: ORG, location_id: STUDIO, name: 'Test Studio Agent', role: 'staff',
  permissions: {}, may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, removed_at: null, ...over,
})
const build = (agentOver = {}, studioOver = {}) => buildAgentUser({ agent: agent(agentOver), profile: profile(), studio: studio(studioOver), organization })

// A key the manager default holds and the staff default does not, read from
// the defaults table so a change to the table cannot quietly hollow the test.
const MANAGER_ONLY = WEB_PERMISSION_KEYS.find((k) => DEFAULT_WEB_PERMISSIONS_BY_ROLE.manager[k] === true && DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff[k] !== true)

describe('buildAgentUser', () => {
  it('is the agent, at exactly one studio, and nobody special', () => {
    const user = build()
    expect(user.id).toBe(PROFILE)
    expect(user.full_name).toBe('Test Studio Agent')
    expect(user.user).toEqual({ id: PROFILE, email: null })
    expect(user.locations.map((l) => l.id)).toEqual([STUDIO])
    expect(user.activeLocation.id).toBe(STUDIO)
    expect(user.isMaster).toBe(false)
    expect(user.orgAdminOrgIds).toEqual([])
    expect(user.impersonatingFrom).toBeNull()
    expect(user.isServiceAccount).toBe(true)
    expect(user.organizationsById[ORG].name).toBe('Test Org')
    expect(user.activeOrganization.id).toBe(ORG)
  })

  it.each(['staff', 'reception', 'head_coach', 'manager'])('holds the %s role at its studio and the code defaults for it', (role) => {
    const user = build({ role })
    expect(roleAt(user, STUDIO)).toBe(role)
    expect(user.role).toBe(role)
    for (const key of ['contacts', 'email', 'class_roster', 'schedule']) {
      expect(hasPermissionForLocation(user, STUDIO, key), key).toBe(DEFAULT_WEB_PERMISSIONS_BY_ROLE[role][key] === true)
    }
  })

  it('a manager agent holds a key a staff agent does not', () => {
    expect(MANAGER_ONLY).toBeTruthy()
    expect(hasPermissionForLocation(build({ role: 'manager' }), STUDIO, MANAGER_ONLY)).toBe(true)
    expect(hasPermissionForLocation(build({ role: 'staff' }), STUDIO, MANAGER_ONLY)).toBe(false)
  })

  it('an override switches a key off, and on', () => {
    const on = DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.contacts === true
    expect(hasPermissionForLocation(build({ permissions: { contacts: !on } }), STUDIO, 'contacts')).toBe(!on)
    expect(hasPermissionForLocation(build({ permissions: { [MANAGER_ONLY]: true } }), STUDIO, MANAGER_ONLY)).toBe(true)
  })

  it('has no reach at any other studio', () => {
    const user = build({ role: 'manager' })
    expect(hasPermissionForLocation(user, OTHER_STUDIO, 'contacts')).toBe(false)
    expect(roleAt(user, OTHER_STUDIO)).toBeNull()
  })

  it('ignores the studio\'s edited role templates: only organisation admins change an agent', () => {
    const user = build({ role: 'manager' })
    expect(user.roleTemplatesByLocation).toEqual({})
    expect(user.activeRoleTemplate).toBeNull()
  })

  it('a feature switched off at the studio is off for the agent, override or not', () => {
    const user = build({ role: 'manager', permissions: { email: true } }, { features: { email: false } })
    expect(hasPermissionForLocation(user, STUDIO, 'email')).toBe(false)
  })

  it('carries the pay switch, off unless the row says on', () => {
    expect(build().mayReadPay).toBe(false)
    expect(build({ may_read_pay: true }).mayReadPay).toBe(true)
    expect(build({ may_read_pay: 'yes' }).mayReadPay).toBe(false)
  })

  it('never carries the location settings or a credential column', () => {
    const user = build({}, { settings: { glofox: { api_key: 'x' } }, glofox_api_key: 'x' })
    expect(user.locations[0]).not.toHaveProperty('settings')
    expect(user.locations[0]).not.toHaveProperty('glofox_api_key')
  })
})

describe('sanitizeAgentPermissions', () => {
  it('keeps known web keys with boolean values only', () => {
    expect(sanitizeAgentPermissions({ contacts: false, email: true, mobile: { whatsapp: true }, mcp_access: true, nonsense: true, schedule: 'yes' }))
      .toEqual({ contacts: false, email: true })
  })
  it('anything that is not an object is no overrides', () => {
    expect(sanitizeAgentPermissions(null)).toEqual({})
    expect(sanitizeAgentPermissions(['contacts'])).toEqual({})
  })
})

describe('loadAgentUser', () => {
  const world = (over = {}) => createFakeDb({ tables: {
    studio_agents: [agent(over.agent)],
    profiles: [{ ...profile(over.profile), email: 'agent+x@agents.invalid' }],
    locations: [{ ...studio(over.studio), slug: 'test-studio' }],
    organizations: [organization],
  } })

  it('returns the user for a live, switched-on agent', async () => {
    const out = await loadAgentUser(world(), AGENT)
    expect(out.ok).toBe(true)
    expect(out.user.id).toBe(PROFILE)
    expect(out.agent.id).toBe(AGENT)
    expect(roleAt(out.user, STUDIO)).toBe('staff')
  })

  it.each([
    ['not_found', {}, '00000000-0000-4000-8000-0000000000ff'],
    ['removed', { agent: { removed_at: '2026-11-30T10:00:00Z', enabled: false } }, AGENT],
    ['switched_off', { agent: { enabled: false } }, AGENT],
    ['studio_inactive', { studio: { active: false } }, AGENT],
    ['org_mismatch', { studio: { organization_id: OTHER_ORG } }, AGENT],
    ['identity_invalid', { profile: { is_service_account: false } }, AGENT],
    ['identity_invalid', { profile: { deleted_at: '2026-11-30T10:00:00Z' } }, AGENT],
  ])('answers %s and no user', async (reason, over, id) => {
    const out = await loadAgentUser(world(over), id)
    expect(out).toEqual({ ok: false, reason })
  })

  it('a failed read is a throw, never "not found"', async () => {
    const db = createFakeDb({ tables: { studio_agents: [agent()] }, errors: { studio_agents: { select: { message: 'boom' } } } })
    await expect(loadAgentUser(db, AGENT)).rejects.toThrow(/studio agent/i)
  })
})
