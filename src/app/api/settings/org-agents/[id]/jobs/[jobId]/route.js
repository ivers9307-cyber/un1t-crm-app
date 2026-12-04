import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { logError } from '@/lib/log'
import { updateJob, removeJob } from '@/lib/studio-agents/job-manage'
import { refuseNonAdmin } from '../../../_shared'
import { UpdateJobSchema, agentForAdmin, json, notFound, jobRefusal } from '../_shared'

// MCPAGENT.2 — edit or remove one job of one studio agent. Organisation
// admins only. An agent in an organisation the caller does not administer is
// the same 404 as one that does not exist; a job that is not this agent's is
// the same 404 as a job that does not exist.

// PATCH /api/settings/org-agents/[id]/jobs/[jobId]
export const PATCH = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let found
  try {
    found = await agentForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agent-jobs', 'PATCH lookup failed', { error })
    return json({ success: false, error: 'Could not save the job just now.' }, 500)
  }
  if (!found) return notFound()

  const validation = await validateBody(request, UpdateJobSchema)
  if (!validation.ok) return validation.response

  const result = await updateJob(db, {
    agent: found.agent, studio: found.studio, jobId: params.jobId, patch: validation.data, actorId: user.id,
  })
  if (!result.ok) return jobRefusal(result.code, { kind: result.kind })
  return json({ success: true, data: { job: result.job } })
})

// DELETE /api/settings/org-agents/[id]/jobs/[jobId] — remove (never a row delete)
export const DELETE = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let found
  try {
    found = await agentForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agent-jobs', 'DELETE lookup failed', { error })
    return json({ success: false, error: 'Could not remove the job just now.' }, 500)
  }
  if (!found) return notFound()

  const result = await removeJob(db, { agent: found.agent, jobId: params.jobId, actorId: user.id })
  if (!result.ok) return jobRefusal(result.code, { kind: result.kind })
  return json({ success: true })
})
