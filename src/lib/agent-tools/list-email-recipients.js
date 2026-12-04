// MCPWRITES.2 — `list_email_recipients`: who a campaign went to and what they
// did with it. Richard, 30 Nov 2026: names with masked emails. The read is
// listCampaignRecipientsMasked (src/lib/campaign-recipients-for-agents.js),
// which returns a name, a masked address and four flags and nothing else: no
// contact id, no full address, no phone. The campaign is resolved at THIS
// studio first (another studio's id and a random uuid are one not_found), and
// only its id is passed on. Capped at 50: this is a look, not an export (the
// CSV export stays in the CRM, for owners).

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { campaignDisplayStats, loadCampaignRecipientStats } from '@/lib/campaign-display-stats'
import { listCampaignRecipientsMasked, RECIPIENT_CAP, RECIPIENT_VIEWS } from '@/lib/campaign-recipients-for-agents'
import { emailGate, loadCampaignAtStudio, RESULT_STATUSES } from './_email-campaign.js'

export default defineTool({
  name: 'list_email_recipients',
  title: 'Email recipients',
  description: `Who an email campaign was sent to, most recent first, at most ${RECIPIENT_CAP}: each person's name, their `
    + 'email address masked (never the full address), when it was sent and whether they opened, clicked, bounced or '
    + 'unsubscribed. show narrows it: "opened", "clicked", "not_opened" or "bounced". The totals for the whole '
    + 'campaign come with it; capped is true when there are more people than listed. Only for a campaign that has '
    + 'started sending.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    campaign_id: uuidLike.describe('The campaign id (see list_email_campaigns).'),
    show: z.enum(RECIPIENT_VIEWS).default('all').describe('Which recipients to list.'),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio } = ctx
    const campaign = await loadCampaignAtStudio(db, studio, input.campaign_id)
    if (!RESULT_STATUSES.includes(campaign.status)) {
      throw new ToolRefusal('conflict', `This campaign is ${campaign.status}: it has not been sent to anyone yet.`)
    }
    const { recipients, capped } = await listCampaignRecipientsMasked(db, { campaignId: campaign.id, show: input.show })
    // Loaded for the studio-scoped campaign's id only.
    const totals = campaignDisplayStats(campaign, await loadCampaignRecipientStats(db, [campaign.id]))
    return {
      campaign: { id: campaign.id, name: campaign.name, status: campaign.status },
      show: input.show,
      recipients,
      capped,
      totals,
    }
  },
})
