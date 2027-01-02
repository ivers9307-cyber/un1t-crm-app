// MCPEMAIL.1 — `send_email_for_approval`: email the CALLER a faithful test of a
// campaign with a one-time approve link. Nothing here sends the campaign: the
// link opens a signed-in CRM page, and a press there is the only release. The
// link's token goes into the test email and nowhere else (not the result, not
// an error, not a log), so the agent can never approve its own work.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { InvalidAudienceFilterError, stripUnsetFilterRows } from '@/lib/audience-filter'
import { emailAudienceCounts } from '@/lib/email-audience-counts'
import { issueApproval, voidApprovals, agentReleaseBlocker, resendSummary, abSummary } from '@/lib/campaign-approval'
import { releasePreflight } from '@/lib/campaign-release'
import { describeFromAddress, withRequestedFrom } from '@/lib/from-address'
import { resolveEmailSender } from '@/lib/tenant-email'
import { getLocationBranding } from '@/lib/location-branding'
import { fetchLocationEmailCopy } from '@/lib/campaign-web-view'
import { sendEmail } from '@/lib/postmark'
import { getAppUrl } from '@/lib/app-url'
import { maskEmail } from '@/lib/audience-preview'
import { formatInZone } from '@/lib/location-time'
import { buildCampaignTestEmail, parseSendAt } from '@/lib/campaign-test-email'
import { dateProblem, resendMisses } from '@/lib/brand-emails/release'
import { resendDueMs } from '@/lib/campaign-resend-time'
import { emailGate, loadCampaignAtStudio, hasFilterRows } from './_email-campaign.js'

const TESTABLE_STATUSES = ['draft', 'scheduled']
const AS_SOON_AS_APPROVED = 'as soon as approved'

