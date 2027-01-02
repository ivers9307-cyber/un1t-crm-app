// MCPEMAIL.1 — `create_email_draft`: a new marketing email campaign, as a
// DRAFT. It can never be sent from here: only the signed-in confirm page
// releases a campaign.

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { emailAudienceCounts } from '@/lib/email-audience-counts'
import { emailGate, resolveAudienceFilter } from './_email-campaign.js'
import { EmailBlocksSchema, ResendSchema, AbTestSchema, AB_TEST_HELP, MERGE_TAG_HELP, buildBody, checkSubject, resendColumns, abColumns, checkReplyTo, sendsAs, throwWriteError } from './_email-draft.js'

export default defineTool({
  name: 'create_email_draft',
  title: 'Create email draft',
  description: 'Creates a marketing email campaign as a draft at the studio: name, subject, optional preview text, '
    + 'from name and reply-to (on the studio\'s verified domain), the body as blocks (heading, paragraph, list, '
    + 'button, image from list_email_images or finish_email_image_upload, divider) and optionally an audience (segment_id or filter; check it '
    + 'with count_email_audience) and a subject A/B test. It resends to people who did not open it at 11:00 the next day unless you pass resend. It never sends: a person releases it from a signed-in page. '
    + 'This writes to the CRM: confirm with the user first.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    name: z.string().trim().min(1).max(200).describe('Internal campaign name.'),
    subject: z.string().trim().min(1).max(200).describe(`The email subject line. ${MERGE_TAG_HELP}`),
    preview_text: z.string().trim().max(500).optional().describe('Inbox preview text.'),
    from_name: z.string().trim().max(100).optional().describe('Sender display name.'),
    reply_to: z.string().trim().email().max(254).optional().describe('Reply-to address on the studio\'s verified domain.'),
    blocks: EmailBlocksSchema.describe(`The email body, 1 to 60 blocks. ${MERGE_TAG_HELP}`),
    segment_id: uuidLike.optional().describe('A saved segment at this studio, instead of filter.'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    resend: ResendSchema.describe('On by default: resends to people who did not open it at 11:00 the next day, never within 24 hours of their last marketing message. Give after_hours (1 to 168) or a subject to change it, or null for no resend. A person approves it with the send.'),
    ab_test: AbTestSchema.describe(`Optional. ${AB_TEST_HELP}`),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    if (input.reply_to) await checkReplyTo(db, studio, input.reply_to)
    const wantsAudience = input.segment_id != null || input.filter != null
    const audienceFilter = wantsAudience ? await resolveAudienceFilter(db, studio, user, input) : null
    const resend = resendColumns(input.resend)
    const abTest = abColumns(input.ab_test)
    checkSubject(input.subject)
    const body = await buildBody(db, user, studio, input.blocks)

    const row = {
      location_id: studio.id,
      status: 'draft',
      created_by: user.id,
      created_via: 'mcp',
      postmark_stream: 'broadcast',
      name: input.name,
      subject: input.subject,
      preview_text: input.preview_text ?? null,
      from_name: input.from_name ?? null,
      reply_to: input.reply_to ?? null,
      audience_filter: audienceFilter,
      ...body,
      ...resend,
      ...abTest,
    }
    const { data, error } = await db.from('campaigns').insert(row).select('id, name, status').single()
    if (error || !data) throwWriteError(error, 'create the draft')

    const audience = audienceFilter ? await emailAudienceCounts(db, { filter: audienceFilter, locationId: studio.id }) : null
    return {
      campaign: { id: data.id, name: data.name, status: data.status },
      sends_as: await sendsAs(db, studio),
      audience,
    }
  },
})
