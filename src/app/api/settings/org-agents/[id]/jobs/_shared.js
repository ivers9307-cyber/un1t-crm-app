// MCPAGENT.2 — what the job routes of one agent share: the body schemas, how
// the agent in the URL is found and how a refusal reads.
//
// The agent decides access, exactly as on /api/settings/org-agents/[id]: it
// is read only inside the organisations the caller administers, so an agent
// elsewhere answers the same 404 as an id that does not exist. A job is then
// only ever read together with that agent's id (job-manage.js), so a job of
// another agent is a 404 too.

import { z } from 'zod'
import { adminOrganizationIds } from '@/lib/org-admin'
import { uuidLike } from '@/lib/validate'
import { MAX_JOBS_PER_AGENT, MAX_RECIPIENTS_PER_JOB } from '@/lib/studio-agents/constants'
import { JOB_KIND_KEYS, kindReaderPermission } from '@/lib/studio-agents/jobs/index.js'
import { WEB_PERMISSIONS } from 'shared/permissions'
import { loadJobAgent } from '@/lib/studio-agents/job-manage'
import { json, notFound } from '../../_shared'

const kind = z.enum(JOB_KIND_KEYS)
// A wall-clock time at the agent's studio, 'HH:MM'.
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be a time like 07:30')
// ISO weekdays: 1 (Monday) to 7 (Sunday), at least one, none twice.
const days = z.array(z.number().int().min(1).max(7)).min(1).max(7)
  .refine((list) => new Set(list).size === list.length, 'A day can be listed once')
// People are picked by id. Never an address.
const recipientIds = z.array(uuidLike).max(MAX_RECIPIENTS_PER_JOB)

export const CreateJobSchema = z.object({
  kind,
  local_time: localTime,
  days,
  recipient_ids: recipientIds.optional(),
  send_when_empty: z.boolean().optional(),
  enabled: z.boolean().optional(),
})

// Unknown keys (agent_id above all) are dropped by zod: a job never moves.
// The library ignores them a second time.
// Who a stored brief is sent to again: one person, by id. Never an address.
export const ResendBriefSchema = z.object({ profile_id: uuidLike })

export const UpdateJobSchema = z.object({
  kind: kind.optional(),
  local_time: localTime.optional(),
  days: days.optional(),
  recipient_ids: recipientIds.optional(),
  send_when_empty: z.boolean().optional(),
  enabled: z.boolean().optional(),
})

/**
 * The live agent in the URL and its studio IF the caller administers its
 * organisation, else null (the route answers 404).
 * @throws when a read fails
 */
export function agentForAdmin(db, user, agentId) {
  const isMaster = Boolean(user?.isMaster || user?.role === 'master')
  return loadJobAgent(db, { agentId, adminOrgIds: isMaster ? null : adminOrganizationIds(user) })
}

export const jobNotFound = () => json({ success: false, error: 'Job not found' }, 404)

const REFUSALS = Object.freeze({
  invalid_recipient: [400, null],
  limit_reached: [409, `An agent can have up to ${MAX_JOBS_PER_AGENT} jobs.`],
  agent_off: [409, 'Switch the agent on before running a job.'],
  job_off: [409, 'Switch the job on before running it.'],
  run_not_found: [404, 'Run not found'],
  no_brief: [409, 'This run has no brief to send.'],
  agent_access_off: [409, 'Switch Agent access on before sending a brief.'],
  not_on_list: [409, 'That person is not on this job\'s list, or can no longer be sent the brief.'],
  send_failed: [502, 'The email could not be sent just now.'],
  failed: [500, 'Could not save the job just now.'],
})

// What a person on the list must hold, by the job's kind: Contacts, and for a
// kind that asks for one more permission (the business brief) that one too,
// by the name the permissions screen shows.
function invalidRecipientMessage(kind) {
  const extra = kindReaderPermission(kind)
  const label = extra ? WEB_PERMISSIONS.find((permission) => permission.key === extra)?.label ?? extra : null
  return `Everyone on the list must work at this studio and have ${label ? `Contacts and ${label}` : 'Contacts'} there.`
}

/**
 * A library refusal as a response. `not_found` is the same 404 as an unknown job id.
 * @param {string} code
 * @param {{ kind?: string | null }} [detail] the job's kind, for a refused list
 */
export function jobRefusal(code, { kind = null } = {}) {
  if (code === 'not_found') return jobNotFound()
  if (code === 'invalid_recipient') return json({ success: false, error: invalidRecipientMessage(kind) }, 400)
  const [status, error] = REFUSALS[code] || REFUSALS.failed
  return json(status === 409 ? { success: false, error, code } : { success: false, error }, status)
}

export { json, notFound }
