// AUDCHECK.1 — `check_email_audience`: who is in an email audience, as counts,
// so a person can check a send before approving it (how many are current
// members, bought recently, sit on each stage, or already got a campaign).

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { stripUnsetFilterRows, InvalidAudienceFilterError } from '@/lib/audience-filter'
import { emailAudienceBreakdown, BREAKDOWN_MAX_CAMPAIGNS, BREAKDOWN_DEFAULT_DAYS } from '@/lib/audience-breakdown'
import { PURCHASE_DAYS } from '@/lib/audience-fact-loaders'
import { emailGate, resolveAudienceFilter, loadCampaignAtStudio, hasFilterRows } from './_email-campaign.js'

export default defineTool({
  name: 'check_email_audience',
  title: 'Check email audience',
  description: 'Breaks down the people an audience would reach by email, as counts only: how many are current members '
    + '(at this studio, and at any studio of the organisation), how many hold unused paid class-pack credits, how many bought a membership, a class pack (5 classes or '
    + 'more) or anything in the last N days at any studio, how many sit on each pipeline stage at this studio, and how many '
    + 'were already sent each of up to ' + BREAKDOWN_MAX_CAMPAIGNS + ' named campaigns. Use it before send_email_for_approval '
    + 'to confirm an audience holds nobody it should not, and tell the person what it found. Give exactly one of segment_id, '
    + 'filter ({ logic, filters: [{ field, op, value }] }, at least one row) or campaign_id (that campaign\'s saved audience).',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    segment_id: uuidLike.optional().describe('A saved segment at this studio (see list_email_segments).'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
    campaign_id: uuidLike.optional().describe('A campaign at this studio; its saved audience is checked.'),
    days: z.enum(PURCHASE_DAYS).optional().describe(`Look-back for the recent-purchase counts, in days: ${PURCHASE_DAYS.join(', ')}. Default ${BREAKDOWN_DEFAULT_DAYS}.`),
    sent_campaign_ids: z.array(uuidLike).max(BREAKDOWN_MAX_CAMPAIGNS).optional()
      .describe(`Up to ${BREAKDOWN_MAX_CAMPAIGNS} campaigns at this studio: how many of the audience each one was already sent to.`),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const given = [input.segment_id, input.filter, input.campaign_id].filter((v) => v != null).length
    if (given !== 1) throw new ToolRefusal('invalid_input', 'Give exactly one of segment_id, filter and campaign_id.')

    let filter
    if (input.campaign_id != null) {
      const campaign = await loadCampaignAtStudio(db, studio, input.campaign_id)
      filter = stripUnsetFilterRows(campaign.audience_filter)
      if (!hasFilterRows(filter)) {
        throw new ToolRefusal('invalid_input', 'The audience filter needs at least one filter row.')
      }
    } else {
      filter = await resolveAudienceFilter(db, studio, user, input)
    }

    // Each compared campaign must be one of THIS studio's: another studio's id
    // answers not_found, never its recipients.
    for (const id of input.sent_campaign_ids || []) await loadCampaignAtStudio(db, studio, id)

    let breakdown
    try {
      breakdown = await emailAudienceBreakdown(db, {
        filter, locationId: studio.id, days: input.days, sentCampaignIds: input.sent_campaign_ids,
      })
    } catch (err) {
      if (err instanceof InvalidAudienceFilterError) throw new ToolRefusal('invalid_input', err.message)
      throw err
    }
    return {
      ...breakdown,
      note: 'Counts of the people who would receive it. A class pack is 5 classes or more; purchases are counted at every '
        + 'studio of the organisation; the stage is the one at this studio (null = no stage here). The frequency cap is '
        + 'applied per person at send time, so the number actually sent can be lower than eligible.',
    }
  },
})
