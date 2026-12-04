// MCPAGENT.1 — who a studio agent IS when it runs.
//
// An agent has no session, so getCurrentUser() never sees it. This builds the
// same user object the tool registry already reads (`src/lib/agent-tools/`,
// `hasPermissionForLocation`, `roleAt`) from the agent's own rows:
//
//   studio_agents   the one studio, the role, the permission overrides
//   profiles        the identity row (a name for history; never a person)
//   locations       the studio, client columns only
//
// What is deliberately different from a person:
//   - exactly ONE studio, and no organisation-admin reach;
//   - permissions are the code defaults for the role plus the agent's own
//     overrides. The studio's operator-edited role templates are SKIPPED: a
//     studio owner editing the manager template must not silently change
//     what an agent can do, because only organisation admins manage agents
//     (spec 1.2). The studio's feature switches still apply (tier 1);
//   - `isServiceAccount` and `mayReadPay`, which the runner's door reads.
//
// The object is never serialised into a page: no page has an agent session.

import { WEB_PERMISSION_KEYS, sanitizePermissionsBlob } from 'shared/permissions'
import { USER_LOCATION_COLUMNS, toUserLocation } from '@/lib/location-secrets'
import { isTombstone, isServiceAccount } from '@/lib/staff-tombstone'
import { STUDIO_AGENT_COLUMNS } from './constants'

/**
 * An agent's stored overrides: known WEB permission keys with boolean values.
 * No `mobile` sub-object (an agent has no phone) and no `mcp_access` (an agent
 * does not come through the MCP door; that key is for people).
 *
 * @param {unknown} raw
 * @returns {Record<string, boolean>}
 */
export function sanitizeAgentPermissions(raw) {
  const clean = sanitizePermissionsBlob(raw)
  const out = {}
  for (const key of WEB_PERMISSION_KEYS) {
    if (key === 'mcp_access') continue
    if (typeof clean[key] === 'boolean') out[key] = clean[key]
  }
  return out
}

/**
 * Pure. The user object for one agent at its one studio.
 *
 * @param {{ agent: object, profile: object, studio: object, organization?: object | null }} rows
 */
export function buildAgentUser({ agent, profile, studio, organization = null }) {
  const location = toUserLocation(studio)
  const assignment = {
    role: agent.role,
    permissions: sanitizeAgentPermissions(agent.permissions),
    is_default: true,
    unifi_door_access: false,
  }
  const organizationsById = organization?.id ? { [organization.id]: organization } : {}
  return {
    id: profile.id,
    email: null,
    full_name: agent.name || profile.full_name || null,
    avatar_url: null,
    active: false,
    permissions: {},
    employment_type: null,
    user: { id: profile.id, email: null },
    locations: [location],
    activeLocation: location,
    organizationsById,
    activeOrganization: organizationsById[location.organization_id] || null,
    orgAdminOrgIds: [],
    rolesByLocation: { [location.id]: agent.role },
    assignmentsByLocation: { [location.id]: assignment },
    activeAssignment: assignment,
    // Skipped on purpose: see the header.
    roleTemplatesByLocation: {},
    activeRoleTemplate: null,
    acDeviceTemplatesByLocation: {},
    activeAcDeviceTemplate: null,
    role: agent.role,
    profileRole: 'staff',
    isMaster: false,
    impersonatingFrom: null,
    supportSession: null,
    isServiceAccount: true,
    mayReadPay: agent.may_read_pay === true,
  }
}

/**
 * Read one agent fresh and build its user, or say why it cannot run. Every
 * run starts here, so switching an agent off, removing it or deactivating its
 * studio takes effect on the next run with nothing cached.
 *
 * @param {object} db a service-role supabase client
 * @param {string} agentId
 * @returns {Promise<{ ok: true, user: object, agent: object }
 *   | { ok: false, reason: 'not_found' | 'removed' | 'switched_off' | 'studio_inactive' | 'org_mismatch' | 'identity_invalid' }>}
 * @throws when a read fails: an unreadable agent is not "no agent".
 */
export async function loadAgentUser(db, agentId) {
  const { data: agent, error } = await db.from('studio_agents')
    .select(STUDIO_AGENT_COLUMNS)
    .eq('id', agentId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the studio agent: ${error.message}`)
  if (!agent) return { ok: false, reason: 'not_found' }
  if (agent.removed_at) return { ok: false, reason: 'removed' }
  if (agent.enabled !== true) return { ok: false, reason: 'switched_off' }

  const [studioRes, profileRes, orgRes] = await Promise.all([
    db.from('locations').select(USER_LOCATION_COLUMNS).eq('id', agent.location_id).maybeSingle(),
    db.from('profiles').select('id, full_name, deleted_at, is_service_account').eq('id', agent.profile_id).maybeSingle(),
    db.from('organizations').select('id, name, slug, active').eq('id', agent.organization_id).maybeSingle(),
  ])
  for (const res of [studioRes, profileRes, orgRes]) {
    if (res.error) throw new Error(`Failed to load the studio agent: ${res.error.message}`)
  }

  const studio = studioRes.data
  if (!studio || studio.active !== true) return { ok: false, reason: 'studio_inactive' }
  if (studio.organization_id !== agent.organization_id) return { ok: false, reason: 'org_mismatch' }
  const profile = profileRes.data
  if (!profile || isTombstone(profile) || !isServiceAccount(profile)) return { ok: false, reason: 'identity_invalid' }

  return { ok: true, agent, user: buildAgentUser({ agent, profile, studio, organization: orgRes.data || null }) }
}
