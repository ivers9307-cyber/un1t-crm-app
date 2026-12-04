// MCPWRITES.2 — who a campaign went to, for the staff MCP tool
// `list_email_recipients`. Richard, 30 Nov 2026: Claude may see who received,
// opened and clicked, as NAMES WITH MASKED EMAILS. So this file returns a
// name and maskEmail()'s output and nothing else that identifies a person: no
// contact id, no full address, no phone.
//
// It lives outside src/lib/agent-tools/ on purpose: the tool guard forbids
// `campaign_recipients` in a tool file, so this is the one place an agent's
// read of it can be. The CALLER must have resolved the campaign at the
// person's studio first (loadCampaignAtStudio) and passes that row's id: this
// file has no studio check of its own. It reads campaign_recipients (what the CRM's own sent
// page reads) and never email_sends.

import { maskEmail } from '@/lib/audience-preview'

export const RECIPIENT_CAP = 50
export const RECIPIENT_VIEWS = Object.freeze(['all', 'opened', 'clicked', 'not_opened', 'bounced'])

const COLUMNS = 'sent_at, opened_at, clicked_at, bounced_at, unsubscribed_at, status, '
  + 'contacts(name, email)'

/**
 * Up to RECIPIENT_CAP recipients of one campaign, most recently sent first.
 *
 * @param {object} db service-role client
 * @param {{ campaignId: string, show?: string }} args campaignId of a campaign ALREADY resolved at the caller's studio
 * @returns {Promise<{ recipients: object[], capped: boolean }>}
 */
export async function listCampaignRecipientsMasked(db, { campaignId, show = 'all' }) {
  if (!RECIPIENT_VIEWS.includes(show)) throw new Error(`Unknown recipient view: ${show}`)
  let query = db.from('campaign_recipients')
    .select(COLUMNS)
    .eq('campaign_id', campaignId)
    .not('sent_at', 'is', null)
  if (show === 'opened') query = query.not('opened_at', 'is', null)
  else if (show === 'clicked') query = query.not('clicked_at', 'is', null)
  else if (show === 'not_opened') query = query.is('opened_at', null).is('bounced_at', null)
  else if (show === 'bounced') query = query.not('bounced_at', 'is', null)
  const { data, error } = await query
    .order('sent_at', { ascending: false })
    .limit(RECIPIENT_CAP + 1)
  // A failed read is a failed call, never "nobody received it".
  if (error) throw new Error(`Failed to load recipients: ${error.message}`)

  const rows = data || []
  return {
    recipients: rows.slice(0, RECIPIENT_CAP).map((r) => ({
      name: r.contacts?.name ?? null,
      email: r.contacts?.email ? maskEmail(r.contacts.email) : null,
      sent_at: r.sent_at,
      opened: r.opened_at != null,
      clicked: r.clicked_at != null,
      bounced: r.bounced_at != null,
      unsubscribed: r.unsubscribed_at != null,
    })),
    capped: rows.length > RECIPIENT_CAP,
  }
}
