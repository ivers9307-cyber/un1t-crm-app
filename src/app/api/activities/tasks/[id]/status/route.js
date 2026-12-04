// POST /api/activities/tasks/[id]/status — move a task between the /activities
// columns (list toggle, board drag). C148 ACTWRITEGATEWEB.1: this was a
// browser-client update judged by RLS on the PHONE Tasks or Pipeline key; it
// is judged here on the WEB rule at the task's own studio
// (canWriteActivitiesAt; src/lib/activity-web-writes.js). The done/status
// trigger (sync_activity_done_status) keeps `done` and `completed_at` in step.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { activitiesWriteForbiddenAnywhere, loadTaskForWebWrite, setTaskStatus } from '@/lib/activity-web-writes'

const StatusSchema = z.object({
  status: z.enum(['todo', 'in_progress', 'done', 'cancelled']),
})

// withAuth only signs the caller in; the coarse "can write activities
// anywhere" check, the body and the task's own studio run below, as before.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const coarse = activitiesWriteForbiddenAnywhere(user)
  if (coarse) return coarse

  const validation = await validateBody(request, StatusSchema)
  if (!validation.ok) return validation.response
  const { status } = validation.data

  const { response, task } = await loadTaskForWebWrite(db, user, params.id)
  if (response) return response

  // MCPWRITES.1 — the pinned write lives in setTaskStatus, shared with the
  // staff MCP tool. Pinned to the studio the gate judged: a row moved between
  // the read and the write matches nothing (404) instead of being written
  // unjudged.
  const result = await setTaskStatus(db, { taskId: task.id, locationId: task.location_id, status })
  if (!result.ok && result.code === 'write_failed') {
    return NextResponse.json({ success: false, error: 'Could not change the task. Try again.' }, { status: 500 })
  }
  if (!result.ok) {
    return NextResponse.json({ success: false, error: 'This task no longer exists. Reload the page.' }, { status: 404 })
  }
  return NextResponse.json({ success: true, data: result.task })
})
