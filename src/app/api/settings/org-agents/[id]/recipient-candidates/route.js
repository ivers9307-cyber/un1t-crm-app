import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { JOB_KIND_KEYS } from '@/lib/studio-agents/jobs/index.js'
import { recipientCandidates } from '@/lib/studio-agents/recipients'
import { refuseNonAdmin } from '../../_shared'
import { agentForAdmin, json, notFound } from '../jobs/_shared'

// MCPAGENT.2 — who can be put on a job's list (spec 2.6): the people
// assigned at the agent's own studio who hold Contacts there now. Organisation
// admins only. The studio is the agent's, never one named by the caller, and
// no email address leaves the server: a person is picked by id.
// BIZBRIEF.1 — `?kind=` names the job kind being set up: a kind that asks for
// one more permission (the business brief) lists only people who hold it too.
// A kind that is not one of the fixed kinds is refused, never ignored.

// GET /api/settings/org-agents/[id]/recipient-candidates?kind=<job kind>
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params, request }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  const kind = new URL(request.url).searchParams.get('kind')
  if (kind !== null && !JOB_KIND_KEYS.includes(kind)) {
    return json({ success: false, error: 'That is not a kind of job.' }, 400)
  }

  try {
    const found = await agentForAdmin(db, user, params?.id)
    if (!found) return notFound()
    return json({ success: true, data: { candidates: await recipientCandidates(db, found.studio, { kind }) } })
  } catch (error) {
    logError('org-agent-jobs', 'recipient candidates failed', { error })
    return json({ success: false, error: 'Could not load the people just now.' }, 500)
  }
})
