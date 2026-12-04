// MCPWABROADCAST.2 — `send_whatsapp_broadcast_test`: THE ONE TOOL THAT SENDS A
// WHATSAPP MESSAGE. It sends a test of a broadcast to the signed-in person's
// OWN number, the one they set themselves on their account page, and nowhere
// else: the input carries no number, no contact and no recipient. The send is
// in src/lib/whatsapp-broadcast-test-for-agents.js, and this file is that
// module's only caller (tests/agent-tools-guard.test.js rule 9).

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { loadTemplateForAgent } from '@/lib/whatsapp-broadcasts-for-agents'
import { sendBroadcastTestToSelf, TEST_LIMIT } from '@/lib/whatsapp-broadcast-test-for-agents'
import { broadcastGate, refusing, broadcastAtStudio, broadcastUrl, BROADCAST_RULES } from './_whatsapp-broadcast.js'

export default defineTool({
  name: 'send_whatsapp_broadcast_test',
  title: 'Send WhatsApp broadcast test',
  description: 'Sends ONE test message of a draft or scheduled WhatsApp broadcast to the user\'s own WhatsApp number, so they can '
    + 'see exactly how it arrives: the template, with the draft\'s variables filled in for them. It goes only to the number '
    + 'the user saved on their own account page in the CRM; you cannot give it a number, and it never goes to a customer. '
    + 'If they have saved none, the answer gives the page where they add it. It is a real, billed WhatsApp message: send one '
    + `only when the user asks for a test, at most ${TEST_LIMIT.max} an hour. It does not send, schedule or change the broadcast. `
    + 'This sends a message: confirm with the user first.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    broadcast_id: uuidLike.describe('The broadcast to test (see list_whatsapp_broadcasts).'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const broadcast = await broadcastAtStudio(db, studio, input.broadcast_id)
    const template = broadcast.template_id ? await loadTemplateForAgent(db, studio.id, broadcast.template_id) : null
    const { sent_to } = await refusing(() => sendBroadcastTestToSelf(db, { studio, user, broadcast, template }))
    return {
      sent_to,
      broadcast: { id: broadcast.id, name: broadcast.name, status: broadcast.status },
      note: 'One test message went to your own number. This is not the broadcast: nothing has gone to customers, and '
        + 'the broadcast is unchanged. A person still presses Send in the CRM.',
      open_url: broadcastUrl(broadcast.id),
    }
  },
})
