// MCPAGENT.1 — creating, editing and removing a studio agent
// (public.studio_agents, mig 880). Called only by the org-agents routes, which
// have already decided the caller is an organisation admin of `orgId`.
//
// An agent's identity is a `profiles` row that is never a person: inactive,
// flagged `is_service_account`, with a login that has no password, carries no
// `invited_for` marker (so handle_new_user mints nothing) and is banned for
// life. It gets NO profile_locations / profile_organizations row: that is
// what keeps it out of every staff list (the database refuses one too).
//
// Nothing here deletes. Removing an agent sets removed_at; an identity row
// left behind by a failed create is retired (deleted_at), never deleted,
// because an audit row may already name it.

import { randomUUID } from 'node:crypto'
import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/validate'
import { AUTH_BAN_DURATION } from '@/lib/staff-tombstone'
import { sanitizeAgentPermissions } from './agent-user'
import {
  AGENT_ROLES, AGENT_EMAIL_DOMAIN, AGENT_LIMIT_MESSAGE, MAX_AGENTS_PER_STUDIO,
  DEFAULT_DAILY_SPEND_CAP_CENTS, STUDIO_AGENT_COLUMNS,
} from './constants'

const SCOPE = 'studio-agents'
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase()

/** What a client may see of an agent: never the identity row's id. */
function toView(agent, locationName) {
  return {
    id: agent.id,
    name: agent.name,
    location_id: agent.location_id,
    location_name: locationName ?? null,
    role: agent.role,
    enabled: agent.enabled === true,
    may_read_pay: agent.may_read_pay === true,
    daily_spend_cap_cents: agent.daily_spend_cap_cents,
    permissions: sanitizeAgentPermissions(agent.permissions),
    created_at: agent.created_at ?? null,
  }
}

async function orgStudios(db, orgId) {
  const { data, error } = await db.from('locations')
    .select('id, name, active')
    .eq('organization_id', orgId)
    .order('name')
  if (error) throw new Error(`Failed to load the organisation's studios: ${error.message}`)
  return data || []
}

async function liveAgents(db, orgId) {
  const { data, error } = await db.from('studio_agents')
    .select(STUDIO_AGENT_COLUMNS)
    .eq('organization_id', orgId)
    .is('removed_at', null)
    .order('name')
    .order('id')
  if (error) throw new Error(`Failed to load the agents: ${error.message}`)
  return data || []
}

/** How a refused insert reads: a race the pre-checks could not see. */
function insertRefusal(error) {
  if (error?.code === '23505') return 'name_taken'
  if (String(error?.message || '').includes(AGENT_LIMIT_MESSAGE)) return 'limit_reached'
  return 'failed'
}

/**
 * The organisation's live agents, by studio name then agent name.
 * @throws when a read fails
 */
export async function listAgents(db, orgId) {
  const [studios, agents] = await Promise.all([orgStudios(db, orgId), liveAgents(db, orgId)])
  const names = new Map(studios.map((s) => [s.id, s.name]))
  return agents
    .map((a) => toView(a, names.get(a.location_id)))
    .sort((a, b) => String(a.location_name).localeCompare(String(b.location_name)) || a.name.localeCompare(b.name))
}

/**
 * @param {object} db a service-role supabase client
 * @param {{ orgId: string, locationId: string, name: string, role: string, actorId: string }} args
 * @returns {Promise<{ ok: true, agent: object }
 *   | { ok: false, code: 'studio_not_found' | 'invalid_role' | 'name_taken' | 'limit_reached' | 'failed' }>}
 */
