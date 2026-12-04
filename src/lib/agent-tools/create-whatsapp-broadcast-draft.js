// MCPWABROADCAST.1 — `create_whatsapp_broadcast_draft`: a new WhatsApp
// broadcast, as a DRAFT. It can never be sent from here: a person opens it in
// the CRM and presses Send. The insert is in
// src/lib/whatsapp-broadcasts-for-agents.js (status 'draft', nothing else).

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool } from './registry.js'
import {
  usableTemplateForAgent, buildAgentMapping, whatsappAudienceCountsForAgent, createBroadcastDraftForAgent,
  sendWarningsForAgent, previewForAgent,
} from '@/lib/whatsapp-broadcasts-for-agents'
import {
  broadcastGate, refusing, resolveBroadcastAudience, broadcastUrl, variablesField, linkValueField, paceField,
  requestedSendAt, askedSendTime, nextStep, VARIABLES_HELP, AUDIENCE_HELP, SEND_AT_HELP, PACE_HELP, BROADCAST_RULES,
} from './_whatsapp-broadcast.js'

export default defineTool({
  name: 'create_whatsapp_broadcast_draft',
  title: 'Create WhatsApp broadcast draft',
  description: 'Creates a WhatsApp broadcast as a draft at the studio: a name, an APPROVED template of this studio '
    + '(list_whatsapp_templates), its variables, and the audience, and optionally the send time the user gave and a pace. '
    + `${VARIABLES_HELP} ${AUDIENCE_HELP} ${SEND_AT_HELP} ${PACE_HELP} `
    + 'Returns the message as it would read, the audience counts, anything the CRM\'s Send would refuse or hold it for '
    + '(warnings), and open_url: the CRM page where the person checks it and presses Send. Check the audience with '
    + 'count_whatsapp_audience and sample_whatsapp_audience first. This writes to the CRM: confirm with the user first.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    name: z.string().trim().min(1).max(200).describe('Internal broadcast name.'),
    template_id: uuidLike.describe('An approved template at this studio (see list_whatsapp_templates).'),
    variables: variablesField.describe('Template variable → a contact field or typed text, for example { "1": "first_name", "2": { "text": "Saturday 7 December" } }.'),
    button_link_value: linkValueField.optional().describe('Only for a template whose button link ends in a variable: the link ending, with no spaces.'),
    segment_id: uuidLike.optional().describe('A saved segment at this studio, instead of filter.'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    handle_replies_manually: z.boolean().optional().describe('true pauses Mia on each recipient\'s thread, so staff answer the replies.'),
    send_at: z.string().trim().optional().describe('The send time the user gave, YYYY-MM-DDTHH:mm on the studio\'s clock. Never one you chose.'),
    pace: paceField.optional().describe('Only when the user asks for it to be spread out: { per_day, from, to }.'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, nowMs, zone } = ctx
    const requested = input.send_at != null ? requestedSendAt(input.send_at, ctx) : null
    const template = await refusing(() => usableTemplateForAgent(db, studio.id, input.template_id))
    const { mapping, linkValueMissing } = await refusing(() => buildAgentMapping(template, {
      variables: input.variables, linkValue: input.button_link_value,
    }))
    const filter = await resolveBroadcastAudience(db, studio, user, input)
    // Counted BEFORE the insert: an audience that cannot be counted is not saved.
    const audience = await refusing(() => whatsappAudienceCountsForAgent(db, { filter, locationId: studio.id, nowMs }))

    const draft = await refusing(() => createBroadcastDraftForAgent(db, {
      locationId: studio.id,
      userId: user.id,
      name: input.name,
      template,
      mapping,
      filter,
      handleRepliesManually: input.handle_replies_manually === true,
      requestedSendAt: requested,
      pace: input.pace ?? null,
      zone,
    }))

    const { warnings, sending_number, paced_over_days } = await sendWarningsForAgent(db, {
      studio, user, template, reachable: audience.reachable, linkValueMissing, pace: input.pace ?? null,
    })
    const asked = askedSendTime(requested, zone)
    return {
      broadcast: { id: draft.id, name: draft.name, status: draft.status, made_by: 'claude' },
      asked_send_time: asked,
      pace: input.pace ? { ...input.pace, ...(paced_over_days ? { about_days: paced_over_days } : {}) } : null,
      template: { id: template.id, name: template.name },
      preview: await previewForAgent(db, { studio, template, mapping }),
      audience,
      sending_number,
      warnings,
      open_url: broadcastUrl(draft.id),
      next: nextStep(asked),
    }
  },
})
