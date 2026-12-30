// MCPINBOX.1 — `list_inbox_conversations`: the inbox's queues at one studio
// (WhatsApp and Instagram), as the screen sorts them. Read-only; every query
// is in src/lib/inbox-for-agents.js.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { INBOX_QUEUES, listInboxForAgent } from '@/lib/inbox-for-agents'
import { inboxGate, channelField, INBOX_RULES } from './_inbox.js'

export default defineTool({
  name: 'list_inbox_conversations',
  title: 'Inbox conversations',
  description: 'The studio\'s inbox (WhatsApp and Instagram): how many conversations are in each queue '
    + '(needs_reply = the customer waits on us, follow_up = the customer went quiet or a snooze ended, '
    + 'mia_help = Mia has asked for a person (also in needs_reply), waiting = waiting on the customer or snoozed, '
    + 'pending_approval = a customer request waits in Approvals, also in needs_reply) and up to 50 conversations from one queue, '
    + 'with who is handling each (mia, person, unclaimed, paused), how long it has waited and the last message preview. '
    + 'needs_reply lists the longest wait first. Use get_inbox_conversation to read one, get_inbox_catchup for a period.'
    + INBOX_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    queue: z.enum(INBOX_QUEUES).optional().describe('needs_reply, follow_up, waiting, mia_help, pending_approval or all (the default).'),
    channel: channelField,
  }),
  gate: (user, studioId) => inboxGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio, nowMs, zone } = ctx
    const result = await listInboxForAgent(db, {
      locationId: studio.id, queue: input.queue ?? 'all', channel: input.channel ?? 'all', nowMs,
    })
    return { studio: { id: studio.id, name: studio.name, zone }, queue: input.queue ?? 'all', ...result }
  },
})
