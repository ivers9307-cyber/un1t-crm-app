// MCPEMAIL.1 — what the approve page shows and what its route acts on, read in
// one place so the two can never disagree. A tool emails a person a test with
// an approve link; this resolves that link for the signed-in person and judges
// it: the approval (theirs, unused, unvoided, unexpired), the campaign's studio
// (access, then the Email Marketing permission), the content key, the timing
// and the audience size.
//
// Runs on the service role, so it scopes itself: the approval is looked up by
// token hash AND the person's profile id, the campaign by the approval's
// campaign_id, and the person must hold the campaign's studio. A bad token,
// another person's token and a campaign at a studio the person does not hold
// all answer the same `not_found`, so nothing about another studio's campaign
// is ever shown.

import { findApproval, campaignContentKey, audienceGrewTooMuch, agentReleaseBlocker } from '@/lib/campaign-approval'
import { emailAudienceCounts } from '@/lib/email-audience-counts'
import { stripUnsetFilterRows } from '@/lib/audience-filter'
import { describeFromAddress } from '@/lib/from-address'
import { hasPermissionForLocation } from '@/lib/permissions'
import { zoneOfLocation } from '@/lib/location-time'
import { dateProblem } from '@/lib/brand-emails/release'

// The sixteen content-key fields (APPROVAL_CONTENT_FIELDS) plus what the page and the release need. Named
// columns; html_content is read for the content key and the preflight only and
// must never be handed to a client component.
export const APPROVAL_CAMPAIGN_COLUMNS = 'id, name, status, scheduled_at, updated_at, '
  + 'location_id, subject, preview_text, from_name, from_email, reply_to, html_content, audience_filter, '
  + 'postmark_stream, ab_subject_b, ab_test_pct, ab_wait_hours, parent_campaign_id, '
  + 'resend_enabled, resend_wait_hours, resend_subject, brand_template'

/**
 * True when the session acts as someone other than the person signed in: a
 * master's "View as" (getCurrentUser sets `impersonatingFrom`, and `user.id`
 * is then the TARGET's) or a tenant support session. An approval belongs to
 * one person, so neither may judge or press it.
 */
export function actingAsSomeoneElse(user) {
  return !!(user?.impersonatingFrom || user?.supportSession)
}

export const OWN_SESSION_MESSAGE = 'You are viewing the CRM as someone else. Approve this campaign from your own session.'

/** The statuses an approval may release (failed campaigns are out of v1). */
export const APPROVABLE_STATUSES = Object.freeze(['draft', 'scheduled'])

const refuse = (reason, extra = {}) => ({ ok: false, reason, ...extra })

// Holds the studio at all (membership, or master). Distinct from the
// permission: someone who still belongs to the studio but lost Email Marketing
// is told so; someone who does not belong there sees the ordinary not-found.
function holdsStudio(user, locationId) {
  if (user?.role === 'master') return true
  return (user?.locations || []).some((l) => l.id === locationId)
}

/**
 * Resolve and judge an approve link for `user`.
 * @returns {Promise<
 *   { ok: true, approval, campaign, studio, counts, sendsAs } |
 *   { ok: false, reason: 'not_found'|'used'|'expired'|'voided'|'changed'|'blocked'|'send_at_passed'|'template_date'|'audience_grew'|'audience_empty'|'no_permission', campaign?, tested?, now? }
 * >}
 * Throws on a read failure (the caller answers 500; never a silent refusal or pass).
 */
export async function loadApprovalView(db, user, token, nowMs = Date.now()) {
  if (!user?.id || typeof token !== 'string' || !token) return refuse('not_found')

  const found = await findApproval(db, { token, profileId: user.id, nowMs })
  if (!found.ok) return refuse(found.code)
  const { approval } = found

  const { data: campaign, error } = await db
    .from('campaigns')
    .select(APPROVAL_CAMPAIGN_COLUMNS)
    .eq('id', approval.campaign_id)
    .maybeSingle()
  if (error) throw new Error(`campaign read failed: ${error.message}`)
  if (!campaign || !holdsStudio(user, campaign.location_id)) return refuse('not_found')
  if (!hasPermissionForLocation(user, campaign.location_id, 'email')) return refuse('no_permission')

  const known = { campaign: { id: campaign.id } }
  if (campaignContentKey(campaign) !== approval.content_key) return refuse('changed', known)
  // Second fence behind the tool's own refusal: even a matching key never
  // releases an A/B test, a resend or a utility send from an agent approval.
  const blocker = agentReleaseBlocker(campaign)
  if (blocker) return refuse('blocked', { ...known, message: blocker })
  if (approval.send_at && Date.parse(approval.send_at) <= nowMs) return refuse('send_at_passed', known)

  const { data: studio, error: studioError } = await db
    .from('locations')
    .select('id, name, timezone')
    .eq('id', campaign.location_id)
    .maybeSingle()
  if (studioError) throw new Error(`studio read failed: ${studioError.message}`)
  if (!studio) return refuse('not_found')
  // TPLLOCK.1 — judged again here: a "Tonight" tested at 23:50 is wrong at 00:05.
  const late = dateProblem(campaign.brand_template, {
    atMs: approval.send_at ? Date.parse(approval.send_at) : nowMs, zone: zoneOfLocation(studio),
  })
  if (late) return refuse('template_date', { ...known, message: late })

  const counts = await emailAudienceCounts(db, {
    filter: stripUnsetFilterRows(campaign.audience_filter),
    locationId: campaign.location_id,
  })
  if (!(counts.eligible > 0)) return refuse('audience_empty', known)
  if (audienceGrewTooMuch(approval.audience_eligible, counts.eligible)) {
    return refuse('audience_grew', { ...known, tested: approval.audience_eligible, now: counts.eligible })
  }

  const { sends_as: sendsAs } = await describeFromAddress(db, campaign.location_id, campaign.from_email ?? null)
  return { ok: true, approval, campaign, studio, counts, sendsAs }
}

const NEW_TEST = 'Ask Claude to send a new test.'

/** The one sentence the page and the route say for a refusal. */
export function approvalRefusalMessage(view) {
  switch (view?.reason) {
    case 'used': return 'This approval has already been used.'
    case 'expired': return `This approval has expired. ${NEW_TEST}`
    // Voided only by: a newer test, an edit or a cancel through Claude, or a
    // test email that failed to send. A CRM edit shows as 'changed' instead.
    case 'voided': return 'This approval was withdrawn: a newer test was sent, or the campaign was edited or cancelled '
      + 'through Claude. Use the link in the newest test email, or ask Claude for a new test.'
    case 'blocked': return view.message
    case 'changed': return `This campaign has changed since the test was sent. ${NEW_TEST}`
    case 'send_at_passed': return `The time this campaign was to be scheduled for has passed. ${NEW_TEST}`
    case 'template_date': return `${view.message} ${NEW_TEST}`
    case 'audience_grew': return `The audience has grown from ${view.tested} to ${view.now} since the test. ${NEW_TEST}`
    case 'audience_empty': return 'Nobody in this audience can be emailed any more, so there is nothing to send.'
    case 'no_permission': return 'You no longer have Email Marketing access at this studio, so you cannot release this campaign.'
    default: return 'This approval link is not valid for you. Check you are signed in as the person the test was sent to.'
  }
}
