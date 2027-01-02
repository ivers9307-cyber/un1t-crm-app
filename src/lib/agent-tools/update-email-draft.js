// MCPEMAIL.1 — `update_email_draft`: edit a draft or scheduled email campaign.
// An edit returns a scheduled campaign to draft and withdraws any outstanding
// send approval, so what a person approved is never what goes out after an edit.

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { EDITABLE_CAMPAIGN_STATUSES } from '@/lib/campaign-editability'
import { voidApprovals } from '@/lib/campaign-approval'
import { emailGate, loadCampaignAtStudio, resolveAudienceFilter, htmlSha256 } from './_email-campaign.js'
import { BODY_EDITED_IN_CRM, EmailBlocksSchema, ResendSchema, AbTestSchema, AB_TEST_HELP, buildBody, resendColumns, abColumns, checkReplyTo, sendsAs, throwWriteError, MERGE_TAG_HELP, checkSubject } from './_email-draft.js'
import { fillForStudio, isAsFilled, refuseSecondSends, FieldsSchema, FIELDS_HELP, MEMBER_AGREED_HELP } from './_brand-email.js'

const FIELDS = ['name', 'subject', 'preview_text', 'from_name', 'reply_to', 'blocks', 'fields', 'segment_id', 'filter', 'resend', 'ab_test']

function notEditable(status) {
  return new ToolRefusal('conflict', `This campaign is ${status}, so it cannot be edited here.`
    + (status === 'failed' ? ' Open it in the CRM.' : ''))
}

