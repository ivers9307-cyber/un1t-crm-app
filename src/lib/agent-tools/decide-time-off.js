// MCPWRITES.1 — `decide_time_off`: approve or reject a pending time-off
// request, or cancel your own pending one. The write is decideTimeOffRequest
// (src/lib/time-off-request.js), the function behind the CRM's Time Off page
// (PUT /api/schedule/time-off/[id]): the contractor rule, the expired-request
// rule, the allowance seeding, the write pinned to the status it read, the
// notice to the requester and the roster clashes are all its.
//
// This tool is NARROWER than the page, on purpose:
//   • the request must be filed at the studio the tool acts at (the page also
//     lets an approver at another of the requester's studios decide);
//   • only a PENDING request. Taking approved leave out of force, reopening a
//     decided request and a manager asking an owner to cancel their own
//     approved leave stay on the page. The shared function is told
//     `expectStatus: 'pending'`, so a request approved between the check here
//     and its own read is a conflict, never one of those paths.
//   • approve / reject: manager tier at the studio AND the time-off approval
//     permission there (the page asks for both), never your own request.
//   • cancel: your own request only.
// A request at another studio and a random uuid are one not_found, and so is
// someone else's request for a caller who is not manager tier here.
// Gate: any member (the decision depends on whose request it is).

import { z } from 'zod'
import { defineTool, ToolRefusal } from './registry.js'
import { timeOffBody, timeOffRow } from './_time-off-result.js'
import { isManagerAt } from '@/lib/mcp/context'
import { canDecideTimeOff } from '@/lib/time-off-leave'
import { decideTimeOffRequest } from '@/lib/time-off-request'
import { uuidLike } from '@/lib/schemas'

const STATUS = { approve: 'approved', reject: 'rejected', cancel: 'cancelled' }

/** May this person approve or reject time off filed at this studio? */
export function canDecideTimeOffAt(user, studioId) {
  return isManagerAt(user, studioId) && canDecideTimeOff(user, studioId)
}

export default defineTool({
  name: 'decide_time_off',
  title: 'Decide time off',
  description: 'Approve or reject a pending time-off request filed at the studio, or cancel your own pending '
    + 'request (get the request id from get_time_off with status "pending"). Approving and rejecting need the '
    + 'time-off approval permission and are never allowed on your own request; the requester is notified. An '
    + 'approval reports shifts the person is still rostered on during the leave. Leave that is already approved '
    + 'cannot be changed here. This writes to the CRM and notifies people: confirm the request and the decision '
    + 'with the user first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio. The request must be filed here.'),
    request_id: uuidLike.describe('The time-off request (get_time_off).'),
    decision: z.enum(['approve', 'reject', 'cancel']).describe('approve or reject someone else\'s request; cancel your own.'),
    note: z.string().trim().max(2000).optional().describe('A note to the requester, for approve or reject.'),
  }),
  gate: () => true,
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const notFound = new ToolRefusal('not_found', 'Time-off request not found at this studio.')

    const { data: existing, error } = await db.from('time_off_requests')
      .select('id, profile_id, status')
      .in('id', [input.request_id])
      .eq('location_id', studio.id)
      .maybeSingle()
    if (error) throw new Error(`Failed to load the time-off request: ${error.message}`)
    if (!existing) throw notFound

    const own = existing.profile_id === user.id
    if (input.decision === 'cancel') {
      // Someone else's request: a manager is told what to do instead; anyone
      // else is not told the request exists.
      if (!own) {
        if (!isManagerAt(user, studio.id)) throw notFound
        throw new ToolRefusal('forbidden', 'Only your own request can be cancelled here. To turn a colleague\'s request down, reject it.')
      }
      if (existing.status === 'approved') {
        throw new ToolRefusal('conflict', 'This leave is already approved. Cancel approved leave on the Time Off page in the CRM.')
      }
    } else {
      if (own) throw new ToolRefusal('forbidden', 'You cannot decide your own time-off request.')
      if (!isManagerAt(user, studio.id)) throw notFound
      if (!canDecideTimeOffAt(user, studio.id)) {
        throw new ToolRefusal('forbidden', 'The permission to approve or reject time off is not held at this studio.')
      }
    }
    if (existing.status !== 'pending') {
      throw new ToolRefusal('conflict', `This request is ${existing.status}, not pending. A decided request is changed on the Time Off page in the CRM.`)
    }

    const body = timeOffBody(await decideTimeOffRequest(db, user, existing.id, {
      status: STATUS[input.decision],
      review_note: input.decision === 'cancel' ? null : (input.note || null),
    }, { expectStatus: 'pending' }), 'Failed to decide the time-off request')

    return {
      success: true,
      request: timeOffRow(body.data),
      ...(input.decision === 'approve' ? {
        // Approving leave does not touch the roster: these are shifts the
        // person is still on during it, to fix in the CRM.
        roster_clashes: (body.clashes || []).length,
        ...(body.clashes_error ? { roster_clashes_unread: true } : {}),
      } : {}),
    }
  },
})
