// MCPAGENT.1 — what the org-agents routes share: who may manage agents, the
// body schemas and how a refusal reads.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isOrgAdminSomewhere, resolveAdminOrgId } from '@/lib/org-admin'
import { uuidLike } from '@/lib/validate'
import { AGENT_ROLES, MAX_DAILY_SPEND_CAP_CENTS } from '@/lib/studio-agents/constants'

const name = z.string().trim().min(2).max(60)
const role = z.enum(AGENT_ROLES)

export const CreateAgentSchema = z.object({
  organization_id: uuidLike.optional(),
  location_id: uuidLike,
  name,
  role,
})

// Unknown keys (location_id, organization_id, profile_id…) are dropped by
// zod: an agent never moves. The library ignores them a second time.
export const UpdateAgentSchema = z.object({
  name: name.optional(),
  role: role.optional(),
  enabled: z.boolean().optional(),
  may_read_pay: z.boolean().optional(),
  daily_spend_cap_cents: z.number().int().min(0).max(MAX_DAILY_SPEND_CAP_CENTS).optional(),
  permissions: z.record(z.string(), z.boolean()).optional(),
})

export const json = (body, status = 200) => NextResponse.json(body, { status })
export const notFound = () => json({ success: false, error: 'Agent not found' }, 404)

/** Organisation admins only (a master, or an org_admin grant): a studio owner is not one. */
export function refuseNonAdmin(user) {
  if (isOrgAdminSomewhere(user)) return null
  return json({ success: false, error: 'Only organisation admins can manage agents' }, 403)
}

/** The organisation the caller administers (the requested one, else their active one), or null. */
export const adminOrgId = (user, requested) => resolveAdminOrgId(user, requested || null).orgId || null

const REFUSALS = Object.freeze({
  studio_not_found: [404, 'Studio not found'],
  invalid_role: [400, 'An agent cannot hold that role.'],
  name_taken: [409, 'Another agent at this studio already has that name.'],
  limit_reached: [409, 'A studio can have up to 5 agents.'],
  failed: [500, 'Could not save the agent just now.'],
})

/** A library refusal as a response. `not_found` is the same 404 as an unknown id. */
export function refusal(code) {
  if (code === 'not_found') return notFound()
  const [status, error] = REFUSALS[code] || REFUSALS.failed
  return json(status === 409 ? { success: false, error, code } : { success: false, error }, status)
}
