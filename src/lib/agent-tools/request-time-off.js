// MCPWRITES.1 — `request_time_off`: ask for time off, or (for someone who
// approves time off at the studio) record leave for a colleague. The write is
// fileTimeOffRequest (src/lib/time-off-request.js), the function behind the
// CRM's own form (POST /api/schedule/time-off), so every rule is the same: at
// most a year, no overlap with an existing request, the types a contractor may
// take, working days only, the holiday balance with pending days counted, one
// row per calendar year.
//
// The caller's own request is filed PENDING at this studio and the approvers
// are told: it still needs a decision, from the CRM or from decide_time_off.
// With another person's profile_id the shared function asks that the caller
// can approve time off AT THIS STUDIO and that the person is on this studio's
// staff, and records the leave approved, as the CRM's form does.
// 'unavailable' is not a request (it lives in My availability), so it is not
// offered. Gate: any member of the studio, as in the CRM.

import { z } from 'zod'
import { defineTool } from './registry.js'
import { timeOffBody, timeOffRow } from './_time-off-result.js'
import { fileTimeOffRequest } from '@/lib/time-off-request'
import { isRealCalendarDate, uuidLike } from '@/lib/schemas'

const day = (what) => z.string().refine(isRealCalendarDate, `${what} must be a real calendar date, YYYY-MM-DD`)

export default defineTool({
  name: 'request_time_off',
  title: 'Request time off',
  description: 'File a time-off request at the studio for the signed-in person: holiday, sick, unpaid or other, '
    + 'from start to end (both included). It is filed as pending and the approvers are notified; it is not '
    + 'approved by this call. Someone who approves time off at the studio may pass a colleague\'s profile_id '
    + '(list_staff) to record leave for them, which is approved at once and tells that person. The result gives '
    + 'the working days charged. This writes to the CRM and notifies people: confirm the type and dates with the '
    + 'user first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio. The request is filed here.'),
    type: z.enum(['holiday', 'sick', 'unpaid', 'other']).describe('The kind of leave.'),
    start: day('start').describe('First day off, YYYY-MM-DD.'),
    end: day('end').describe('Last day off, YYYY-MM-DD (the same as start for one day).'),
    reason: z.string().trim().max(2000).optional().describe('An optional note for the approver.'),
    profile_id: uuidLike.optional().describe('Only when recording leave for a colleague (list_staff). Omit for the caller\'s own request.'),
  }),
  gate: () => true,
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const body = timeOffBody(await fileTimeOffRequest(db, user, {
      type: input.type,
      start_date: input.start,
      end_date: input.end,
      reason: input.reason || null,
      location_id: studio.id,
      profile_id: input.profile_id,
    }), 'Failed to file the time-off request')

    const rows = body.data_all?.length ? body.data_all : [body.data]
    const forColleague = !!input.profile_id && input.profile_id !== user.id
    return {
      success: true,
      studio: { id: studio.id, name: studio.name },
      recorded_for_colleague: forColleague,
      // A range across 31 December is one request per year.
      requests: rows.map(timeOffRow),
      ...(forColleague ? { roster_clashes: (body.clashes || []).length } : {}),
    }
  },
})