export async function createAgent(db, { orgId, locationId, name, role, actorId }) {
  if (!AGENT_ROLES.includes(role)) return { ok: false, code: 'invalid_role' }
  const cleanName = String(name || '').trim()

  let studio
  let peers
  try {
    const [studios, agents] = await Promise.all([orgStudios(db, orgId), liveAgents(db, orgId)])
    studio = studios.find((s) => s.id === locationId && s.active === true)
    peers = agents.filter((a) => a.location_id === locationId)
  } catch (err) {
    logError(SCOPE, 'create: pre-checks failed', { err, organizationId: orgId })
    return { ok: false, code: 'failed' }
  }
  // Every check that can refuse runs BEFORE a login is made, so a refusal
  // leaves nothing behind. The database repeats them for a race.
  if (!studio) return { ok: false, code: 'studio_not_found' }
  if (peers.some((a) => sameName(a.name, cleanName))) return { ok: false, code: 'name_taken' }
  if (peers.length >= MAX_AGENTS_PER_STUDIO) return { ok: false, code: 'limit_reached' }

  const email = `agent+${randomUUID()}@${AGENT_EMAIL_DOMAIN}`
  let authId = null
  try {
    // No password and no user_metadata: nothing to sign in with, and no
    // `invited_for` marker for handle_new_user to mint a staff profile from.
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true, ban_duration: AUTH_BAN_DURATION })
    if (error || !data?.user?.id) throw error || new Error('no user returned')
    authId = data.user.id
  } catch (err) {
    logError(SCOPE, 'create: login not made', { err, organizationId: orgId })
    return { ok: false, code: 'failed' }
  }

  const { error: profileError } = await db.from('profiles').insert({
    id: authId, email, full_name: cleanName, role: 'staff', active: false, is_service_account: true,
  })
  if (profileError) {
    logError(SCOPE, 'create: identity row not written', { err: profileError, organizationId: orgId })
    // Nothing references the login yet, so it can go; a failure to remove it
    // leaves a banned, password-less login with no profile, which is inert.
    try {
      const { error } = await db.auth.admin.deleteUser(authId)
      if (error) logError(SCOPE, 'create: unused login not removed', { err: error })
    } catch (err) {
      logError(SCOPE, 'create: unused login not removed', { err })
    }
    return { ok: false, code: 'failed' }
  }

  const { data: agent, error: agentError } = await db.from('studio_agents').insert({
    profile_id: authId,
    organization_id: orgId,
    location_id: locationId,
    name: cleanName,
    role,
    permissions: {},
    may_read_pay: false,
    daily_spend_cap_cents: DEFAULT_DAILY_SPEND_CAP_CENTS,
    enabled: true,
    created_by: actorId,
    updated_by: actorId,
  }).select(STUDIO_AGENT_COLUMNS).single()
  if (agentError || !agent) {
    const code = insertRefusal(agentError)
    if (code === 'failed') logError(SCOPE, 'create: agent row not written', { err: agentError, organizationId: orgId })
    // Retire the identity row: it may already be named by an audit row, so
    // it is never deleted. deleted_role is REQUIRED with deleted_at (CHECK
    // profiles_tombstone_is_inactive, mig 622): without it the update fails.
    const { error: retireError } = await db.from('profiles')
      .update({ deleted_at: new Date().toISOString(), deleted_role: 'staff', deleted_by: actorId })
      .eq('id', authId)
    if (retireError) logError(SCOPE, 'create: unused identity row not retired', { err: retireError })
    return { ok: false, code }
  }

  return { ok: true, agent: toView(agent, studio.name) }
}

