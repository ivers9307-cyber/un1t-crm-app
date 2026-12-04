import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { validateBody } from '@/lib/validate'
import { timeOffStatusSchema, uuidLike } from '@/lib/schemas'
import { decideTimeOffRequest } from '@/lib/time-off-request'

const TimeOffReviewSchema = z.object({
  status: timeOffStatusSchema,
  review_note: z.string().max(2000).nullable().optional(),
  // LEAVECANCEL.1 — the requester's optional reason when `cancelled` on their
  // own approved leave becomes an ask. Ignored on every other path.
  cancel_request_note: z.string().max(2000).nullable().optional(),
})

// PUT /api/schedule/time-off/:id — Approve, reject, or cancel a request
export async function PUT(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  // LEAVECANCEL.1 — a malformed id used to reach Postgres and come back as a
  // 500 with raw text (22P02). It is the same 404 as a missing id.
  if (!uuidLike.safeParse(params.id).success) {
    return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 })
  }

  const validation = await validateBody(request, TimeOffReviewSchema)
  if (!validation.ok) return validation.response

  // MCPWRITES.1 — the decision itself (who may act, the cancel ask, the owner
  // guard, the pinned write, the notices, the clashes) lives in
  // src/lib/time-off-request.js, shared with the staff MCP tool.
  const db = createServerClient()
  const result = await decideTimeOffRequest(db, user, params.id, validation.data)
  return NextResponse.json(result.body, { status: result.status })
}
