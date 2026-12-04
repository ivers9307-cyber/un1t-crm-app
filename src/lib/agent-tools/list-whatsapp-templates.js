// MCPWABROADCAST.1 — `list_whatsapp_templates`: the studio's WhatsApp message
// templates, with what each one says, the variables it needs and whether a
// broadcast draft can use it. Read-only; every query is in
// src/lib/whatsapp-broadcasts-for-agents.js.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { listTemplatesForAgent, describeTemplate } from '@/lib/whatsapp-broadcasts-for-agents'
import { broadcastGate, BROADCAST_RULES } from './_whatsapp-broadcast.js'

export default defineTool({
  name: 'list_whatsapp_templates',
  title: 'WhatsApp templates',
  description: 'Lists the studio\'s WhatsApp message templates, up to 100: name, language, category, Meta status, the header, '
    + 'body, footer and buttons as approved, the variables the body needs, and usable (true when a broadcast draft can use it; '
    + 'otherwise not_usable_because says why, for example it is still pending at Meta). A broadcast can only send an APPROVED '
    + 'template of the same studio, word for word. Templates are written and submitted to Meta in the CRM, not here. '
    + 'approved_only: true leaves out the ones a draft cannot use.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    approved_only: z.boolean().optional().describe('true lists only templates a broadcast draft can use.'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio } = ctx
    const { templates, capped } = await listTemplatesForAgent(db, studio.id)
    const described = templates.map(describeTemplate)
    return {
      studio: { id: studio.id, name: studio.name },
      templates: input.approved_only ? described.filter((t) => t.usable) : described,
      capped,
    }
  },
})
