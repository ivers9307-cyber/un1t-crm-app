import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { adminOrganizationIds } from '@/lib/org-admin'
import { logError } from '@/lib/log'
import { updateAgent, removeAgent, agentOrganizationFor } from '@/lib/studio-agents/manage'
import { UpdateAgentSchema, json, notFound, refusal, refuseNonAdmin } from '../_shared'

// MCPAGENT.1 — edit or remove one studio agent. Organisation admins only.
// The agent's own organisation decides access: an id in an organisation the
// caller does not administer answers the same 404 as an id that does not
// exist, so ids cannot be probed.

/** The organisation of this agent IF the caller administers it, else null. */
function agentOrgForAdmin(db, user, id) {
  const isMaster = Boolean(user?.isMaster || user?.role === 'master')
  return agentOrganizationFor(db, { agentId: id, adminOrgIds: isMaster ? null : adminOrganizationIds(user) })
}

// PATCH /api/settings/org-agents/[id]
export const PATCH = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let orgId
  try {
    orgId = await agentOrgForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agents', 'PATCH lookup failed', { error })
    return json({ success: false, error: 'Could not save the agent just now.' }, 500)
  }
  if (!orgId) return notFound()

  const validation = await validateBody(request, UpdateAgentSchema)
  if (!validation.ok) return validation.response

  const result = await updateAgent(db, { orgId, agentId: params.id, patch: validation.data, actorId: user.id })
  if (!result.ok) return refusal(result.code)
  return json({ success: true, data: { agent: result.agent } })
})

// DELETE /api/settings/org-agents/[id] — remove (never a row delete)
export const DELETE = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let orgId
  try {
    orgId = await agentOrgForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agents', 'DELETE lookup failed', { error })
    return json({ success: false, error: 'Could not remove the agent just now.' }, 500)
  }
  if (!orgId) return notFound()

  const result = await removeAgent(db, { orgId, agentId: params.id, actorId: user.id })
  if (!result.ok) return refusal(result.code)
  return json({ success: true })
})
