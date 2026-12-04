// GET /api/sequences/[id]/stats
//
// Tier 3A — per-step performance stats. Aggregates email_sends
// rows by sequence_step_id and surfaces:
//   - sent     (count of rows)
//   - opened   (count where opened_at IS NOT NULL)
//   - clicked  (count where clicked_at IS NOT NULL)
//   - bounced  (count where bounced_at IS NOT NULL)
//   - complained
//   - failed   (status='failed')
//
// Plus enrolment-level stats: total enrolled, currently active,
// completed, exited (with breakdown by exit_reason).
//
// SMS + WhatsApp stats are out of scope for v1 — those channels
// don't carry the same open/click signal that email does. The
// per-step "sent" count is still useful but operators get less
// from it.
//
// Manager+ at the sequence's location.

import { NextResponse } from 'next/server'
import { getCurrentUser, assertLocationAccessOr404, hasRoleAtLocation, hasRoleAtAnyLocation } from '@/lib/auth'
import { canBuildSequencesAt, canBuildSequencesSomewhere, sequencePermissionRequired, sequenceNotFound } from '@/lib/sequence-access'
import { createServerClient } from '@/lib/supabase'
import { MANAGER_ROLES } from '@/lib/schemas'
import { loadSequenceStats } from '@/lib/sequences/stats'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorised' }, { status: 401 })
  // ROLESWEEP.1a — coarse pre-check; judged at the sequence's location below.
  if (!hasRoleAtAnyLocation(user, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Manager+ required' }, { status: 403 })
  }
  // SEQROUTEGATE.1 — and the builder's rule (email or whatsapp); judged at the
  // sequence below, after the role.
  if (!canBuildSequencesSomewhere(user)) return sequencePermissionRequired()

  const db = createServerClient()
  const { data: seq, error: seqErr } = await db
    .from('email_sequences')
    .select('id, location_id')
    .eq('id', params.id)
    .single()
  if (seqErr || !seq) {
    return sequenceNotFound()
  }
  const guard = assertLocationAccessOr404(user, seq.location_id)
  if (guard) return guard
  if (!hasRoleAtLocation(user, seq.location_id, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Manager+ required' }, { status: 403 })
  }
  if (!canBuildSequencesAt(user, seq.location_id)) return sequencePermissionRequired()

  // MCPWRITES.2 — the adding-up lives in src/lib/sequences/stats.js, shared
  // with the staff MCP tool. The answers below are this route's, unchanged.
  const stats = await loadSequenceStats(db, params.id)
  if (!stats.ok) return NextResponse.json({ success: false, error: stats.error }, { status: 500 })
  return NextResponse.json({
    success: true,
    ...(stats.warning ? { warning: stats.warning } : {}),
    data: { enrolments: stats.enrolments, exit_reasons: stats.exit_reasons, per_step: stats.per_step },
  })
}
