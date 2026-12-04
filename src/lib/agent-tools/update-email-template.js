// MCPWRITES.2 — `update_email_template`: change a marketing email template at
// the studio. Richard, 30 Nov 2026: only when no sequence uses it. A sequence
// step reads its template LIVE at send time, so an edit to a template a
// sequence refers to (published step or either graph, any sequence status)
// would change what members receive with nobody approving it. That check
// failing to read is a failed call, never "not in use".
//
// Only a template list_email_templates shows: a booking, reminder or purchase
// template, another studio's and a random uuid are one not_found.
// A body an agent did not write (built in the CRM, or changed there since) is
// replaced whole with replace_body: true, which clears the saved visual
// design in the same write; it is never edited in place.
// Campaigns already drafted from the template copied it and do not change.
// Gate: Email at the studio.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { emailGate } from './_email-campaign.js'
import { EmailBlocksSchema, MERGE_TAG_HELP, BODY_EDITED_IN_CRM, buildBody, checkSubject } from './_email-draft.js'
import { checkTemplateName, checkTemplateCategory } from './_email-template.js'
import { loadMarketingTemplate, sequenceTemplateIds, updateAgentTemplate } from '@/lib/email-templates-for-agents'

const FIELDS = ['name', 'description', 'category', 'subject', 'blocks']

export default defineTool({
  name: 'update_email_template',
  title: 'Update email template',
  description: 'Changes a marketing email template at the studio (see list_email_templates): its name, description, '
    + 'category, default subject or body. A template a sequence uses is refused: change that one in the CRM. Passing '
    + 'blocks replaces the body; a body built or edited in the CRM is refused unless replace_body is true, which '
    + 'drops the CRM\'s designed layout for good, so tell the user and get a yes first. Emails already drafted from '
    + 'the template do not change. This writes to the CRM: confirm with the user first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    template_id: uuidLike.describe('The template (list_email_templates).'),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    category: z.string().trim().min(1).max(50).optional(),
    subject: z.string().trim().min(1).max(200).nullable().optional().describe(`The default subject; null clears it. ${MERGE_TAG_HELP}`),
    blocks: EmailBlocksSchema.optional().describe(`The whole new body, 1 to 60 blocks. ${MERGE_TAG_HELP}`),
    replace_body: z.boolean().optional().describe('Only with blocks, for a body built or edited in the CRM: true replaces the whole body and drops the CRM layout.'),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    if (!FIELDS.some((k) => input[k] !== undefined)) {
      throw new ToolRefusal('invalid_input', 'Give at least one field to change besides template_id.')
    }
    if (input.replace_body && input.blocks === undefined) {
      throw new ToolRefusal('invalid_input', 'replace_body needs blocks: the new body.')
    }
    const template = await loadMarketingTemplate(db, studio.id, input.template_id)
    if (!template) throw new ToolRefusal('not_found', 'Template not found.')

    // Throws when unreadable: a failed call, never "no sequence uses it".
    if ((await sequenceTemplateIds(db, studio.id)).has(template.id)) {
      throw new ToolRefusal('conflict', 'A sequence uses this template, so changing it would change what that sequence sends. Edit it in the CRM.')
    }

    checkTemplateName(input.name)
    checkTemplateCategory(input.category)
    if (input.subject != null) checkSubject(input.subject)

    const patch = {}
    for (const k of ['name', 'description', 'category', 'subject']) if (input[k] !== undefined) patch[k] = input[k]
    let layoutDropped = false
    if (input.blocks !== undefined) {
      const ours = template.agent_blocks != null
      if (!ours && !input.replace_body) throw new ToolRefusal('conflict', BODY_EDITED_IN_CRM)
      Object.assign(patch, await buildBody(db, user, studio, input.blocks))
      if (!ours) {
        // The visual editor's saved design would otherwise be saved back over
        // these blocks the next time someone opens the template there.
        patch.design_json = null
        layoutDropped = true
      }
    }

    const updated = await updateAgentTemplate(db, { locationId: studio.id, templateId: template.id, patch })
    if (!updated) throw new ToolRefusal('not_found', 'Template not found.')
    return {
      template: updated,
      ...(layoutDropped ? { layout_dropped: 'The body built in the CRM was replaced. Its designed layout is gone, and the CRM now opens this template as code.' } : {}),
    }
  },
})
