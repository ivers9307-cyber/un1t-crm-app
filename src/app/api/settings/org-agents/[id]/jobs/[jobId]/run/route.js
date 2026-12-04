import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { requestRun } from '@/lib/studio-agents/job-manage'
import { refuseNonAdmin } from '../../../../_shared'
import { agentForAdmin, json, notFound, jobRefusal } from '../../_shared'

// MCPAGENT.2 — "Run now" (spec 2.4). Organisation admins only. The route
// only stamps the request on the job; the run-agent-jobs cron picks it up on
// its next pass as a `manual` run, which does not use up the day's scheduled
// run. Nothing runs, and no model is called, inside this request.

// POST /api/settings/org-agents/[id]/jobs/[jobId]/run
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let found
  try {
    found = await agentForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agent-jobs', 'run lookup failed', { error })
    return json({ success: false, error: 'Could not queue the run just now.' }, 500)
  }
  if (!found) return notFound()

  const result = await requestRun(db, { agent: found.agent, jobId: params.jobId, actorId: user.id })
  if (!result.ok) {
    if (result.code === 'failed') return json({ success: false, error: 'Could not queue the run just now.' }, 500)
    return jobRefusal(result.code)
  }
  return json({ success: true, data: { queued_at: result.queued_at } })
})
