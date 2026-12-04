// MCPINBOX.1 — `get_inbox_conversation`: one WhatsApp or Instagram thread at
// the studio and a page of its messages. Another studio's id and a random id
// answer the same not_found. Read-only: the unread count is not cleared.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { readInboxThreadForAgent } from '@/lib/inbox-for-agents'
import { inboxGate, INBOX_RULES } from './_inbox.js'

export default defineTool({
  name: 'get_inbox_conversation',
  title: 'Inbox conversation',
  description: 'One inbox conversation (get the id from list_inbox_conversations or get_inbox_catchup): who is handling it, '
    + 'its queue state, and its 50 most recent messages in time order, each marked as from the customer, mia, staff '
    + '(named when known), a broadcast or an automated send. Voice notes show their transcript; photos and files show '
    + 'only their type. When has_older is true, call again with before = older_before for the earlier messages.'
    + INBOX_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    conversation_id: uuidLike.describe('The conversation id.'),
    before: z.string().datetime({ offset: true }).optional()
      .describe('Only messages older than this instant (the older_before of an earlier call).'),
  }),
  gate: (user, studioId) => inboxGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio, nowMs } = ctx
    const result = await readInboxThreadForAgent(db, {
      locationId: studio.id, conversationId: input.conversation_id, beforeIso: input.before ?? null, nowMs,
    })
    if (!result) throw new ToolRefusal('not_found', 'Conversation not found.')
    return result
  },
})
