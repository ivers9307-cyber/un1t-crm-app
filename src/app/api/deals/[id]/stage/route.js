// POST /api/deals/[id]/stage — manual stage move on a MANUAL board.
//
// WAITLIST.2. The session-authed move behind drag-drop on the web board and
// the phone. (Its API-key sibling, PUT /api/deals/[id], was retired in
// RETIRE.2.) It resolves a location-scoped stage and fires the STAGETRIG.1
// sequence trigger.
//
// Authorization: session + the `pipeline` permission (the same gate as the
// board), THEN an explicit in-location check on the deal. The service-role
// client bypasses RLS, so this chain IS the access control (repo invariant),
// and an unknown or out-of-scope id answers 404 rather than 403 so ids cannot
// be enumerated.
//
// It REFUSES a derived pipeline. FUNNEL.1 removed drag-drop from the derived
// board because the classifier (webhook + nightly cron) owns every column
// there; accepting a move would hand the operator a card that walks back
// overnight, which is the exact failure that removal prevented. mode='manual'
// is the fence (mig 594) and this is where the API honours it.
//
// The target stage must also live on the deal's OWN board, not merely its own
// location: Hatch runs two boards at one location, so a location filter alone
// would let a waitlist card be parked in a gym column.
//
// stage_entered_at needs no code here — mig 458's trg_deal_stage_entered
// BEFORE-UPDATE trigger stamps it on any stage_id change, from any writer.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { moveDealStage } from '@/lib/deal-stage-move'

export const runtime = 'nodejs'

const StageMoveSchema = z.object({ stage_id: uuidLike })

export async function POST(request, props) {
  const params = await props.params
  const { id } = params

  if (!uuidLike.safeParse(id).success) {
    return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  }

  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  if (!hasPermissionAtAnyLocation(user, 'pipeline')) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  const validation = await validateBody(request, StageMoveSchema)
  if (!validation.ok) return validation.response
  const { stage_id: stageId } = validation.data

  const db = createServerClient()

  const { data: deal } = await db
    .from('deals')
    .select('id, location_id, contact_id, stage_id, pipeline_id')
    .eq('id', id)
    .maybeSingle()
  if (!deal) {
    return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  }

  const guard = assertLocationAccessOr404(user, deal.location_id)
  if (guard) return guard
  // ROLESWEEP.1c — `pipeline` judged at the deal's location, not the active studio.
  if (!hasPermissionForLocation(user, deal.location_id, 'pipeline')) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  // MCPWRITES.1 — the board checks, the write, the sequence trigger and the
  // audit event live in src/lib/deal-stage-move.js, shared with the staff MCP
  // tool. The answers below are this route's, unchanged.
  const result = await moveDealStage(db, { deal, stageId, actor: user, request })
  if (!result.ok) {
    if (result.code === 'write_failed') {
      return NextResponse.json({ success: false, error: result.message }, { status: 500 })
    }
    return NextResponse.json({ success: false, error: result.code }, { status: 400 })
  }
  return NextResponse.json({ success: true, data: { moved: result.moved, stage_id: result.stage.id } })
}
