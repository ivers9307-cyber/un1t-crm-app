// MCPWABROADCAST.1 — `update_whatsapp_broadcast_draft`: change a draft
// broadcast nothing has been sent from. The write is pinned to the studio and
// to `status = 'draft'` in src/lib/whatsapp-broadcasts-for-agents.js; no status
// and no scheduled time is ever written.

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import {
  usableTemplateForAgent, loadTemplateForAgent, changedAgentMapping, draftEditBlock, saveBroadcastDraftForAgent,
  whatsappAudienceCountsForAgent, sendWarningsForAgent, previewForAgent, audienceIsEveryone, templateBlock, paceColumns, paceOf,
} from '@/lib/whatsapp-broadcasts-for-agents'
import {
  broadcastGate, refusing, resolveBroadcastAudience, broadcastAtStudio, broadcastUrl, variablesField, linkValueField, paceField,
  requestedSendAt, askedSendTime, nextStep, VARIABLES_HELP, AUDIENCE_HELP, SEND_AT_HELP, PACE_HELP, BROADCAST_RULES,
} from './_whatsapp-broadcast.js'

const FIELDS = ['name', 'template_id', 'variables', 'button_link_value', 'segment_id', 'filter', 'handle_replies_manually', 'send_at', 'pace']
const CONTENT = ['template_id', 'variable_mapping', 'audience_filter', 'delivery_mode', 'daily_cap']

export default defineTool({
  name: 'update_whatsapp_broadcast_draft',
  title: 'Update WhatsApp broadcast draft',
  description: 'Changes a draft WhatsApp broadcast (give the broadcast id and at least one field): the name, the template, '
    + 'the variables, the button link value, the audience, who handles replies, the send time the user gave, or the pace. Only a draft that nothing has been sent '
    + 'from can be changed; a scheduled, sending, sent or cancelled one is changed in the CRM. Passing template_id needs the '
    + 'new template\'s variables too. Passing segment_id or filter replaces the audience. '
    + `${VARIABLES_HELP} ${AUDIENCE_HELP} ${SEND_AT_HELP} send_at: null removes the asked-for time. ${PACE_HELP} pace: null sends to everyone at once. `
    + 'Changing what goes out withdraws an organisation admin\'s sign-off, as an edit in the CRM does. '
    + 'This writes to the CRM: confirm with the user first.'
    + BROADCAST_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    broadcast_id: uuidLike.describe('The broadcast id (see list_whatsapp_broadcasts).'),
    name: z.string().trim().min(1).max(200).optional(),
    template_id: uuidLike.optional().describe('Another approved template at this studio; give its variables too.'),
    variables: variablesField.describe('Every variable of the template → contact field; replaces the ones on the draft.'),
    button_link_value: linkValueField.nullable().optional().describe('The link ending for a button whose link ends in a variable; null removes it; omit to leave it.'),
    segment_id: uuidLike.optional().describe('A saved segment at this studio, instead of filter.'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    handle_replies_manually: z.boolean().optional(),
    send_at: z.string().trim().nullable().optional().describe('The send time the user gave, YYYY-MM-DDTHH:mm on the studio\'s clock; null removes it; omit to leave it. Never one you chose.'),
    pace: paceField.nullable().optional().describe('{ per_day, from, to } to spread it over days; null to send to everyone at once; omit to leave it.'),
  }),
  gate: (user, studioId) => broadcastGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, nowMs, zone } = ctx
    if (!FIELDS.some((k) => input[k] !== undefined)) {
      throw new ToolRefusal('invalid_input', 'Give at least one field to change besides broadcast_id.')
    }
    const broadcast = await broadcastAtStudio(db, studio, input.broadcast_id)
    const block = await draftEditBlock(db, broadcast)
    if (block) throw new ToolRefusal('conflict', block)

    const changes = {}
    if (input.name !== undefined) changes.name = input.name
    if (input.handle_replies_manually !== undefined) changes.handle_replies_manually = input.handle_replies_manually
    if (input.send_at !== undefined) changes.requested_send_at = input.send_at === null ? null : requestedSendAt(input.send_at, ctx)
    if (input.pace !== undefined) Object.assign(changes, await refusing(() => paceColumns(input.pace, zone)))

    let template = null
    let linkValueMissing = false
    if (input.template_id !== undefined || input.variables !== undefined || input.button_link_value !== undefined) {
      const templateId = input.template_id ?? broadcast.template_id
      if (!templateId) throw new ToolRefusal('invalid_input', 'This draft has no template yet: give template_id.')
      const templateChanged = templateId !== broadcast.template_id
      template = await refusing(() => usableTemplateForAgent(db, studio.id, templateId))
      const built = await refusing(() => changedAgentMapping(template, broadcast.variable_mapping, {
        variables: input.variables, linkValue: input.button_link_value, templateChanged,
      }))
      changes.variable_mapping = built.mapping
      linkValueMissing = built.linkValueMissing
      if (templateChanged) {
        changes.template_id = template.id
        // A header file set on the draft in the CRM belonged to the old template.
        changes.header_media_url = null
      }
    }
    if (input.segment_id != null || input.filter != null) {
      changes.audience_filter = await resolveBroadcastAudience(db, studio, user, input)
    }

    const saved = await refusing(() => saveBroadcastDraftForAgent(db, { locationId: studio.id, broadcastId: broadcast.id, changes }))
    if (!saved) {
      throw new ToolRefusal('conflict', 'The broadcast changed while it was being edited (someone may have pressed Send). Check it with get_whatsapp_broadcast.')
    }

    const mapping = changes.variable_mapping ?? broadcast.variable_mapping ?? {}
    const filter = changes.audience_filter ?? broadcast.audience_filter
    if (!template && broadcast.template_id) template = await loadTemplateForAgent(db, studio.id, broadcast.template_id)
    const audience = await refusing(() => whatsappAudienceCountsForAgent(db, { filter, locationId: studio.id, nowMs, allowEveryone: true }))
    const pace = paceOf({ ...broadcast, ...changes })
    const sendChecks = await sendWarningsForAgent(db, { studio, user, template, reachable: audience.reachable, linkValueMissing, pace })
    const asked = askedSendTime(changes.requested_send_at !== undefined ? changes.requested_send_at : broadcast.requested_send_at, zone)
    const warnings = [...sendChecks.warnings]
    if (!template) warnings.unshift('This draft has no template yet, so it cannot be sent.')
    else if (templateBlock(template)) warnings.unshift(templateBlock(template))
    if (audienceIsEveryone(filter)) warnings.unshift('This draft has no audience filter: it would go to everyone reachable at the studio.')

    return {
      broadcast: { id: broadcast.id, name: changes.name ?? broadcast.name, status: 'draft', made_by: broadcast.created_via === 'mcp' ? 'claude' : 'crm' },
      asked_send_time: asked,
      pace: pace ? { ...pace, ...(sendChecks.paced_over_days ? { about_days: sendChecks.paced_over_days } : {}) } : null,
      template: template ? { id: template.id, name: template.name } : null,
      preview: template ? await previewForAgent(db, { studio, template, mapping }) : null,
      audience,
      sending_number: sendChecks.sending_number,
      warnings,
      signoff_withdrawn: Boolean(broadcast.signed_off_by) && CONTENT.some((k) => changes[k] !== undefined),
      open_url: broadcastUrl(broadcast.id),
      next: nextStep(asked),
    }
  },
})
