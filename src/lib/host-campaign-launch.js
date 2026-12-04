// HOST-SCHEDULE.1 — the ONE launch path for a host campaign.
//
// Extracted verbatim from POST /api/host/emails/[id]/send (HOST-EMAIL.3 /
// QSTASH.8 / HOST-CONSENT.1) so that Send now and the scheduled fire share
// every gate. Gates, in order:
//
//   1. own campaign (.eq('host_id') is the tenancy boundary) → not_found
//   1b. trigger 'resend_missed' only: status must be 'sent' → not_sent
//   2. sender_domain_verified + sender_email (the operator's kill switch) → sender_not_verified
//   2b. postmark_stream_id for a marketing send → no_stream
//   3. daily cap — campaigns going out now or sent/resent today (UTC) vs email_daily_send_cap → daily_cap
//   4. recipients resolved NOW (consent + per-host suppression) → no_recipients
//      trigger 'resend_missed': the list is then diffed against the
//      campaign's own send rows (resolveMissedRecipients) → nobody_missed
//   5. CAS <from> → sending, stamping recipient_count → cas_lost (0 rows)
//      <from> is 'draft' for trigger 'send_now', 'scheduled' for 'schedule',
//      'sent' for 'resend_missed'.
//      This CAS is the double-send lock for every caller: two clicks, or two
//      overlapping sweeper ticks, and exactly one wins.
//
// Then the fan-out is ENQUEUED (chunked upsert into host_campaign_sends,
// ignoreDuplicates on UNIQUE(campaign_id, contact_id) keeps a retry
// idempotent) and the QStash worker is kicked ONCE, AFTER the last chunk
// (a kick before the rows exist looks "drained" and mis-finalises). A
// partial enqueue returns enqueue_failed and publishes nothing — the
// campaign is already 'sending' and the sweeper cron drains what landed.
//
// HOST-RESEND.1 — trigger 'resend_missed' (POST /api/host/emails/[id]/
// resend-missed) re-launches a SENT campaign for the contacts who never got
// it: everyone the resolver returns now who has no 'sent' row. A contact
// with a 'failed' row (any reason: a send error, a stale claim, or a gate
// refusal that no longer applies because the resolver returns them today)
// is reset to pending through a MERGING upsert (ignoreDuplicates: false) —
// the queue re-gates every claimed row anyway, so a contact still blocked
// simply fails again with a fresh reason. 'sent' rows are excluded from the
// upsert payload, so they are never touched. recipient_count becomes the row
// total after the enqueue (existing rows + newly inserted). The kick gets its
// own dedup id so the original launch's id can't swallow it inside QStash's
// dedup window. The queue's finaliser keeps the FIRST sent_at and stamps
// resent_at (mig 593) when it drains a campaign that already had one.
//
// Returns { ok:true, recipientCount } or { ok:false, reason, status, error }
// where `status` is the HTTP status the send route has always answered
// with and `error` its user-facing message. Reason codes:
//   - Refusals with NO write landed (campaign left untouched): not_found,
//     not_sent (resend only), sender_not_verified, no_stream, daily_cap,
//     no_recipients, nobody_missed (resend only), resolve_failed (the
//     recipient resolver or the send-rows read threw), db_error (a read
//     failed, or the CAS update itself errored: an errored UPDATE commits
//     nothing), cas_lost (the CAS matched 0 rows: someone else won).
//   - Post-CAS failure (campaign is already 'sending'): enqueue_failed (a
//     chunk upsert failed; nothing is published and the sweeper cron
//     drains what landed).

import { resolveHostRecipients } from '@/lib/host-campaign-email'
import { publishQueuePush, HOST_CAMPAIGNS_WORKER_PATH } from '@/lib/qstash'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'

const ENQUEUE_CHUNK = 500 // rows per host_campaign_sends insert statement
const PAGE = 1000 // 1k-row cap discipline for the existing-rows read

/**
 * W1.S1c — the two refusals that tell a host who to ask name the host's
 * ORGANISATION (the gym that verifies its domain and attaches its stream),
 * so they are a function of that brand. `brand` is resolveHostOrgBrand's
 * `name`; it floors on the platform name, never a literal gym.
 * @param {string} [brand]
 */
export function hostSetupMessages(brand) {
  const who = String(brand || '').trim() || PLATFORM_NAME
  return Object.freeze({
    sender_not_verified: `Sending is not enabled. Ask ${who} to verify your sending domain.`,
    no_stream: `Marketing sending is not set up for this host yet. Ask ${who} to attach your Postmark stream.`,
  })
}

