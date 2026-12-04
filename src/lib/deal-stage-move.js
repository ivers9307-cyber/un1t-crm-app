// MCPWRITES.1 — the one write behind a hand move of a pipeline card:
// POST /api/deals/[id]/stage and the staff MCP tool `move_pipeline_card` both
// call it. Moved here from the route. The CALLER has already read the deal and
// decided the person may act on it (the `pipeline` permission at the deal's
// studio); everything from there on is the same for both.
//
// It REFUSES a derived pipeline. FUNNEL.1 removed drag-drop from the derived
// board because the classifier (webhook + nightly cron) owns every column
// there; accepting a move would hand the operator a card that walks back
// overnight, which is the exact failure that removal prevented. mode='manual'
// is the fence (mig 594).
//
// The target stage must also live on the deal's OWN board, not merely its own
// location: Hatch runs two boards at one location, so a location filter alone
// would let a waitlist card be parked in a gym column.
//
// stage_entered_at needs no code here — mig 458's trg_deal_stage_entered
// BEFORE-UPDATE trigger stamps it on any stage_id change, from any writer.

import { logAuditEvent } from '@/lib/audit'
import { logWarn } from '@/lib/log'

/**
 * @param {object} db service-role client
 * @param {{ deal: { id: string, location_id: string, contact_id: string, stage_id: string, pipeline_id: string },
 *   stageId: string, actor: { id: string, full_name?: string, email?: string }, request?: Request }} args
 * @returns {Promise<
 *   { ok: true, moved: boolean, stage: { id: string, slug: string } }
 *   | { ok: false, code: 'unknown_stage_for_pipeline' | 'pipeline_is_derived' }
 *   | { ok: false, code: 'write_failed', message: string }>}
 */
export async function moveDealStage(db, { deal, stageId, actor, request }) {
  // Same BOARD, not just the same location — see the header note.
  const { data: stage } = await db
    .from('pipeline_stages')
    .select('id, slug, pipeline_id')
    .eq('id', stageId)
    .eq('pipeline_id', deal.pipeline_id)
    .maybeSingle()
  if (!stage) return { ok: false, code: 'unknown_stage_for_pipeline' }

  // The fence. Note the shape: a pipeline row that fails to resolve is refused
  // too, rather than treated as "not derived, so fine" — an unreadable board is
  // not evidence that hand-moving its cards is safe.
  const { data: pipeline } = await db
    .from('pipelines')
    .select('id, mode, key')
    .eq('id', deal.pipeline_id)
    .maybeSingle()
  if (!pipeline || pipeline.mode !== 'manual') return { ok: false, code: 'pipeline_is_derived' }

  // Dropping a card back where it started is an operator slip, not an error.
  // Answering success (and writing nothing) keeps a mis-drop from re-firing the
  // sequence trigger or filling the audit log with moves that never happened.
  if (stage.id === deal.stage_id) return { ok: true, moved: false, stage: { id: stage.id, slug: stage.slug } }

  const { error: moveErr } = await db.from('deals').update({ stage_id: stage.id }).eq('id', deal.id)
  if (moveErr) return { ok: false, code: 'write_failed', message: moveErr.message }

  // STAGETRIG.1 — a manual move is a real pipeline stage change, and the
  // mig-155 trigger re-derives contacts.pipeline_stage_slug inside the database
  // where the sequence engine never hears it. Best-effort and after the write:
  // the move is already saved, so nothing here may fail the answer.
  try {
    const { data: fromStage } = await db
      .from('pipeline_stages')
      .select('slug')
      .eq('id', deal.stage_id)
      .maybeSingle()
    const { triggerSequencesForDealPlacement } = await import('@/lib/sequences/triggers')
    await triggerSequencesForDealPlacement(deal.contact_id, {
      action: 'move',
      from_slug: fromStage?.slug ?? null,
      to_slug: stage.slug,
    }, { dealLocationId: deal.location_id, pipelineId: deal.pipeline_id })
  } catch (e) {
    logWarn('deals.stage', `pipeline_stage_change trigger failed for deal ${deal.id}`, { err: e })
  }

  // Actor attribution. The deals trigger logs "Pipeline: moved to …" with no
  // user context, so on a board where EVERY move is a human decision "who moved
  // this card?" would otherwise be unanswerable. logAuditEvent swallows its own
  // errors, so this can never fail the already-saved move.
  await logAuditEvent({
    category: 'business',
    action: 'pipeline.manual_move',
    actor: { id: actor.id, full_name: actor.full_name, email: actor.email },
    // Deals aren't profiles — identity goes in resource, never target.id.
    target: { label: stage.slug, resource: `deals/${deal.id}` },
    locationId: deal.location_id,
    details: { pipeline: pipeline.key, from_stage_id: deal.stage_id, to_stage_id: stage.id },
    request,
  })

  return { ok: true, moved: true, stage: { id: stage.id, slug: stage.slug } }
}
