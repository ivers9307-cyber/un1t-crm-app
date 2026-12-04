// MCPWRITES.1 — the one write behind the operator's "Cold" lever:
// POST /api/contacts/[id]/pipeline-status and the staff MCP tool
// `set_pipeline_cold` both call it. Moved here from the route. The CALLER has
// already read the contact and decided the person may act on this studio's
// board (the `pipeline` permission there); everything from there on is shared.
//
// FUNNEL.4 — take a lead off the pipeline (cold: true) or return them to it
// (cold: false). Sets/clears the dismissal stamp, then re-places the deal
// immediately so the board reflects the change without waiting for the nightly
// cron. HATCHCOLD.2 — at the contact's home studio the stamp is
// contacts.pipeline_dismissed_at; at any other studio it is that studio's
// contact_pipeline_dismissals row (mig 777), and the contact must hold an open
// deal there.

import { ensureDealForContact } from '@/lib/glofox-sync'
import { allRequiredFields } from '@shared/pipelines/index.js'
import { reclassifyUn1tBoardNow } from '@/lib/un1t-pipeline-cadence'
import { writeStudioDismissal } from '@/lib/studio-pipeline-dismissal'
import { logPipelineDismissal } from '@/lib/activity-events'
import { logAuditEvent } from '@/lib/audit'

// Classifier input columns — everything the router reads (PIPEBUILD.3e: the
// union of every registered board module's fields, the offer board's included)
// plus the studio the row lives at, so the immediate re-placement matches what
// the nightly cron would compute.
export const PIPELINE_SNAPSHOT_COLS = [...new Set([...allRequiredFields(), 'location_id'])].join(', ')

/**
 * @param {object} db service-role client
 * @param {{ contact: object, boardLocationId: string, cold: boolean,
 *   actor: { id: string, full_name?: string, email?: string }, request?: Request }} args
 *   `contact` is a PIPELINE_SNAPSHOT_COLS row plus its `id`.
 * @returns {Promise<
 *   { ok: true, data: { cold: boolean, pipeline_dismissed_at: string|null, deal: object|null, board_pass: string } }
 *   | { ok: false, code: 'not_on_board' }
 *   | { ok: false, code: 'read_failed' | 'write_failed', message: string }>}
 */
export async function setPipelineCold(db, { contact, boardLocationId, cold, actor, request }) {
  const id = contact.id
  const atHome = boardLocationId === contact.location_id

  if (!atHome) {
    // The person must be on this studio's board: an open deal here. 404, not
    // 403, so a studio id cannot be used to probe for contacts.
    const { data: hereDeals, error: hereErr } = await db
      .from('deals')
      .select('id')
      .eq('contact_id', id)
      .eq('location_id', boardLocationId)
      .eq('status', 'open')
      .limit(1)
    if (hereErr) {
      return { ok: false, code: 'read_failed', message: hereErr.message }
    }
    if (!hereDeals?.length) {
      return { ok: false, code: 'not_on_board' }
    }
  }

  // now (ISO) when dismissing, null when clearing. Idempotent — setting the
  // same value twice is harmless.
  const dismissedAt = cold ? new Date().toISOString() : null
  if (atHome) {
    const { error: updateErr } = await db
      .from('contacts')
      .update({ pipeline_dismissed_at: dismissedAt })
      .eq('id', id)
    if (updateErr) {
      return { ok: false, code: 'write_failed', message: updateErr.message }
    }
  } else {
    const { error: studioErr } = await writeStudioDismissal(db, {
      contactId: id, locationId: boardLocationId, dismissedAt, userId: actor.id,
    })
    if (studioErr) {
      return { ok: false, code: 'write_failed', message: studioErr.message }
    }
  }

  // Move the deal now so the board updates immediately, mirroring the persisted
  // change. Best-effort: the nightly cron + next webhook sync also converge, so
  // a placement hiccup here is not fatal to the (already-saved) dismissal.
  let deal = null
  try {
    deal = await ensureDealForContact(
      db,
      boardLocationId,
      id,
      { ...contact, pipeline_dismissed_at: dismissedAt },
      contact.name || null,
      // Away from home the deal already exists (checked above); never make one.
      { noCreate: !atHome },
    )
  } catch (e) {
    deal = { action: 'error', error: e?.message || 'deal placement threw' }
  }

  // HATCHCOLD.1 — at a un1t.online studio (Hatch Street) the call above is a
  // no-op: the primary board is the manual Waitlist, and the derived
  // Acquisition board is placed only by the whole-studio pass, so a Cold lead
  // stayed on it until the next hourly run. Run that pass now. It fires its own
  // stage triggers for the moves it lands; a studio with no un1t board returns
  // at once without a pass. Never throws.
  const boardPass = await reclassifyUn1tBoardNow(db, boardLocationId, { userId: actor.id })

  // STAGETRIG.1 — a Cold dismissal (or restore) is a real, operator-driven
  // pipeline stage move, and it was invisible to the sequence engine: the
  // pipeline_stage_change trigger only ever ran from contact CREATION. Fires
  // only when ensureDealForContact reports action 'move' with two different
  // slugs, so a re-click that lands on the same stage enrols nobody
  // (PIPEBUILD.3e: or a 'create' on an offer board, its entry stage).
  // Best-effort — the dismissal itself is already saved. PIPEBUILD.5m — a
  // placement ensureDealForContact marked silent (a first offer-board placement
  // on a claim older than the board's baseline) fires nothing.
  if (deal?.silent !== true) {
    try {
      const { triggerSequencesForDealPlacement } = await import('@/lib/sequences/triggers')
      // PIPEBUILD.3e — a create carries no location_id: it was made on this
      // studio's board. The adapter fires a create only on an offer board.
      await triggerSequencesForDealPlacement(id, deal, {
        dealLocationId: deal?.location_id ?? (deal?.action === 'create' ? boardLocationId : undefined),
        pipelineId: deal?.pipeline_id,
      })
    } catch {
      // The helper swallows its own errors; this only guards the import.
    }
  }

  // Actor attribution — the deals trigger logs "Pipeline: moved to Cold"
  // with no user context, which made "who dismissed this lead?" unanswerable.
  // Record WHO on the contact timeline + in the unified audit log. Both
  // helpers are best-effort (swallow their own errors) so an attribution
  // hiccup never fails the already-saved dismissal.
  await logPipelineDismissal(db, {
    contactId: id,
    locationId: boardLocationId,
    cold,
    actorName: actor.full_name || actor.email || null,
  })
  await logAuditEvent({
    category: 'business',
    action: cold ? 'pipeline.dismiss' : 'pipeline.restore',
    actor: { id: actor.id, full_name: actor.full_name, email: actor.email },
    // Contacts aren't profiles — identity goes in resource, never target.id.
    target: { label: contact.name || null, resource: `contacts/${id}` },
    locationId: boardLocationId,
    details: { cold, at_home: atHome, deal_action: deal?.action || null, board_pass: boardPass.ran ? 'ran' : boardPass.reason },
    request,
  })

  return { ok: true, data: { cold, pipeline_dismissed_at: dismissedAt, deal, board_pass: boardPass.ran ? 'ran' : boardPass.reason } }
}
