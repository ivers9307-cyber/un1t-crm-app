// MCPWABROADCAST.1 — `list_whatsapp_broadcasts`: the studio's WhatsApp
// broadcasts, newest first. Read-only; the query is in
// src/lib/whatsapp-broadcasts-for-agents.js.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { listBroadcastsForAgent, BROADCAST_STATUSES } from '@/lib/whatsapp-broadcasts-for-agents'
import { broadcastGate, askedSendTime, BROADCAST_RULES } from './_whatsapp-broadcast.js'

const STARTED = new Set(['sending', 'sent', 'cancelled'])

export default defineTool({
  name: 'list_whatsapp_broadcasts',
  title: 'WhatsApp broadcasts',
  description: 'Lists the studio\'s WhatsApp broadcasts, newest first, up to 50: name, status (draft, scheduled, sending, sent, '
    + 'cancelled), who made it (claude or crm), the template, the send time the user asked for on a draft, and once it has started how many it was aimed at and how many were sent, delivered, read and '
    + 'failed. Optionally only one status. Use get_whatsapp_broadcast for one in full.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    status: z.enum(BROADCAST_STATUSES).optional().describe('Only broadcasts with this status.'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio, zone } = ctx
    const { broadcasts, capped } = await listBroadcastsForAgent(db, studio.id, { status: input.status })
    return {
      studio: { id: studio.id, name: studio.name },
      broadcasts: broadcasts.map((b) => {
        const started = STARTED.has(b.status)
        return {
          id: b.id,
          name: b.name,
          status: b.status,
          made_by: b.created_via === 'mcp' ? 'claude' : 'crm',
          asked_send_time: b.status === 'draft' ? askedSendTime(b.requested_send_at, zone) : null,
          template: b.whatsapp_templates?.name ?? null,
          delivery: b.delivery_mode ?? 'blast',
          scheduled_at: b.scheduled_at ?? null,
          sent_at: b.sent_at ?? null,
          created_at: b.created_at ?? null,
          audience: started ? b.total_recipients ?? 0 : null,
          sent: started ? b.total_sent ?? 0 : null,
          delivered: started ? b.total_delivered ?? 0 : null,
          read: started ? b.total_read ?? 0 : null,
          failed: started ? b.total_failed ?? 0 : null,
        }
      }),
      capped,
    }
  },
})
