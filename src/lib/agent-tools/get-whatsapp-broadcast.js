// MCPWABROADCAST.1 — `get_whatsapp_broadcast`: one broadcast at this studio.
// Counts only: never a recipient, a whole number or the ids in an id filter.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import {
  BroadcastDraftProblem, loadTemplateForAgent, describeTemplate, templateBlock, splitMapping, describeAudienceFilter,
  audienceIsEveryone, whatsappAudienceCountsForAgent, sendWarningsForAgent, previewForAgent, broadcastResultsForAgent,
  draftEditBlock, paceOf,
} from '@/lib/whatsapp-broadcasts-for-agents'
import { broadcastGate, broadcastAtStudio, broadcastUrl, askedSendTime, BROADCAST_RULES } from './_whatsapp-broadcast.js'

const NOT_SENT_YET = new Set(['draft', 'scheduled'])

export default defineTool({
  name: 'get_whatsapp_broadcast',
  title: 'WhatsApp broadcast',
  description: 'Returns one WhatsApp broadcast: its status, who made it (made_by: claude or crm), the template and how the message would read, the variables '
    + '(a contact field, or { text } for text sent as written), the send time the user asked for and the pace when set, the '
    + 'audience filter (a list of contact ids is shown as a count) and, for one not sent yet, the audience counts and anything '
    + 'the CRM\'s Send would refuse or hold it for (warnings); for one that has started, the results as counts (sent, '
    + 'delivered, read, failed). editable_here says whether update_whatsapp_broadcast_draft can change it. open_url is its '
    + 'page in the CRM.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    broadcast_id: uuidLike.describe('The broadcast id (see list_whatsapp_broadcasts).'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  run: async (input, ctx) => {
    const { db, user, studio, nowMs, zone } = ctx
    const broadcast = await broadcastAtStudio(db, studio, input.broadcast_id)
    const template = broadcast.template_id ? await loadTemplateForAgent(db, studio.id, broadcast.template_id) : null
    const { variables, button_link_value } = splitMapping(broadcast.variable_mapping)
    const notSentYet = NOT_SENT_YET.has(broadcast.status)
    const editBlock = await draftEditBlock(db, broadcast)
    const stoppedPartWay = broadcast.status === 'draft' && editBlock !== null

    let audience = null
    let audienceProblem = null
    const warnings = []
    let sendingNumber = null
    let pacedOverDays = null
    const pace = paceOf(broadcast)
    if (notSentYet) {
      try {
        audience = await whatsappAudienceCountsForAgent(db, {
          filter: broadcast.audience_filter, locationId: studio.id, nowMs, allowEveryone: true,
        })
      } catch (e) {
        if (!(e instanceof BroadcastDraftProblem)) throw e
        audienceProblem = e.message
      }
      if (!template) warnings.push('This broadcast has no template, so it cannot be sent.')
      else if (templateBlock(template)) warnings.push(templateBlock(template))
      if (audienceIsEveryone(broadcast.audience_filter)) {
        warnings.push('This broadcast has no audience filter: it would go to everyone reachable at the studio.')
      }
      const checks = await sendWarningsForAgent(db, {
        studio, user, template, reachable: audience?.reachable,
        linkValueMissing: Boolean(template) && describeTemplate(template).buttons.some((b) => b.needs_link_value) && !button_link_value,
        pace,
      })
      warnings.push(...checks.warnings)
      sendingNumber = checks.sending_number
      pacedOverDays = checks.paced_over_days ?? null
      if (broadcast.status === 'draft' && broadcast.requested_send_at && Date.parse(broadcast.requested_send_at) <= nowMs) {
        warnings.push('The send time the user asked for has passed. Ask them for a new one, or they can send it now in the CRM.')
      }
    }

    return {
      broadcast: {
        id: broadcast.id,
        name: broadcast.name,
        status: broadcast.status,
        made_by: broadcast.created_via === 'mcp' ? 'claude' : 'crm',
        delivery: broadcast.delivery_mode ?? 'blast',
        scheduled_at: broadcast.scheduled_at ?? null,
        sent_at: broadcast.sent_at ?? null,
        stopped_part_way: stoppedPartWay,
        handle_replies_manually: broadcast.handle_replies_manually === true,
        signed_off: Boolean(broadcast.signed_off_by),
        created_at: broadcast.created_at ?? null,
        updated_at: broadcast.updated_at ?? null,
      },
      asked_send_time: askedSendTime(broadcast.requested_send_at, zone),
      pace: pace ? { ...pace, ...(pacedOverDays ? { about_days: pacedOverDays } : {}) } : null,
      editable_here: editBlock === null,
      discardable_here: editBlock === null && broadcast.created_via === 'mcp',
      ...(editBlock ? { not_editable_because: editBlock } : {}),
      template: template ? describeTemplate(template) : null,
      variables,
      button_link_value,
      preview: template ? await previewForAgent(db, { studio, template, mapping: broadcast.variable_mapping }) : null,
      audience_filter: describeAudienceFilter(broadcast.audience_filter),
      audience,
      ...(audienceProblem ? { audience_problem: audienceProblem } : {}),
      sending_number: sendingNumber,
      warnings,
      results: notSentYet && !stoppedPartWay ? null : await broadcastResultsForAgent(db, broadcast),
      open_url: broadcastUrl(broadcast.id),
    }
  },
})
