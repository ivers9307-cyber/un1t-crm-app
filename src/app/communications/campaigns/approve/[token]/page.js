// MCPEMAIL.1 — /communications/campaigns/approve/[token]: the page a Claude
// test email links to. A press of its one button is the only way a campaign
// an agent prepared is released (POST /api/communications/campaigns/approve/
// [token]).
//
// Signed in only, and deliberately on NO public allowlist: the proxy sends a
// signed-out visitor to /login?redirect=<this path>, and this page does the
// same itself. It sits under /communications, whose layout gates the segment.
// It shows the facts the person tested, the email itself (APPROVESEE.1: the
// button stays off until they say they have looked at it, and with no preview
// there is no button) and the timing the approval carries
// (the page cannot change either). A refusal is one plain sentence; a
// not_found shows nothing about any campaign.
//
// Server component: the client form gets only plain strings (never a function
// prop, which crashes a server→client boundary at render in production).

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { resendSummary, abSummary } from '@/lib/campaign-approval'
import {
  loadApprovalView, approvalRefusalMessage, APPROVABLE_STATUSES, actingAsSomeoneElse, OWN_SESSION_MESSAGE,
} from '@/lib/campaign-approval-view'
import { loadApprovalPreview } from '@/lib/campaign-approval-preview'
import { logError } from '@/lib/log'
import { zoneOfLocation, formatInZone } from '@/lib/location-time'
import { PageHeader } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import CampaignApproveForm from '@/components/CampaignApproveForm'

export const dynamic = 'force-dynamic'

const CAMPAIGNS_HREF = '/communications/sent'
const campaignHref = (id) => `/communications/sent/email/${id}`

function whenIn(at, zone) {
  return formatInZone(at, zone, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
}

function Shell({ children }) {
  return (
    <div className="max-w-2xl px-4 py-5 md:px-8">
      <PageHeader title="Approve an email campaign" />
      <div className="space-y-5">{children}</div>
    </div>
  )
}

function Refusal({ text, href, linkLabel }) {
  return (
    <Shell>
      <p className="text-un1t-text">{text}</p>
      <Link href={href} className={`${TEXT_LINK} inline-flex items-center text-sm max-md:min-h-[44px]`}>{linkLabel}</Link>
    </Shell>
  )
}

function Fact({ label, children }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 py-3 sm:grid-cols-[176px_minmax(0,1fr)]">
      <dt className="text-sm text-un1t-subtle">{label}</dt>
      <dd className="min-w-0 break-words text-un1t-text">{children}</dd>
    </div>
  )
}