async function findLiveAgent(db, orgId, agentId) {
  const { data, error } = await db.from('studio_agents')
    .select(STUDIO_AGENT_COLUMNS)
    .eq('id', agentId)
    .eq('organization_id', orgId)
    .is('removed_at', null)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the agent: ${error.message}`)
  return data || null
}

/**
 * @param {object} db
 * @param {{ orgId: string, agentId: string, actorId: string,
 *   patch: { name?: string, role?: string, enabled?: boolean, may_read_pay?: boolean, daily_spend_cap_cents?: number, permissions?: object } }} args
 *   Any other key in `patch` (the studio, the organisation, the identity) is ignored: an agent never moves.
 * @returns {Promise<{ ok: true, agent: object } | { ok: false, code: 'not_found' | 'invalid_role' | 'name_taken' | 'failed' }>}
 */
export async function updateAgent(db, { orgId, agentId, patch, actorId }) {
  if (patch?.role !== undefined && !AGENT_ROLES.includes(patch.role)) return { ok: false, code: 'invalid_role' }

  let agent
  let studios
  let peers = []
  try {
    agent = await findLiveAgent(db, orgId, agentId)
    if (!agent) return { ok: false, code: 'not_found' }
    studios = await orgStudios(db, orgId)
    if (patch?.name !== undefined) peers = (await liveAgents(db, orgId)).filter((a) => a.location_id === agent.location_id && a.id !== agent.id)
  } catch (err) {
    logError(SCOPE, 'update: read failed', { err, organizationId: orgId })
    return { ok: false, code: 'failed' }
  }
  const studioName = studios.find((s) => s.id === agent.location_id)?.name

  const changes = {}
  if (patch?.name !== undefined) {
    const cleanName = String(patch.name).trim()
    if (peers.some((a) => sameName(a.name, cleanName))) return { ok: false, code: 'name_taken' }
    changes.name = cleanName
  }
  if (patch?.role !== undefined) changes.role = patch.role
  if (typeof patch?.enabled === 'boolean') changes.enabled = patch.enabled
  if (typeof patch?.may_read_pay === 'boolean') changes.may_read_pay = patch.may_read_pay
  if (Number.isInteger(patch?.daily_spend_cap_cents)) changes.daily_spend_cap_cents = patch.daily_spend_cap_cents
  if (patch?.permissions !== undefined) changes.permissions = sanitizeAgentPermissions(patch.permissions)
  if (Object.keys(changes).length === 0) return { ok: true, agent: toView(agent, studioName) }

  const { data: updated, error } = await db.from('studio_agents')
    .update({ ...changes, updated_by: actorId })
    .eq('id', agent.id)
    .eq('organization_id', orgId)
    .is('removed_at', null)
    .select(STUDIO_AGENT_COLUMNS)
    .maybeSingle()
  if (error) {
    if (error.code === '23505') return { ok: false, code: 'name_taken' }
    logError(SCOPE, 'update: not saved', { err: error, organizationId: orgId })
    return { ok: false, code: 'failed' }
  }
  // Zero rows is not an error to supabase-js: the agent was removed between
  // the read and the write.
  if (!updated) return { ok: false, code: 'not_found' }

  if (changes.name !== undefined) {
    // History shows the identity row's name. The agent row is the truth; a
    // failure here is logged and the next rename repairs it.
    const { error: nameError } = await db.from('profiles').update({ full_name: changes.name }).eq('id', agent.profile_id)
    if (nameError) logError(SCOPE, 'update: identity name not updated', { err: nameError })
  }
  return { ok: true, agent: toView(updated, studioName) }
}

/**
 * Remove an agent: switched off and marked removed, for good. Its rows stay,
 * so history keeps naming it.
 * @returns {Promise<{ ok: true } | { ok: false, code: 'not_found' | 'failed' }>}
 */
export async function removeAgent(db, { orgId, agentId, actorId }) {
  const { data, error } = await db.from('studio_agents')
    .update({ enabled: false, removed_at: new Date().toISOString(), removed_by: actorId, updated_by: actorId })
    .eq('id', agentId)
    .eq('organization_id', orgId)
    .is('removed_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    logError(SCOPE, 'remove: not saved', { err: error, organizationId: orgId })
    return { ok: false, code: 'failed' }
  }
  return data ? { ok: true } : { ok: false, code: 'not_found' }
}

/**
 * The organisation of one agent, read ONLY inside the organisations the
 * caller administers, so an id elsewhere answers exactly like an id that does
 * not exist. `adminOrgIds` null means a master (every organisation); an empty
 * list finds nothing. A removed agent still resolves: updateAgent/removeAgent
 * answer not_found for it.
 *
 * @param {object} db
 * @param {{ agentId: string, adminOrgIds: string[] | null }} args
 * @returns {Promise<string | null>}
 * @throws when the read fails
 */
export async function agentOrganizationFor(db, { agentId, adminOrgIds }) {
  if (!uuidLike.safeParse(agentId).success) return null
  if (Array.isArray(adminOrgIds) && adminOrgIds.length === 0) return null
  let query = db.from('studio_agents').select('organization_id').eq('id', agentId)
  if (Array.isArray(adminOrgIds)) query = query.in('organization_id', adminOrgIds)
  const { data, error } = await query.maybeSingle()
  if (error) throw new Error(`Failed to load the agent: ${error.message}`)
  return data?.organization_id ?? null
}
