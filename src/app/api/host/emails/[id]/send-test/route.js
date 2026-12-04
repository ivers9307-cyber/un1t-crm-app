// POST /api/host/emails/[id]/send-test — send ONE rendered copy of a draft
// host campaign to the signed-in person's OWN address so they can check it in
// a real inbox before it goes to the list (HOST-EMAIL.10).
//
// CRM campaigns have had this since CAMPAIGN.1; host campaigns never did, so
// the only review surface was the composer preview. That preview is not
// faithful: it renders the raw body, while the real send puts it through
// renderHostCampaignHtml, which SANITIZES (stripping <style>/<meta>/<script>,
// so every media query in a pasted Canva or Unlayer export disappears) and
// injects the mandatory unsubscribe footer. A host could therefore approve a
// layout in the composer that no recipient will ever see.
//
// Differences vs the real send, and only these:
//   - one recipient, no audience resolution and no consent query: the copy
//     goes to the address the person signed in with and to no other, and a
//     host has a small daily budget of tests (TEST_SENDS_PER_DAY). A test
//     leaves on the same Postmark server as every real send, so it is never
//     a way to mail an address of the sender's choosing
//   - subject prefixed "[TEST] "
//   - merge tags render against sample values, since there is no contact
//   - the unsubscribe link is an inert placeholder token — the footer's
//     PRESENCE and position are what a test is checking; a live token would
//     let a mis-forwarded test unsubscribe a real contact
//   - writes NOTHING about the campaign: no host_campaign_sends rows, no
//     status change, no daily-cap consumption. A test must never move the
//     campaign's state. (Its only write is the test budget's own counter.)
//
// Everything else is deliberately identical to host-campaign-queue.js so the
// test reproduces the delivered email: same renderer, same From/Reply-To, the
// same stream split (utility rides 'outbound', marketing 'broadcast'), and —
// since HOST-CONSENT.1 — the same wire MessageStream (host.postmark_stream_id
// on a marketing send), gated the same way the real send route gates it, so a
// host missing that stream setup finds out from a test, not a real send.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { renderHostCampaignHtml } from '@/lib/host-campaign-email'
import { sendEmail, applyMergeTags } from '@/lib/postmark'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { validateBody } from '@/lib/validate'
import { hostSetupMessages } from '@/lib/host-campaign-launch'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Tests one host may send in a day (a fixed 24-hour window), whoever presses
// the button: enough to work on a layout, not a way to send in volume.
const TEST_SENDS_PER_DAY = 20

const Schema = z.object({
  // The recipient is always the session's own email. Under an admin "view as
  // host" session that is the ADMIN's email, not the host's (host-auth returns
  // the staff user's address for an impersonated session): the operator
  // testing the draft gets the copy, not the host. `to` is optional and is
  // accepted only when it names that same address.
  to: z.string().trim().email().optional(),
})