/** User-facing refusal copy, moved from the send route. The two setup
 * refusals here are the brand-less floor; launchHostCampaign and the routes
 * answer them through hostSetupMessages(brand). */
export const UTILITY_NEEDS_EVENT_MESSAGE = 'A Utility email can only go to one event\u2019s attendees. Pick an event under Send to, or make it a Marketing email.'

/**
 * HOSTUTILITY.1 — a Utility email reaches people whatever their marketing
 * consent and host unsubscribe (emailabilityReason, host-contact-list.js), on
 * the transactional stream with no unsubscribe header. That is right only for
 * people with a booking the message is about: one event's attendees. Pointed
 * at "everyone", the mailing list or a reminder audience it was a marketing
 * send that skipped every opt-out; two such campaigns reached 252 people
 * before this rule (audit 2026-11-15, item 6). Checked on create, on edit and
 * again at launch, so a draft saved before the rule cannot go out.
 * @param {{ email_type?: string, audience_kind?: string, audience_event_id?: string|null }} campaign
 * @returns {string|null} the refusal, or null when allowed
 */
export function utilityAudienceProblem(campaign) {
  if ((campaign?.email_type ?? 'marketing') !== 'utility') return null
  if (campaign.audience_kind === 'event' && campaign.audience_event_id) return null
  return UTILITY_NEEDS_EVENT_MESSAGE
}

export const LAUNCH_MESSAGES = Object.freeze({
  not_found: 'Not found',
  not_sent: 'Only a sent email can be resent.',
  ...hostSetupMessages(PLATFORM_NAME),
  daily_cap: 'Daily send limit reached.',
  no_recipients: 'No emailable contacts.',
  nobody_missed: 'Everyone who can be emailed already received this.',
  cas_lost: 'This email has already been sent.',
  utility_needs_event: UTILITY_NEEDS_EVENT_MESSAGE,
  // cas_lost under trigger 'resend_missed': the campaign left 'sent' between
  // the read and the CAS, so a resend (or another launch) is already in flight.
  resend_in_flight: 'This email is already being resent.',
})

/** The subset of reason codes that are pre-CAS gate refusals (campaign
 * untouched) — exported so the sweeper can import the set instead of
 * re-typing it. */
export const LAUNCH_GATE_REASONS = Object.freeze(['sender_not_verified', 'no_stream', 'daily_cap', 'no_recipients', 'utility_needs_event'])

const REFUSAL_STATUS = Object.freeze({
  not_found: 404,
  utility_needs_event: 409,
  not_sent: 409,
  sender_not_verified: 409,
  no_stream: 409,
  daily_cap: 409,
  no_recipients: 409,
  nobody_missed: 409,
  cas_lost: 409,
})

const CAS_FROM_STATUS = Object.freeze({
  send_now: 'draft',
  schedule: 'scheduled',
  resend_missed: 'sent',
})

function refuse(reason, error) {
  return { ok: false, reason, status: REFUSAL_STATUS[reason] ?? 500, error: error ?? LAUNCH_MESSAGES[reason] ?? 'Unexpected error' }
}

/**
 * HOST-EMAILS.2 — the one predicate for "this host cannot send this campaign
 * right now". Used by the launch (refusal), the schedule route (early
 * feedback), and the list/report routes (a 'sending' campaign with a
 * reason here is PAUSED: the queue returns 'halted' for the same two
 * conditions and the campaign waits for UN1T).
 * @param {{ sender_domain_verified?: boolean, sender_email?: string|null, postmark_stream_id?: string|null }|null} host
 * @param {{ email_type?: string }} campaign
 * @returns {'sender_not_verified'|'no_stream'|null}
 */
export function hostSendBlockReason(host, campaign) {
  if (!host || !host.sender_domain_verified || !host.sender_email) return 'sender_not_verified'
  if ((campaign?.email_type ?? 'marketing') !== 'utility' && !host.postmark_stream_id) return 'no_stream'
  return null
}

