// MCPWABROADCAST.1 — `count_whatsapp_audience`: how many people a filter, a
// saved segment or a broadcast's own audience would reach by WhatsApp at this
// studio, by the send path's own rules, and what the CRM's Send would say.

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { AUDIENCE_FIELDS } from '@/lib/audience-filter'
import { whatsappAudienceCountsForAgent, sendingNumberForAgent, loadTemplateForAgent, AGENT_ID_LIST_MAX } from '@/lib/whatsapp-broadcasts-for-agents'
import { broadcastGate, refusing, resolveBroadcastAudience, broadcastAtStudio, BROADCAST_RULES } from './_whatsapp-broadcast.js'

const FIELD_LIST = Object.entries(AUDIENCE_FIELDS)
  .map(([key, cfg]) => `${key} (${(cfg.ops || []).join(', ')})`)
  .join('; ')

export default defineTool({
  name: 'count_whatsapp_audience',
  title: 'Count WhatsApp audience',
  description: 'Counts who an audience would reach by WhatsApp: matched (fit the filter), reachable (would actually be sent to) and '
    + 'why the rest are left out (no WhatsApp number, no marketing consent at this studio, opted out or blocked, number not on '
    + 'WhatsApp; the reasons can overlap). Also how many of the reachable the studio\'s frequency cap would hold back right now, '
    + 'and what is left of Meta\'s daily sending limit on the studio\'s number. Give exactly one of segment_id, filter '
    + '({ logic: "and"|"or", filters: [{ field, op, value }] }, at least one row) or broadcast_id (that broadcast\'s saved audience). '
    + `A filter may name at most ${AGENT_ID_LIST_MAX} contacts by id. Fields and operators: ${FIELD_LIST}.`
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    segment_id: uuidLike.optional().describe('A saved segment at this studio (see list_email_segments).'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    broadcast_id: uuidLike.optional().describe('A broadcast at this studio; its saved audience is counted.'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  run: async (input, ctx) => {
    const { db, user, studio, nowMs } = ctx
    const given = [input.segment_id, input.filter, input.broadcast_id].filter((v) => v != null).length
    if (given !== 1) throw new ToolRefusal('invalid_input', 'Give exactly one of segment_id, filter and broadcast_id.')

    let filter
    let wabaId = null
    if (input.broadcast_id != null) {
      const broadcast = await broadcastAtStudio(db, studio, input.broadcast_id)
      filter = broadcast.audience_filter
      const template = broadcast.template_id ? await loadTemplateForAgent(db, studio.id, broadcast.template_id) : null
      wabaId = template?.business_account_id || null
    } else {
      filter = await resolveBroadcastAudience(db, studio, user, input)
    }

    const counts = await refusing(() => whatsappAudienceCountsForAgent(db, {
      filter, locationId: studio.id, nowMs, allowEveryone: input.broadcast_id != null,
    }))
    const { budget: _budget, ...sendingNumber } = await sendingNumberForAgent(db, { locationId: studio.id, wabaId })
    return {
      ...counts,
      sending_number: sendingNumber,
      note: 'reachable is who a Send would go to today. The frequency cap and Meta\'s daily limit are applied when Send is pressed, '
        + 'so the number that actually goes out can be lower.',
    }
  },
})
