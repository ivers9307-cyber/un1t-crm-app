// MCPWABROADCAST.2 — `discard_whatsapp_broadcast_draft`: throw away an unsent
// draft AN AGENT MADE (Richard, 30 Nov 2026: "drafts it made only"). Never a
// person's draft, never anything scheduled, sending or sent. The write (to
// 'cancelled', pinned to created_via = 'mcp' and status = 'draft') is in
// src/lib/whatsapp-broadcasts-for-agents.js; nothing is deleted.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { draftEditBlock, discardBroadcastDraftForAgent } from '@/lib/whatsapp-broadcasts-for-agents'
import { broadcastGate, refusing, broadcastAtStudio, BROADCAST_RULES } from './_whatsapp-broadcast.js'

const MADE_IN_CRM = 'This broadcast was made in the CRM, not by Claude, so it can only be discarded there.'

export default defineTool({
  name: 'discard_whatsapp_broadcast_draft',
  title: 'Discard WhatsApp broadcast draft',
  description: 'Discards a WhatsApp broadcast draft that Claude made and nothing has been sent from (get_whatsapp_broadcast '
    + 'shows made_by). It is marked cancelled, not deleted, and it cannot be brought back from here. A draft a person made in '
    + 'the CRM, and anything scheduled, sending or sent, is refused: those are handled in the CRM. '
    + 'This writes to the CRM: confirm with the user first.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    broadcast_id: uuidLike.describe('The draft to discard (see list_whatsapp_broadcasts).'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, studio } = ctx
    const broadcast = await broadcastAtStudio(db, studio, input.broadcast_id)
    if (broadcast.created_via !== 'mcp') throw new ToolRefusal('conflict', MADE_IN_CRM)
    const block = await draftEditBlock(db, broadcast)
    if (block) throw new ToolRefusal('conflict', block.replace('changed here', 'discarded here'))

    const discarded = await refusing(() => discardBroadcastDraftForAgent(db, { locationId: studio.id, broadcastId: broadcast.id }))
    if (!discarded) {
      throw new ToolRefusal('conflict', 'The broadcast changed while it was being discarded (someone may have pressed Send). Check it with get_whatsapp_broadcast.')
    }
    return {
      broadcast: { id: broadcast.id, name: broadcast.name, status: 'cancelled' },
      note: 'The draft is cancelled. Nothing was sent. A person can delete it for good in the CRM.',
    }
  },
})
