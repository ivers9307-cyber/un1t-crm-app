import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { logError } from '@/lib/log'
import { JOB_KINDS } from '@/lib/studio-agents/jobs/index.js'
import { listJobs, createJob } from '@/lib/studio-agents/job-manage'
import { WEB_PERMISSIONS } from 'shared/permissions'
import { refuseNonAdmin } from '../../_shared'
import { CreateJobSchema, agentForAdmin, json, notFound, jobRefusal } from './_shared'

// MCPAGENT.2 — the jobs of one studio agent (public.agent_jobs, mig 889): a
// kind, a time on the studio's clock, the days and the people it is emailed
// to. Organisation admins only. The tables are closed to clients, so these
// service-role routes are their only readers and writers; the agent in the
// URL is read only inside the organisations the caller administers and every
// job query names that agent.

// The name a person sees for a web permission ("Dashboard · Business"), or null.
const permissionLabel = (key) => (key ? WEB_PERMISSIONS.find((permission) => permission.key === key)?.label ?? key : null)

// withAuth only signs the caller in; the organisation checks run here.

// GET /api/settings/org-agents/[id]/jobs
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  try {
    const found = await agentForAdmin(db, user, params?.id)
    if (!found) return notFound()
    const jobs = await listJobs(db, found.agent, { studio: found.studio })
    // The kinds a job can be, for the picker: the label and what it is, never
    // the instructions given to the model.
    const kinds = JOB_KINDS.map(({ key, label, description, readerPermission }) => ({
      key, label, description, reader_permission_label: permissionLabel(readerPermission),
    }))
    return json({ success: true, data: { jobs, kinds } })
  } catch (error) {
    logError('org-agent-jobs', 'GET failed', { error })
    return json({ success: false, error: 'Could not load the jobs just now.' }, 500)
  }
})

// POST /api/settings/org-agents/[id]/jobs — give the agent a job
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const refused = refuseNonAdmin(user)
  if (refused) return refused

  let found
  try {
    found = await agentForAdmin(db, user, params?.id)
  } catch (error) {
    logError('org-agent-jobs', 'POST lookup failed', { error })
    return json({ success: false, error: 'Could not save the job just now.' }, 500)
  }
  if (!found) return notFound()

  const validation = await validateBody(request, CreateJobSchema)
  if (!validation.ok) return validation.response

  const result = await createJob(db, { agent: found.agent, studio: found.studio, input: validation.data, actorId: user.id })
  if (!result.ok) return jobRefusal(result.code, { kind: result.kind })
  return json({ success: true, data: { job: result.job } }, 201)
})
