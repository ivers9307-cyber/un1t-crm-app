// MCPWRITES.2 — `create_email_template`: save a new marketing email template
// at the studio, its body rendered by the server from blocks (never agent
// HTML). A template does nothing until something uses it: a campaign started
// from it still needs a test and a signed-in approval, and a sequence that
// uses it is built and switched on in the CRM.
// Refused: a name the CRM's own automatic emails look templates up by
// (purchase, trial, app sign-in: a template with that name would start going
// out by itself), and the transactional / reminder categories.
// Gate: Email at the studio, the template routes' own rule.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { emailGate } from './_email-campaign.js'
import { EmailBlocksSchema, MERGE_TAG_HELP, buildBody, checkSubject } from './_email-draft.js'
import { checkTemplateName, checkTemplateCategory } from './_email-template.js'
import { createAgentTemplate } from '@/lib/email-templates-for-agents'

export default defineTool({
  name: 'create_email_template',
  title: 'Create email template',
  description: 'Saves a new marketing email template at the studio: a name, the body as blocks (as for '
    + 'create_email_draft), and optionally a description, a category and a default subject. It sends nothing; use it '
    + 'later with create_email_draft_from_template. Booking, reminder and purchase emails are not made here. This '
    + 'writes to the CRM: confirm with the user first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    name: z.string().trim().min(1).max(200).describe('The template name, as it will show in the CRM.'),
    description: z.string().trim().max(2000).optional(),
    category: z.string().trim().min(1).max(50).optional().describe('A label such as general, newsletter or promotion. Not transactional or reminder.'),
    subject: z.string().trim().min(1).max(200).optional().describe(`A default subject line. ${MERGE_TAG_HELP}`),
    blocks: EmailBlocksSchema.describe(`The body, 1 to 60 blocks. ${MERGE_TAG_HELP}`),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    checkTemplateName(input.name)
    checkTemplateCategory(input.category)
    checkSubject(input.subject)
    const body = await buildBody(db, user, studio, input.blocks)
    const template = await createAgentTemplate(db, {
      locationId: studio.id,
      userId: user.id,
      name: input.name,
      description: input.description,
      category: input.category,
      subject: input.subject,
      ...body,
    })
    return { template, note: 'Saved. Nothing is sent; start an email from it with create_email_draft_from_template.' }
  },
})
