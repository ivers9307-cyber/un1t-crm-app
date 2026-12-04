// MCPWRITES.1 — `set_pipeline_cold`: the operator's "Cold" lever. Take a lead
// off the studio's pipeline (cold: true) or return them to it (cold: false).
// The write is setPipelineCold (src/lib/pipeline-cold.js), the function behind
// POST /api/contacts/[id]/pipeline-status: the dismissal stamp (the contact's
// own at its home studio, the studio's own row elsewhere, where the contact
// must hold an open deal), the immediate re-placement, the sequence trigger,
// the timeline line and the audit event naming the caller.
// The board is always the studio the tool acts at. Gate: the Pipeline
// permission there. The contact must be readable (_contact-scope.js); missing,
// unreadable or not on this studio's board is one not_found.

import { z } from 'zod'
import { defineTool, ToolRefusal } from './registry.js'
import { contactReadableAt } from './_contact-scope.js'
import { hasPermissionForLocation } from '@/lib/permissions'
import { setPipelineCold, PIPELINE_SNAPSHOT_COLS } from '@/lib/pipeline-cold'
import { uuidLike } from '@/lib/schemas'

export default defineTool({
  name: 'set_pipeline_cold',
  title: 'Mark lead cold',
  description: 'Take a lead off the studio\'s pipeline (cold: true: not worth selling to, or said they are not '
    + 'interested) or return them to it (cold: false). This is the one hand lever on a board that places its own '
    + 'cards. A cold lead comes back by themselves if they later attend a class. It can start or stop a sequence '
    + 'for the contact, as it does in the CRM: confirm with the user first and never retry on your own. Needs the '
    + 'Pipeline permission.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio. This is the board acted on.'),
    contact_id: uuidLike.describe('The contact (search_contacts, or the contact on a list_pipeline card).'),
    cold: z.boolean().describe('true marks the lead cold; false returns them to the pipeline.'),
  }),
  gate: (user, studioId) => hasPermissionForLocation(user, studioId, 'pipeline'),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const notHere = new ToolRefusal('not_found', 'Contact not found, or not on this studio\'s pipeline.')
    if (!(await contactReadableAt(db, user, input.contact_id, ctx))) throw notHere

    const { data: contact, error } = await db.from('contacts')
      .select(PIPELINE_SNAPSHOT_COLS)
      .in('id', [input.contact_id])
      .maybeSingle()
    if (error) throw new Error(`Failed to load the contact: ${error.message}`)
    if (!contact) throw notHere

    const result = await setPipelineCold(db, {
      contact: { ...contact, id: input.contact_id },
      boardLocationId: studio.id,
      cold: input.cold,
      actor: { id: user.id, full_name: user.full_name, email: user.email },
    })
    if (!result.ok) {
      if (result.code === 'not_on_board') throw notHere
      throw new Error(`Failed to change the pipeline status: ${result.message}`)
    }
    const { deal } = result.data
    return {
      success: true,
      cold: result.data.cold,
      studio: { id: studio.id, name: studio.name },
      deal_action: deal?.action ?? null,
      stage: deal?.to_slug ?? deal?.stage_slug ?? null,
    }
  },
})