/**
 * The resolver options a campaign row implies. HOST-GROWTH.11 — audience_kind
 * picks the population. Legacy-row guard: an event id on a non-mailing_list
 * row always means a per-event audience (pre-mig-460 writers left
 * audience_kind at its 'all' default) — but a 'non_openers' row is resolved
 * by audience_campaign_id alone, so its audienceEventId is forced to null
 * too: a stale audience_event_id left on a non_openers row (e.g. cloned from
 * an event campaign) would otherwise produce BOTH options, and the resolver's
 * event branch would run first and could return [] before nonOpenersOf is
 * ever consulted. HOST-EMAILS.2 — 'non_openers' resolves to the reminder
 * audience via audience_campaign_id (the parent campaign).
 * @param {{ audience_kind?: string, audience_event_id?: string|null, audience_campaign_id?: string|null, email_type?: string }} campaign
 */
export function resolverOptionsFor(campaign) {
  const audienceEventId = campaign.audience_kind !== 'mailing_list' && campaign.audience_kind !== 'non_openers' ? campaign.audience_event_id || null : null
  return {
    audienceEventId,
    mailingListOnly: campaign.audience_kind === 'mailing_list',
    emailType: campaign.email_type === 'utility' ? 'utility' : 'marketing',
    nonOpenersOf: campaign.audience_kind === 'non_openers' ? campaign.audience_campaign_id || null : null,
    // A non_openers row with no parent must refuse, never resolve the whole list.
    nonOpeners: campaign.audience_kind === 'non_openers',
  }
}

/**
 * HOST-RESEND.1 — who would a resend reach? The resolver's list NOW minus
 * every contact with a 'sent' row on this campaign. `totalRows` is what
 * recipient_count becomes once the missed list is enqueued: every existing
 * row (sent or failed) plus the missed contacts that have no row yet.
 * Throws on any read error — a partial list would silently skip people.
 *
 * Shared by launchHostCampaign (the write) and the recipients route (the
 * count behind the report page's button), so the button and the send can't
 * disagree.
 * @param {object} db  service-role client
 * @param {{ hostId: string, campaign: { id: string, audience_kind?: string, audience_event_id?: string|null, audience_campaign_id?: string|null, email_type?: string } }} args
 * @returns {Promise<{ missed: Array<{ contact_id: string, email: string }>, totalRows: number }>}
 */
export async function resolveMissedRecipients(db, { hostId, campaign }) {
  const recipients = await resolveHostRecipients(db, hostId, resolverOptionsFor(campaign))

  const sentIds = new Set()
  const existingIds = new Set()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('host_campaign_sends')
      .select('contact_id, status')
      .eq('campaign_id', campaign.id)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`host campaign: send rows read failed: ${error.message}`)
    for (const row of data || []) {
      existingIds.add(row.contact_id)
      if (row.status === 'sent') sentIds.add(row.contact_id)
    }
    if (!data || data.length < PAGE) break
  }

  const missed = recipients.filter((r) => !sentIds.has(r.contact_id))
  const newRows = missed.filter((r) => !existingIds.has(r.contact_id)).length
  return { missed, totalRows: existingIds.size + newRows }
}

/**
 * @param {object} db  service-role client
 * @param {{ campaignId: string, hostId: string, trigger: 'send_now'|'schedule'|'resend_missed' }} args
 * @returns {Promise<{ ok: true, recipientCount: number } | { ok: false, reason: string, status: number, error: string }>}
 */