export async function POST(request, props) {
  const params = await props.params
  const session = await getCurrentHost()
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response

  const db = createServerClient()

  // Own campaign or 404 — the .eq('host_id') is the tenancy boundary, and 404
  // (not 403) keeps campaign ids un-enumerable, like every other host route.
  const { data: campaign } = await db
    .from('host_campaigns')
    .select('id, status, subject, body_html, email_type')
    .eq('id', params.id)
    .eq('host_id', session.host.id)
    .maybeSingle()
  if (!campaign) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

  // Sender identity — HOST_PORTAL_COLS excludes the sender columns, so load
  // them here, exactly as the real send route does.
  const { data: host } = await db
    .from('event_hosts')
    .select('id, name, email, organization_id, sender_domain_verified, sender_email, sender_name, reply_to_email, postmark_stream_id, anchor_location_id')
    .eq('id', session.host.id)
    .maybeSingle()
  if (!host) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

  // W1.S1c: the setup refusals name the host's organisation, word for word
  // what the real send answers (hostSetupMessages).
  const setupRefusal = async (reason) => NextResponse.json(
    { success: false, error: hostSetupMessages((await resolveHostOrgBrand(db, host)).name)[reason] },
    { status: 409 },
  )

  // The kill switch applies to a test too: this is a real email leaving the
  // host's domain, so letting a test bypass the gate would be a hole in it.
  if (!host.sender_domain_verified || !host.sender_email) return setupRefusal('sender_not_verified')

  // HOST-CONSENT.1 — a test send must exercise the SAME stream the real send
  // uses, so a missing stream fails here first, not on the real send.
  if (campaign.email_type !== 'utility' && !host.postmark_stream_id) return setupRefusal('no_stream')

  if (!campaign.subject || !campaign.body_html) {
    return NextResponse.json(
      { success: false, error: 'Add a subject and some content before sending a test.' },
      { status: 400 },
    )
  }

  const recipient = (session.email || '').trim().toLowerCase()
  if (!recipient.includes('@')) {
    return NextResponse.json(
      { success: false, error: 'There is no email address on your account to send a test to.' },
      { status: 400 },
    )
  }
  if (validation.data.to && validation.data.to.toLowerCase() !== recipient) {
    return NextResponse.json(
      { success: false, error: 'A test email is sent to your own address only.' },
      { status: 400 },
    )
  }

  // Spent only by a request that is about to send.
  const budget = await checkRateLimit(db, `host-email-test:${session.host.id}`, { max: TEST_SENDS_PER_DAY, windowMs: 24 * 60 * 60_000 })
  if (!budget.allowed) {
    return rateLimitResponse(budget, 'You have sent the most test emails allowed in one day. Try again tomorrow.')
  }

  // An inert token: the footer must RENDER (that is most of what a test is
  // for), but a real signed token in an email the host may forward around
  // would let a stranger unsubscribe a genuine contact.
  // W1.L3a — on the tenant host of the host's anchor location, as the real
  // send's footer link is (host-campaign-queue.js).
  let baseUrl
  try { baseUrl = await resolveCustomerBaseUrl(db, host.anchor_location_id) } catch { baseUrl = '' }
  const unsubscribeUrl = `${baseUrl}/unsubscribe/host/test-token`

  // Sample personalisation — there is no contact behind a test address, and
  // shipping a literal {{first_name}} would misrepresent the real send.
  const sampleContact = {
    first_name: 'Sample',
    last_name: 'Recipient',
    name: 'Sample Recipient',
    email: recipient,
  }

  const htmlBody = applyMergeTags(
    renderHostCampaignHtml({
      host,
      subject: campaign.subject,
      bodyHtml: campaign.body_html,
      unsubscribeUrl,
    }),
    sampleContact,
    { unsubscribe_url: unsubscribeUrl },
  )
  const subject = '[TEST] ' + (applyMergeTags(campaign.subject, sampleContact, {}, { html: false }) || campaign.subject)

  const senderName = host.sender_name || host.name || ''
  const from = `"${senderName.replace(/"/g, "'")}" <${host.sender_email}>`

  try {
    const result = await sendEmail({
      to: recipient,
      from,
      replyTo: host.reply_to_email || host.email || undefined,
      subject,
      htmlBody,
      // HOST-CONSENT.1 — same wire stream as the real send (host-campaign-queue.js).
      stream: campaign.email_type === 'utility' ? 'outbound' : 'broadcast',
      postmarkStream: campaign.email_type === 'utility' ? undefined : host.postmark_stream_id,
      tag: 'host-campaign-test',
      metadata: { host_campaign_id: campaign.id, host_id: host.id, test_send: '1' },
      unsubscribeUrl,
    })
    return NextResponse.json({
      success: true,
      data: { to: recipient, message_id: result?.messageId || null },
    })
  } catch (e) {
    return NextResponse.json(
      { success: false, error: `Test send failed: ${e?.message || e}` },
      { status: 502 },
    )
  }
}
