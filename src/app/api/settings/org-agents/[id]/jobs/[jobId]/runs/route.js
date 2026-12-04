import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { runHistory } from '@/lib/studio-agents/job-manage'
import { refuseNonAdmin } from '../../../../_shared'
import { agentForAdmin, json, notFound, jobRefusal } from '../../_shared'

// MCPAGENT.2 — a job's history (spec 2.6): its last 30 runs (when, outcome,
// cost, people emailed) and the tools each run called (name, worked or error
// code, duration). Organisation admins only. The stored brief carries member
// names and is never answered here; the Briefs page is where a brief is read.

// GET /api/settings/org-agents/[id]/jobs/[jobId]/runs
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let found
  try {
    found = await agentForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agent-jobs', 'history lookup failed', { error })
    return json({ success: false, error: 'Could not load the history just now.' }, 500)
  }
  if (!found) return notFound()

  const result = await runHistory(db, { agent: found.agent, jobId: params.jobId })
  if (!result.ok) {
    if (result.code === 'failed') return json({ success: false, error: 'Could not load the history just now.' }, 500)
    return jobRefusal(result.code)
  }
  return json({ success: true, data: { runs: result.runs } })
})
