import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { logError } from '@/lib/log'
import { listAgents, createAgent } from '@/lib/studio-agents/manage'
import { CreateAgentSchema, adminOrgId, json, refusal, refuseNonAdmin } from './_shared'

// MCPAGENT.1 — the organisation's studio agents (public.studio_agents, mig
// 880): agents the CRM runs as a studio, not as a person. Organisation admins
// only, the org-mcp posture. The table is closed to clients, so these
// service-role routes are its only readers and writers; every query is
// scoped to the organisation the caller administers.

// withAuth only signs the caller in; the organisation checks run here.

// GET /api/settings/org-agents?organization_id=xxx
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused
  const orgId = adminOrgId(user, new URL(request.url).searchParams.get('organization_id'))
  if (!orgId) return json({ success: false, error: 'No organisation access' }, 403)

  try {
    return json({ success: true, data: { organization_id: orgId, agents: await listAgents(db, orgId) } })
  } catch (error) {
    logError('org-agents', 'GET failed', { error, organizationId: orgId })
    return json({ success: false, error: 'Could not load the agents just now.' }, 500)
  }
})

// POST /api/settings/org-agents — create an agent at one studio
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  const validation = await validateBody(request, CreateAgentSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const orgId = adminOrgId(user, body.organization_id)
  if (!orgId) return json({ success: false, error: 'No organisation access' }, 403)

  const result = await createAgent(db, {
    orgId, locationId: body.location_id, name: body.name, role: body.role, actorId: user.id,
  })
  if (!result.ok) return refusal(result.code)
  return json({ success: true, data: { agent: result.agent } }, 201)
})