export default async function CampaignApprovePage({ params }) {
  const { token } = await params
  const user = await getCurrentUser()
  if (!user) {
    redirect(`/login?redirect=${encodeURIComponent(`/communications/campaigns/approve/${token}`)}`)
  }

  // Under "View as" the session is the target's: show nothing about the campaign.
  if (actingAsSomeoneElse(user)) {
    return <Refusal text={OWN_SESSION_MESSAGE} href={CAMPAIGNS_HREF} linkLabel="Go to campaigns" />
  }

  let view
  try {
    view = await loadApprovalView(createServerClient(), user, token, Date.now())
  } catch {
    return <Refusal text="This approval could not be checked just now. Reload the page to try again." href={CAMPAIGNS_HREF} linkLabel="Go to campaigns" />
  }

  if (!view.ok) {
    const id = view.reason !== 'not_found' && view.reason !== 'no_permission' ? view.campaign?.id : null
    return (
      <Refusal
        text={approvalRefusalMessage(view)}
        href={id ? campaignHref(id) : CAMPAIGNS_HREF}
        linkLabel={id ? 'Open the campaign in the CRM' : 'Go to campaigns'}
      />
    )
  }

  const { approval, campaign, studio, counts, sendsAs } = view
  const zone = zoneOfLocation(studio)
  const when = approval.send_at ? whenIn(approval.send_at, zone) : null
  const whenLabel = when ? `${when} (${zone})` : null
  const people = counts.eligible === 1 ? '1 person' : `${counts.eligible} people`
  // MCPEMAIL.2 — a non-opener resend is part of what the press releases, so
  // the page says so and the button names it.
  const resend = resendSummary(campaign)
  // MCPWRITES.2 — a subject A/B test is part of what the press releases too.
  const abTest = abSummary(campaign, counts.eligible)
  const label = (when ? `Schedule for ${when}` : `Send to ${people} now`) + (abTest ? ', with the subject test' : '') + (resend ? ', then resend' : '')
  // APPROVECOPY.1 — opening this page releases nothing, and the page did not
  // say so: twice the person opened it and took the send for done.
  const notice = when
    ? 'Nothing has been scheduled yet. Press the button below to schedule it.'
    : 'Nothing has been sent yet. Press the button below to send it.'
  // The stored subject keeps its merge tags; say so, or it reads as broken.
  const subjectHasTags = /\{\{[^{}]+\}\}/.test(campaign.subject || '')
  const releasable = APPROVABLE_STATUSES.includes(campaign.status)
  let preview = null
  try {
    preview = await loadApprovalPreview(createServerClient(), user, view)
  } catch (err) {
    logError('campaign-approve', 'preview failed', { campaign_id: campaign.id, err })
  }

  return (
    <Shell>
      <dl className="divide-y divide-un1t-border border-y border-un1t-border">
        <Fact label="Campaign">{campaign.name || 'Untitled campaign'}</Fact>
        <Fact label="Subject">
          {campaign.subject}
          {subjectHasTags && (
            <span className="block text-sm text-un1t-subtle">Text in double curly brackets is filled in for each person when it sends.</span>
          )}
        </Fact>
        <Fact label="Studio">{studio.name}</Fact>
        <Fact label="Sends as">{sendsAs || 'The studio\'s default address'}</Fact>
        <Fact label="Timing">{whenLabel || 'As soon as you approve'}</Fact>
        {abTest && <Fact label="Subject test">{abTest}</Fact>}
        {resend && (
          <Fact label="Resend">
            {resend}
            {/\{\{[^{}]+\}\}/.test(resend) && (
              <span className="block text-sm text-un1t-subtle">Text in double curly brackets is filled in for each person when it sends.</span>
            )}
          </Fact>
        )}
        <Fact label="Head count at test">{approval.audience_eligible}</Fact>
        <Fact label="Head count now">{counts.eligible}</Fact>
      </dl>
      {preview && (
        <section aria-labelledby="email-preview" className="space-y-2">
          <h2 id="email-preview" className="font-semibold text-un1t-text">The email</h2>
          <p className="text-sm text-un1t-subtle">This is how it looks when sent to you. Names, and any part written for members only, change with who gets it. The unsubscribe and view-in-browser links here are for testing only.</p>
          {/* sandbox="": no script runs, and nothing in it can reach the CRM. On the white page an inbox gives it. */}
          <iframe
            srcDoc={preview.html}
            title="The email as it will be sent"
            sandbox=""
            className="block h-[70vh] min-h-[480px] w-full rounded-xl border border-un1t-border bg-white"
          />
        </section>
      )}
      {releasable && !preview ? (
        <p className="text-un1t-text">The email could not be shown, so it cannot be approved from here. Reload the page to try again.</p>
      ) : releasable ? (
        <CampaignApproveForm token={token} label={label} whenLabel={whenLabel} notice={notice} memberStory={campaign.brand_template?.id === 'member-story' || undefined} />
      ) : (
        <p className="text-un1t-text">This campaign is {campaign.status}, so it can no longer be released from an approval.</p>
      )}
      <Link href={campaignHref(campaign.id)} className={`${TEXT_LINK} inline-flex items-center text-sm max-md:min-h-[44px]`}>Open the campaign in the CRM</Link>
    </Shell>
  )
}
