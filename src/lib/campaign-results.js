// PHONEMKT.1 — the results of an email campaign as the phone shows them. Both
// phone routes shape through here: the list of sent emails and one email.
//
// The figures are campaignDisplayStats', the ones the web Sent list and the
// campaign page show, counted from campaign_recipients. They are totals only:
// no recipient is ever named.
import { campaignDisplayStats } from '@/lib/campaign-display-stats'

/** A campaign that has gone out, or was stopped or failed part way. */
export const SENT_STATUSES = Object.freeze(['sending', 'sent', 'failed', 'cancelled'])

/** Named columns, with the stored counters campaignDisplayStats falls back on. */
export const RESULT_COLUMNS = 'id, location_id, name, subject, status, sent_at, created_at, parent_campaign_id, '
  + 'total_recipients, total_sent, total_delivered, total_opened, total_clicked, total_bounced, '
  + 'total_complained, total_unsubscribed'

/**
 * @param {any} campaign a campaigns row (RESULT_COLUMNS)
 * @param {any} stats loadCampaignRecipientStats' answer for it
 */
export function campaignResultRow(campaign, stats) {
  const s = campaignDisplayStats(campaign, stats)
  return {
    id: campaign.id,
    name: campaign.name,
    subject: campaign.subject || null,
    status: campaign.status,
    sent_at: campaign.sent_at || null,
    created_at: campaign.created_at,
    is_resend: Boolean(campaign.parent_campaign_id),
    // True when the live count failed and the older stored totals are shown.
    from_counters: s.source === 'counters',
    recipients: s.recipients,
    sent: s.sent,
    delivered: s.delivered, // null = not recorded, never zero
    opened: s.opened,
    clicked: s.clicked,
    bounced: s.bounced,
    complained: s.complained,
    unsubscribed: s.unsubscribed,
    open_rate: s.open_rate,
    click_rate: s.click_rate,
    bounce_rate: s.bounce_rate,
  }
}
