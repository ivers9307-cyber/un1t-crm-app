// MCPWRITES.1 — `move_pipeline_card`: move a deal to another stage of its own
// board, by hand. The write is moveDealStage (src/lib/deal-stage-move.js), the
// function behind the web board's drag-drop (POST /api/deals/[id]/stage): the
// target stage must be on the deal's own board, the board must be a MANUAL one
// (a derived board places its own cards and refuses), a move to the stage the
// card is already in writes nothing, and a real move fires the stage-change
// sequence trigger and an audit event naming the caller.
// Gate: the Pipeline permission at the studio, the board's own gate. The deal
// must be at this studio; another studio's id and a random uuid are one
// not_found.

import { z } from 'zod'
import { defineTool, ToolRefusal } from './registry.js'
import { hasPermissionForLocation } from '@/lib/permissions'
import { moveDealStage } from '@/lib/deal-stage-move'
import { uuidLike } from '@/lib/schemas'

export default defineTool({
  name: 'move_pipeline_card',
  title: 'Move pipeline card',
  description: 'Move a deal to another stage of its own board at the studio (get the deal id and the stage id from '
    + 'list_pipeline). Only boards whose pipeline_mode is "manual" can be moved by hand; a "derived" board places '
    + 'its own cards and refuses (use set_pipeline_cold to take a lead off one). A move can start a sequence for '
    + 'the contact, as it does in the CRM: confirm the card and the stage with the user first and never retry on '
    + 'your own. Needs the Pipeline permission.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    deal_id: uuidLike.describe('The deal (list_pipeline).'),
    stage_id: uuidLike.describe('The stage to move it to, on the same board (list_pipeline).'),
  }),
  gate: (user, studioId) => hasPermissionForLocation(user, studioId, 'pipeline'),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const { data: deal, error } = await db.from('deals')
      .select('id, location_id, contact_id, stage_id, pipeline_id')
      .in('id', [input.deal_id])
      .eq('location_id', studio.id)
      .maybeSingle()
    if (error) throw new Error(`Failed to load the deal: ${error.message}`)
    if (!deal) throw new ToolRefusal('not_found', 'Deal not found at this studio.')

    const result = await moveDealStage(db, {
      deal,
      stageId: input.stage_id,
      actor: { id: user.id, full_name: user.full_name, email: user.email },
    })
    if (!result.ok) {
      if (result.code === 'unknown_stage_for_pipeline') {
        throw new ToolRefusal('invalid_input', 'That stage is not on this deal\'s board. Use a stage id list_pipeline shows for the same pipeline.')
      }
      if (result.code === 'pipeline_is_derived') {
        throw new ToolRefusal('conflict', 'This board places its own cards, so a card cannot be moved by hand. Use set_pipeline_cold to take a lead off it.')
      }
      throw new Error(`Failed to move the deal: ${result.message}`)
    }
    return { success: true, moved: result.moved, deal_id: deal.id, stage: result.stage }
  },
})