export default defineTool({
  name: 'update_email_draft',
  title: 'Update email draft',
  description: 'Edits a draft or scheduled email campaign (give the campaign id and at least one field). Passing '
    + 'blocks replaces the body. A body built or edited in the CRM is refused unless replace_body is true: that '
    + 'drops the CRM\'s designed layout for good and puts these blocks in its place, so read the current text with '
    + 'get_email_campaign (body_text), tell the user the layout will be lost and get a yes first. An email made from an approved template takes fields, not blocks: only the blanks you give change. Passing segment_id or '
    + 'filter replaces the audience. Passing resend sets, or with null removes, the resend to people who did not open it; ab_test does the same for a subject A/B test. Editing a scheduled campaign returns it to draft and withdraws any waiting send '
    + 'approval. It never sends. This writes to the CRM: confirm with the user first.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    campaign_id: uuidLike.describe('The campaign id (see list_email_campaigns).'),
    name: z.string().trim().min(1).max(200).optional(),
    subject: z.string().trim().min(1).max(200).optional().describe(`The email subject line. ${MERGE_TAG_HELP}`),
    preview_text: z.string().trim().max(500).optional(),
    from_name: z.string().trim().max(100).optional(),
    reply_to: z.string().trim().email().max(254).optional().describe('On the studio\'s verified domain.'),
    blocks: EmailBlocksSchema.optional().describe(`The whole new body, 1 to 60 blocks. ${MERGE_TAG_HELP}`),
    fields: FieldsSchema.optional().describe(`Only for an email made from an approved template: the blanks to change, the rest stay. null clears an optional one. ${FIELDS_HELP}`),
    member_agreed: z.boolean().optional().describe(MEMBER_AGREED_HELP),
    segment_id: uuidLike.optional().describe('A saved segment at this studio, instead of filter.'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    resend: ResendSchema.describe('Resends to people who did not open it: after_hours (1 to 168; omit it for 11:00 the next day) and an optional subject. null switches the resend off; omit resend to leave it.'),
    ab_test: AbTestSchema.describe(`${AB_TEST_HELP} Omit to leave it.`),
    replace_body: z.boolean().optional().describe('Only with blocks, for a body built or edited in the CRM: true replaces the whole body and drops the CRM layout.'),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    if (!FIELDS.some((k) => input[k] !== undefined)) {
      throw new ToolRefusal('invalid_input', 'Give at least one field to change besides campaign_id.')
    }
    const campaign = await loadCampaignAtStudio(db, studio, input.campaign_id)
    if (!EDITABLE_CAMPAIGN_STATUSES.includes(campaign.status)) throw notEditable(campaign.status)

    checkSubject(input.subject)
    const patch = {}
    for (const k of ['name', 'subject', 'preview_text', 'from_name']) if (input[k] !== undefined) patch[k] = input[k]

    if (input.reply_to !== undefined) {
      await checkReplyTo(db, studio, input.reply_to)
      patch.reply_to = input.reply_to
    }
    if (input.resend != null && campaign.parent_campaign_id) {
      throw new ToolRefusal('invalid_input', 'This campaign is itself a resend, and a resend cannot itself be resent.')
    }
    const mark = campaign.brand_template ?? null
    if (mark) refuseSecondSends(mark.id, input)
    Object.assign(patch, resendColumns(input.resend))
    if (input.ab_test != null && campaign.parent_campaign_id) {
      throw new ToolRefusal('invalid_input', 'This campaign is a resend, and a resend cannot carry a subject test.')
    }
    Object.assign(patch, abColumns(input.ab_test))
    if (input.segment_id != null || input.filter != null) {
      patch.audience_filter = await resolveAudienceFilter(db, studio, user, input)
    }
    if (input.replace_body && input.blocks === undefined) {
      throw new ToolRefusal('invalid_input', 'replace_body needs blocks: the new body.')
    }
    let layoutDropped = false
    let notes = []
    if (input.fields !== undefined) {
      if (!mark) throw new ToolRefusal('invalid_input', 'This email was not made from an approved template, so it has no fields to change.')
      if (!isAsFilled(campaign)) {
        throw new ToolRefusal('conflict', 'A person has edited this email in the CRM since it was made, so its words can only be changed there. Its subject, audience and timing can still be changed here.')
      }
      const filled = await fillForStudio(ctx, { templateId: mark.id, fields: { ...mark.fields, ...input.fields }, memberAgreed: input.member_agreed, isNew: false })
      Object.assign(patch, filled.row)
      notes = filled.notes
    }
    if (mark && input.blocks !== undefined) {
      throw new ToolRefusal('conflict', 'This email was made from an approved template. Change its words with fields, not blocks.')
    }
    if (input.blocks !== undefined) {
      const stored = campaign.agent_blocks
      const ours = !!stored && htmlSha256(campaign.html_content ?? '') === stored.html_sha256
      if (!ours && !input.replace_body) throw new ToolRefusal('conflict', BODY_EDITED_IN_CRM)
      Object.assign(patch, await buildBody(db, user, studio, input.blocks))
      if (!ours) {
        // MCPWRITES.2 — the visual editor keeps its own saved design beside
        // the HTML and only the browser can turn one into the other. Left in
        // place, the next save from the editor would put the OLD design back
        // over these blocks. Cleared in the same write, so the CRM opens this
        // campaign in its code view (CampaignEditor: html with no design).
        patch.design_json = null
        layoutDropped = true
      }
    }

    // Always return the row to draft: a release between our read and this
    // write (draft → scheduled) must not leave new content scheduled.
    const unscheduled = campaign.status === 'scheduled'
    Object.assign(patch, { status: 'draft', scheduled_at: null })

    const { data, error } = await db.from('campaigns')
      .update(patch)
      .eq('id', campaign.id)
      .eq('location_id', studio.id)
      .in('status', EDITABLE_CAMPAIGN_STATUSES)
      .select('id')
    if (error) throwWriteError(error, 'update the campaign')
    if (!Array.isArray(data) || data.length === 0) {
      let now = 'no longer editable'
      try { now = (await loadCampaignAtStudio(db, studio, campaign.id)).status } catch { /* keep the generic words */ }
      throw new ToolRefusal('conflict', `The campaign changed while it was being edited and is now ${now}. Check it with get_email_campaign.`)
    }

    // The content has changed: any approval for the old content is withdrawn.
    // If this throws the call fails, but the old approval is dead anyway (its
    // content key no longer matches).
    try {
      await voidApprovals(db, campaign.id)
    } catch {
      throw new ToolRefusal('conflict', 'The edit was saved, but withdrawing the earlier approval failed. Send a new test before anything is approved.')
    }

    return {
      campaign: {
        id: campaign.id,
        name: patch.name ?? campaign.name,
        subject: patch.subject ?? campaign.subject,
        status: 'draft',
        sends_as: await sendsAs(db, studio),
      },
      unscheduled,
      ...(notes.length ? { notes } : {}),
      ...(layoutDropped ? { layout_dropped: 'The body built in the CRM was replaced. Its designed layout is gone, and the CRM now opens this campaign as code.' } : {}),
      note: unscheduled
        ? 'The campaign was scheduled; it is back to draft and any send approval was withdrawn. It needs approving again.'
        : 'The campaign is a draft; sending it needs a new test and approval.',
    }
  },
})
