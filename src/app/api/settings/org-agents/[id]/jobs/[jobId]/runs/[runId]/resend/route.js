import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { logError } from '@/lib/log'
import { resendBrief } from '@/lib/studio-agents/job-manage'
import { refuseNonAdmin } from '../../../../../../_shared'
import { agentForAdmin, json, notFound, jobRefusal, ResendBriefSchema } from '../../../../_shared'

// BRIEFRESEND.1 — "Send again": a run's stored brief, emailed again to ONE
// person on the job's list. Organisation admins only. No model is called and
// the run is not changed; the person is judged as the scheduled send judges
// them, so a brief never reaches anyone it would not have gone to. The brief
// itself never comes back in the answer: only the person's name.

// POST /api/settings/org-agents/[id]/jobs/[jobId]/runs/[runId]/resend
export const POST = withAuth({ permission: null, location: false }, async ({ request, user, db, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let found
  try {
    found = await agentForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agent-jobs', 'resend lookup failed', { error })
    return json({ success: false, error: 'Could not send the brief just now.' }, 500)
  }
  if (!found) return notFound()

  const validation = await validateBody(request, ResendBriefSchema)
  if (!validation.ok) return validation.response

  const result = await resendBrief(db, {
    agent: found.agent, studio: found.studio, jobId: params.jobId, runId: params.runId, profileId: validation.data.profile_id,
  })
  if (!result.ok) {
    if (result.code === 'failed') return json({ success: false, error: 'Could not send the brief just now.' }, 500)
    return jobRefusal(result.code)
  }
  return json({ success: true, data: { sent_to: result.full_name } })
})
