// MCPEMAIL.1 — `get_email_campaign`: one campaign at this studio. Aggregate
// figures only; never a recipient list (list_email_recipients), the stored
// HTML or the raw filter. MCPWRITES.2: a body Claude cannot edit comes back
// as plain text (body_text), so it can be rewritten with replace_body.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { InvalidAudienceFilterError, stripUnsetFilterRows } from '@/lib/audience-filter'
import { emailAudienceCounts } from '@/lib/email-audience-counts'
import { pendingApproval, agentReleaseBlocker, resendSummary, abSummary } from '@/lib/campaign-approval'
import { decideAbOutcome } from '@/lib/campaign-ab'
import { emailBodyText } from '@/lib/email-body-text'
import { describeFromAddress } from '@/lib/from-address'
import { campaignDisplayStats, loadCampaignRecipientStats } from '@/lib/campaign-display-stats'
import { emailGate, loadCampaignAtStudio, hasFilterRows, htmlSha256, RESULT_STATUSES } from './_email-campaign.js'
import { isAsFilled } from './_brand-email.js'

export default defineTool({
  name: 'get_email_campaign',
  title: 'Email campaign',
  description: 'Returns one email campaign: its settings, the body blocks (when an agent wrote it) and whether the body '
    + 'was edited in the CRM since (then, or for a body built in the CRM, body_text gives the current wording as plain text), the approved template it was made from with its filled blanks, the subject A/B test and how it came out, the audience head-count and any waiting send approval for a campaign not yet sent, '
    + 'release_blocker (a sentence, when the campaign can only be sent from the CRM: tell the person before testing), '
    + 'the resend to non-openers (and its child once it has started), and the results once it has gone out. Use it to review a campaign before changing or releasing it.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    campaign_id: uuidLike.describe('The campaign id (see list_email_campaigns).'),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio, nowMs } = ctx
    const campaign = await loadCampaignAtStudio(db, studio, input.campaign_id)
    const hasResults = RESULT_STATUSES.includes(campaign.status)
    const agent = campaign.agent_blocks ?? null

    let results = null
    let audience = null
    let approval = null
    if (hasResults) {
      // Loaded for the studio-scoped campaign's id only.
      const stats = await loadCampaignRecipientStats(db, [campaign.id])
      results = campaignDisplayStats(campaign, stats)
    } else {
      if (hasFilterRows(campaign.audience_filter)) {
        try {
          audience = await emailAudienceCounts(db, { filter: stripUnsetFilterRows(campaign.audience_filter), locationId: studio.id })
        } catch (e) {
          if (!(e instanceof InvalidAudienceFilterError)) throw e
        }
      }
      approval = (await pendingApproval(db, campaign.id, nowMs)) ?? null
    }

    const summary = resendSummary(campaign)
    const resend = summary
      ? { after_hours: campaign.resend_wait_hours, subject: campaign.resend_subject || null, summary }
      : null
    // The resend child exists only once the spawner has fired, and the spawner
    // then clears resend_enabled on the parent, so look whatever the flag says.
    // Read at THIS studio.
    let resendChild
    if (campaign.status === 'sent' && !campaign.parent_campaign_id) {
      const { data: child, error: childError } = await db
        .from('campaigns')
        .select('id, status, total_sent')
        .eq('parent_campaign_id', campaign.id)
        .eq('location_id', studio.id)
        .limit(1)
        .maybeSingle()
      if (childError) throw new Error(`Failed to load the resend: ${childError.message}`)
      if (child) resendChild = { id: child.id, status: child.status, sent: child.total_sent ?? 0 }
    }

    const { sends_as } = await describeFromAddress(db, studio.id, campaign.from_email ?? null)

    // MCPWRITES.2 — the subject A/B test. Before it sends: the sentence the
    // person will approve. After: the outcome read the way the CRM's own page
    // reads it (decideAbOutcome over the variant counts), because the stored
    // winner 'a' also means "no clear winner, sent A".
    let abTest = null
    if (campaign.ab_subject_b) {
      abTest = {
        subject_b: campaign.ab_subject_b,
        test_pct: campaign.ab_test_pct,
        wait_hours: campaign.ab_wait_hours,
        summary: abSummary(campaign, audience?.eligible ?? Infinity),
      }
      if (hasResults) {
        // Called for the studio-scoped campaign's id only.
        const { data: variantRows, error: abError } = await db.rpc('campaign_ab_variant_stats', { p_campaign_id: campaign.id })
        if (abError) throw new Error(`Failed to load the subject test: ${abError.message}`)
        const reading = decideAbOutcome(variantRows || [])
        abTest.result = {
          decided: campaign.ab_winner != null,
          sent_to_the_rest: campaign.ab_winner ? (campaign.ab_winner === 'b' ? 'B' : 'A') : null,
          outcome: reading.outcome,
          reason: reading.reason,
          a: reading.a,
          b: reading.b,
        }
      }
    }

    const bodyIsOurs = agent != null && htmlSha256(campaign.html_content ?? '') === agent.html_sha256
    const mark = campaign.brand_template ?? null
    const bodyText = bodyIsOurs || !campaign.html_content ? null : emailBodyText(campaign.html_content)

    return {
      campaign: {
        id: campaign.id,
        name: campaign.name,
        subject: campaign.subject,
        preview_text: campaign.preview_text ?? null,
        from_name: campaign.from_name ?? null,
        reply_to: campaign.reply_to ?? null,
        status: campaign.status,
        scheduled_at: campaign.scheduled_at ?? null,
        last_error: campaign.last_error ?? null,
        created_via: campaign.created_via,
        sends_as,
      },
      blocks: agent?.blocks ?? null,
      // TPLLOCK.1 — made from an approved template: its blanks, and whether
      // update_email_draft can still change them (not once a person edited it).
      ...(mark ? { brand_template: { template: mark.id, fields: mark.fields, fields_editable: isAsFilled(campaign) } } : {}),
      body_edited_in_crm: mark ? !isAsFilled(campaign) : agent != null && !bodyIsOurs,
      // Whether update_email_draft can change the body block by block. When
      // false, blocks need replace_body: true and the CRM layout is dropped.
      body_editable: bodyIsOurs,
      ...(bodyText ? { body_text: bodyText.text, body_text_truncated: bodyText.truncated } : {}),
      ab_test: abTest,
      audience,
      approval_waiting: approval,
      // Why send_email_for_approval would refuse this campaign (null when it would not).
      release_blocker: hasResults ? null : agentReleaseBlocker(campaign),
      resend,
      ...(resendChild ? { resend_child: resendChild } : {}),
      results,
    }
  },
})