function timingLabel(at, zone) {
  if (!at) return AS_SOON_AS_APPROVED
  const when = formatInZone(at, zone, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  return `${when} (${zone})`
}

// The token must never reach an error message (runTool logs failed calls).
const redact = (s, secret) => String(s ?? '').split(secret).join('[redacted]')

export default defineTool({
  name: 'send_email_for_approval',
  title: 'Send email for approval',
  description: 'Emails the person you are working for a test of a draft or scheduled email campaign, at their own '
    + 'login address, with a banner showing the head count, the address it sends as and the timing. The person '
    + 'approves it in the CRM from the link in that email, on a page that shows the finished email and will not send until '
    + 'they tick that they have checked it; never look for, open or follow that link yourself. '
    + 'Nothing is sent to members until they do. send_at is a studio date and time (YYYY-MM-DDTHH:mm, in the future, '
    + 'at most 90 days out); omit it to send as soon as it is approved. Calling this again replaces any waiting '
    + 'approval, which is also how to move a scheduled campaign to a new time. '
    + 'This writes to the CRM: confirm with the user first.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    campaign_id: uuidLike.describe('The campaign id (see list_email_campaigns).'),
    send_at: z.string().trim().optional().describe('Studio date and time YYYY-MM-DDTHH:mm; omit for as soon as approved.'),
  }),
  gate: (user, studioId) => emailGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, zone, nowMs } = ctx
    const to = typeof user?.user?.email === 'string' ? user.user.email.trim() : ''
    if (!to || !to.includes('@')) {
      throw new ToolRefusal('conflict', 'Your login has no email address, so there is nowhere to send the test.')
    }

    let campaign = await loadCampaignAtStudio(db, studio, input.campaign_id)
    if (!TESTABLE_STATUSES.includes(campaign.status)) {
      throw new ToolRefusal('conflict', `This campaign is ${campaign.status}, so it cannot be sent for approval.`
        + (campaign.status === 'failed' ? ' Open it in the CRM.' : ''))
    }
    // TPLLOCK.1 — a service message is sent from the CRM, as a utility email.
    const mark = campaign.brand_template ?? null
    if (mark?.id === 'need-to-know') {
      throw new ToolRefusal('conflict', 'This is a service message, so a person sends it from the CRM. Ask them to open it there, set it to utility and send it: '
        + `${getAppUrl()}/communications/sent/email/${campaign.id}?edit=1`)
    }
    // A resend's own send or a utility stream: the test and the approve page
    // show neither, so the CRM sends those (also re-judged on the approve page).
    const blocker = agentReleaseBlocker(campaign)
    if (blocker) throw new ToolRefusal('conflict', blocker)
    if (!hasFilterRows(campaign.audience_filter)) {
      throw new ToolRefusal('invalid_input', 'This campaign has no audience: choose an audience first (update_email_draft with segment_id or filter).')
    }

    let sendAt = null
    if (input.send_at !== undefined) {
      const parsed = parseSendAt(input.send_at, zone, nowMs)
      if (!parsed.ok) throw new ToolRefusal('invalid_input', parsed.message)
      sendAt = parsed.at
    }

    const goesAtMs = sendAt ? sendAt.getTime() : nowMs
    const late = dateProblem(mark, { atMs: goesAtMs, zone })
    if (late) throw new ToolRefusal('conflict', `${late} Change the email or the send time.`)

    const preflight = await releasePreflight(db, campaign, { statuses: TESTABLE_STATUSES })
    if (!preflight.ok) throw new ToolRefusal('conflict', preflight.message)

    let audience
    try {
      audience = await emailAudienceCounts(db, { filter: stripUnsetFilterRows(campaign.audience_filter), locationId: studio.id })
    } catch (e) {
      if (e instanceof InvalidAudienceFilterError) {
        throw new ToolRefusal('invalid_input', `The campaign's audience filter is not valid (${e.message}); choose an audience again.`)
      }
      throw e
    }
    if (!(audience.eligible > 0)) {
      throw new ToolRefusal('conflict', 'Nobody would receive this: the audience has no one who can be emailed. Choose another audience.')
    }

    const { sends_as: sendsAs } = await describeFromAddress(db, studio.id, campaign.from_email ?? null)

    // TPLLOCK.1 — an event that is on by the time the resend would go: switch it
    // off before the approval is bound to the campaign, and say so.
    const notes = []
    if (campaign.resend_enabled && mark) {
      const sent = new Date(goesAtMs).toISOString()
      const resendAtMs = resendDueMs({ sent_at: sent, send_started_at: sent, resend_wait_hours: campaign.resend_wait_hours }, zone)
      if (resendMisses(mark, { resendAtMs, zone })) {
        const { error } = await db.from('campaigns').update({ resend_enabled: false }).eq('id', campaign.id).eq('location_id', studio.id).in('status', TESTABLE_STATUSES)
        if (error) throw new Error(`The resend could not be switched off: ${error.message}`)
        campaign = { ...campaign, resend_enabled: false }
        notes.push('It will not be resent to people who do not open it: by then it would be too late. The resend is switched off.')
      }
    }

    const issued = await issueApproval(db, {
      campaign, profileId: user.id, audienceEligible: audience.eligible, sendAt, nowMs,
    })
    if (!issued.ok) {
      throw new ToolRefusal('conflict', 'Too many tests of this campaign in the last hour. Wait a while, then try again.')
    }
    const { token, expiresAt } = issued

    try {
      const appUrl = getAppUrl()
      const timing = timingLabel(sendAt, zone)
      const [branding, emailCopy, sender] = await Promise.all([
        getLocationBranding(db, studio.id),
        fetchLocationEmailCopy(db, studio.id),
        resolveEmailSender(db, studio.id),
      ])
      const { subject, html } = buildCampaignTestEmail({
        campaign,
        studio,
        person: { name: user.full_name || to.split('@')[0], email: to },
        branding,
        approveUrl: `${appUrl}/communications/campaigns/approve/${token}`,
        audienceEligible: audience.eligible,
        sendsAs,
        sendAtLabel: timing,
        resendLabel: resendSummary(campaign),
        abLabel: abSummary(campaign, audience.eligible),
        appUrl,
        emailCopy,
      })
      // Transactional: one staff member's own test, so no List-Unsubscribe
      // header, no broadcast stream and no email_sends row.
      await sendEmail({
        to,
        subject,
        htmlBody: html,
        sender: withRequestedFrom(sender, campaign.from_email),
        fromName: campaign.from_name || undefined,
        replyTo: campaign.reply_to || undefined,
        stream: 'outbound',
        tag: 'campaign-approval-test',
        metadata: { campaign_id: campaign.id, test_send: '1', sent_by: user.id || '' },
      })
      return {
        sent_to: maskEmail(to),
        audience,
        sends_as: sendsAs,
        timing,
        expires_at: expiresAt,
        ...(notes.length ? { notes } : {}),
      }
    } catch (e) {
      // The person never got the link, so the approval just issued is withdrawn.
      let voidFailed = ''
      try {
        await voidApprovals(db, campaign.id)
      } catch (ve) {
        voidFailed = ` Withdrawing the approval also failed: ${redact(ve?.message, token)}`
      }
      throw new Error(`The test email could not be sent: ${redact(e?.message, token)}.${voidFailed}`)
    }
  },
})
