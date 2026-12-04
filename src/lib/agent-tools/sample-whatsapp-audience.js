// MCPWABROADCAST.1 — `sample_whatsapp_audience`: up to 50 masked people an
// audience would reach by WhatsApp, so the person can sanity-check it before
// pressing Send. Never an id or a whole number.

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { whatsappAudienceSampleForAgent, whatsappAudienceCountsForAgent } from '@/lib/whatsapp-broadcasts-for-agents'
import { broadcastGate, refusing, resolveBroadcastAudience, broadcastAtStudio, AUDIENCE_HELP, BROADCAST_RULES } from './_whatsapp-broadcast.js'

export default defineTool({
  name: 'sample_whatsapp_audience',
  title: 'Sample WhatsApp audience',
  description: 'Shows up to 50 of the people an audience would be sent a WhatsApp broadcast, each as first name, masked number '
    + '(last four digits) and pipeline stage, plus how many would be sent to. '
    + `${AUDIENCE_HELP} Or give broadcast_id instead, to sample that broadcast's saved audience.`
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    segment_id: uuidLike.optional().describe('A saved segment at this studio (see list_email_segments).'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    broadcast_id: uuidLike.optional().describe('A broadcast at this studio; its saved audience is sampled.'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  run: async (input, ctx) => {
    const { db, user, studio, nowMs } = ctx
    const given = [input.segment_id, input.filter, input.broadcast_id].filter((v) => v != null).length
    if (given !== 1) throw new ToolRefusal('invalid_input', 'Give exactly one of segment_id, filter and broadcast_id.')

    const filter = input.broadcast_id != null
      ? (await broadcastAtStudio(db, studio, input.broadcast_id)).audience_filter
      : await resolveBroadcastAudience(db, studio, user, input)

    const allowEveryone = input.broadcast_id != null
    const sample = await refusing(() => whatsappAudienceSampleForAgent(db, { filter, locationId: studio.id, allowEveryone }))
    const counts = await refusing(() => whatsappAudienceCountsForAgent(db, { filter, locationId: studio.id, nowMs, allowEveryone }))
    return {
      sample,
      count: counts.reachable,
      note: 'A sample of up to 50 of the people who would be sent it.',
    }
  },
})
