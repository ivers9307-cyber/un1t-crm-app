// POST /api/contacts/[id]/pipeline-status — operator "Cold" dismissal.
//
// FUNNEL.4 — take a lead off the pipeline ({ cold: true }) or return them to
// it ({ cold: false }). Reserved for a lead not worth selling to / who said
// they're not interested. Sets/clears contacts.pipeline_dismissed_at, then
// re-places the deal immediately (ensureDealForContact runs the classifier)
// so the board reflects the change without waiting for the nightly cron. The
// classifier auto-revives a cold lead the moment they attend a class after
// the dismissal — no un-cold click needed if they simply come back and train.
//
// HATCHCOLD.2 — `location_id` names the board's studio. At the contact's home
// studio (or with no location_id) the stamp is contacts.pipeline_dismissed_at;
// at any other studio it is that studio's contact_pipeline_dismissals row (mig
// 777), and the contact must hold an open deal there.
//
// Authorization: session + `pipeline` permission (same gate as the board),
// THEN an explicit in-location check on the contact. Service-role client
// bypasses RLS, so this guard IS the access control (repo invariant).

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { setPipelineCold, PIPELINE_SNAPSHOT_COLS } from '@/lib/pipeline-cold'

export const runtime = 'nodejs'

const PipelineStatusSchema = z.object({
  // true → mark Cold (dismiss); false → return to the pipeline (clear).
  cold: z.boolean(),
  // HATCHCOLD.2 — the studio whose board Cold was pressed on. Omitted = the
  // contact's home studio (the contact page). Never trusted on its own: a
  // studio other than home needs an open deal for this contact there.
  location_id: uuidLike.optional(),
})

const SNAPSHOT_COLS = PIPELINE_SNAPSHOT_COLS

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

  const validation = await validateBody(request, PipelineStatusSchema)
  if (!validation.ok) return validation.response
  const { cold, location_id: requestedLocationId } = validation.data

  const db = createServerClient()

  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select(SNAPSHOT_COLS)
    .eq('id', id)
    .single()

  if (contactErr || !contact) {
    return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 })
  }

  // HATCHCOLD.2 — Cold applies on the board it was pressed from. The home
  // studio's Cold is contacts.pipeline_dismissed_at; any other studio's is its
  // own contact_pipeline_dismissals row, which only that studio's board reads.
  const boardLocationId = requestedLocationId || contact.location_id

  const guard = assertLocationAccessOr404(user, boardLocationId)
  if (guard) return guard
  // ROLESWEEP.1c — `pipeline` judged at the board's studio, not the active studio.
  if (!hasPermissionForLocation(user, boardLocationId, 'pipeline')) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  // MCPWRITES.1 — the open-deal check away from home, the stamp, the immediate
  // re-placement, the sequence trigger, the timeline line and the audit event
  // live in src/lib/pipeline-cold.js, shared with the staff MCP tool.
  const result = await setPipelineCold(db, { contact: { ...contact, id }, boardLocationId, cold, actor: user, request })
  if (!result.ok) {
    if (result.code === 'not_on_board') {
      return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 })
    }
    return NextResponse.json({ success: false, error: result.message }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: result.data })
}