export async function launchHostCampaign(db, { campaignId, hostId, trigger }) {
  const isResend = trigger === 'resend_missed'
  const fromStatus = CAS_FROM_STATUS[trigger] ?? 'draft'

  const { data: campaign, error: campaignErr } = await db
    .from('host_campaigns')
    .select('id, status, audience_kind, audience_event_id, audience_campaign_id, email_type')
    .eq('id', campaignId)
    .eq('host_id', hostId)
    .maybeSingle()
  if (campaignErr) return refuse('db_error', campaignErr.message)
  if (!campaign) return refuse('not_found')
  // The CAS below would refuse this too, but with the wrong words; a resend
  // of anything but a sent campaign is a distinct, plain refusal.
  if (isResend && campaign.status !== 'sent') return refuse('not_sent')
  if (utilityAudienceProblem(campaign)) return refuse('utility_needs_event')

  // Sender identity — HOST_PORTAL_COLS deliberately excludes the sender
  // columns, so load them here. Missing sender_email with verified=true is a
  // provisioning inconsistency; treat it as not-enabled rather than sending
  // from a broken From header.
  const { data: host, error: hostErr } = await db
    .from('event_hosts')
    .select('id, organization_id, sender_domain_verified, sender_email, email_daily_send_cap, postmark_stream_id')
    .eq('id', hostId)
    .maybeSingle()
  if (hostErr) return refuse('db_error', hostErr.message)
  if (!host) return refuse('not_found')

  // HOST-CONSENT.1 kill switch + marketing-needs-a-stream, in one predicate
  // (HOST-EMAILS.2) shared with the schedule route and the list/report PAUSED
  // state. The setup refusals name the host's organisation (W1.S1c); the brand
  // is read only on this path (never throws, floors on the platform name).
  const blocked = hostSendBlockReason(host, campaign)
  if (blocked) return refuse(blocked, hostSetupMessages((await resolveHostOrgBrand(db, host)).name)[blocked])

  // Daily cap: campaigns this host has sent today (UTC midnight — matches
  // the cap's plain reading, no BST wobble on the boundary). The day counted
  // is the day a campaign goes out, never the day its draft was written: one
  // in flight now, or one whose first send (sent_at) or resend (resent_at)
  // finished today, uses one of today's sends. A campaign counts once however
  // often it is resent; one that delivered nothing ('failed') is not counted.
  const now = new Date()
  const utcMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
  const { count: sentToday, error: capErr } = await db
    .from('host_campaigns')
    .select('id', { count: 'exact', head: true })
    .eq('host_id', hostId)
    .or(`status.eq.sending,sent_at.gte.${utcMidnight},resent_at.gte.${utcMidnight}`)
  if (capErr) return refuse('db_error', capErr.message)
  const cap = host.email_daily_send_cap ?? 2
  if ((sentToday || 0) >= cap) return refuse('daily_cap')

  // Recipients resolve at launch time — consent + per-host suppression + dedupe.
  // A resend then subtracts everyone who already has a 'sent' row.
  let recipients
  let recipientCountAfter
  try {
    if (isResend) {
      const { missed, totalRows } = await resolveMissedRecipients(db, { hostId, campaign })
      recipients = missed
      recipientCountAfter = totalRows
    } else {
      recipients = await resolveHostRecipients(db, hostId, resolverOptionsFor(campaign))
      recipientCountAfter = recipients.length
    }
  } catch (e) {
    return refuse('resolve_failed', e?.message || String(e))
  }
  if (recipients.length === 0) return refuse(isResend ? 'nobody_missed' : 'no_recipients')

  // CAS <from>→sending — the double-launch guard. 0 rows = someone else won.
  const { data: claimed, error: casErr } = await db
    .from('host_campaigns')
    .update({ status: 'sending', recipient_count: recipientCountAfter })
    .eq('id', campaign.id)
    .eq('status', fromStatus)
    .select('id')
  if (casErr) return refuse('db_error', casErr.message)
  if (!claimed || claimed.length === 0) return refuse('cas_lost', isResend ? LAUNCH_MESSAGES.resend_in_flight : undefined)

  // A resend MERGES (ignoreDuplicates: false) so an old failed row comes back
  // to pending with its failure cleared; a first launch ignores duplicates so
  // a retried enqueue is idempotent.
  const rows = recipients.map((r) => ({
    campaign_id: campaign.id,
    contact_id: r.contact_id,
    email: r.email,
    status: 'pending',
    ...(isResend ? { failed_reason: null, claimed_at: null } : {}),
  }))
  for (let i = 0; i < rows.length; i += ENQUEUE_CHUNK) {
    const chunk = rows.slice(i, i + ENQUEUE_CHUNK)
    const { error } = await db
      .from('host_campaign_sends')
      .upsert(chunk, { onConflict: 'campaign_id,contact_id', ignoreDuplicates: !isResend })
    if (error) return refuse('enqueue_failed', `Queueing failed: ${error.message}`)
  }

  // QSTASH.8 — one campaign-level kick, after every chunk landed. Dedup id
  // is DASH-ONLY (QStash 400s on colons). Fire-and-forget. A resend gets a
  // fresh id per launch (see header).
  try {
    await publishQueuePush({
      path: HOST_CAMPAIGNS_WORKER_PATH,
      body: { campaignId: campaign.id },
      deduplicationId: isResend ? `host-campaign-${campaign.id}-resend-${Date.now()}` : `host-campaign-${campaign.id}-kick`,
    })
  } catch {
    // publishQueuePush swallows its own errors; belt-and-braces only.
  }

  return { ok: true, recipientCount: recipients.length }
}
