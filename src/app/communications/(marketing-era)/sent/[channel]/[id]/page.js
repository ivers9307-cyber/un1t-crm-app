// /communications/sent/[channel]/[id] — the ONE detail route for every send.
//
// COMMS-IA.1. The Sends table used to exit into three unrelated chromes
// (SMS left with Twilio in TWILIO-RETIRE.1; an sms/<id> URL is now a 404):
//
//   SMS       /communications/sms/broadcasts/[id]   in the Communications shell
//   WhatsApp  /whatsapp/broadcasts/[id]             bare, outside the shell
//   Email     /email/campaigns/[id]                 full viewport, own top bar
//
// Three URL spaces, three headers, three back-links, two of them outside the
// hub the operator was working in. All three now resolve here: one segment
// under the list they came from, so the Communications layout (shell + tab
// strip, and its auth gate) wraps every one of them and SendDetailHeader gives
// them a single header and back-link.
//
// The BODIES stay per-channel — a WhatsApp drip and an email campaign report
// genuinely different things — so this file is a dispatcher: auth, channel
// validation, the per-channel permission gate, then the loader for that
// channel. Both loaders live in this file rather than in sibling
// modules on purpose: check:location-scoping reads tenant scoping as
// FILE-LEVEL evidence (`assertLocationAccess(` anywhere in the page), so
// splitting them would move the guards out of the scanner's view.
//
// Old paths keep back-compat at the config level (legacy-redirects.js at
// the repo root, 307s), invariants tested in
// src/lib/legacy-redirects.test.js — those URLs are bookmarked and one of
// them is linked from notification email, so a 404 was never an option.

import { canExportContactsAt } from '@/lib/contact-export-gate'
import { notFound, redirect } from 'next/navigation'
import { zoneOfLocation } from '@/lib/location-time'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { dripWindowStatus } from '@/lib/whatsapp-drip'
import { loadCampaignRecipientStats, campaignDisplayStats } from '@/lib/campaign-display-stats'
import { isCampaignContentEditable } from '@/lib/campaign-editability'
import {
  loadWhatsappBroadcastRecipientStats,
  countWhatsappSentToday,
  whatsappBroadcastDisplayStats,
} from '@/lib/whatsapp-broadcast-stats'
import { loadWhatsappBroadcastReplyCounts } from '@/lib/whatsapp-broadcast-replies'
import { readSignoffLocation, signoffWindow, signoffMessage, isOrganizationAdminFor, signedContentKey } from '@/lib/whatsapp-blast-signoff'
import WABroadcastEditor from '@/components/WABroadcastEditor'
import CampaignDetail from '@/components/CampaignDetail'
import CampaignEditor from '@/components/CampaignEditor'

export const dynamic = 'force-dynamic'

// Channel → the permission that gates it. Same keys /communications/sent uses
// to decide whether a channel's rows appear in the list at all, so a row you
// can see is a row you can open and nothing else is reachable by typing a URL.
const CHANNEL_PERMISSION = { whatsapp: 'whatsapp', email: 'email' }

export default async function SendDetailPage(props) {
  const params = await props.params
  const searchParams = (await props.searchParams) || {}
  const { channel, id } = params

  const permission = CHANNEL_PERMISSION[channel]
  // An unrecognised channel is a 404, not a redirect: there is no sensible
  // "nearest" page and a redirect would confirm the segment shape.
  if (!permission) notFound()

  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // PAGEGATES.1 — coarse pre-check only; each renderer decides the channel
  // permission at the row's own location, as the send routes do.
  if (!hasPermissionAtAnyLocation(user, permission)) redirect('/communications')

  const db = createServerClient()

  if (channel === 'whatsapp') return renderWhatsapp(db, user, id)
  return renderEmail(db, user, id, searchParams)
}

// TZ.4 — the row's studio zone, off the user object (every location the user
// can open carries `timezone`; gateRow has already proved access). Display
// only: the audience builder's "today" default.
function zoneOfUserLocation(user, locationId) {
  return zoneOfLocation((user.locations || []).find((l) => l.id === locationId) || null)
}

// PAGEGATES.1 — membership 404s (as before); the channel permission is
// judged at the row's location, the one its send route judges at.
function gateRow(user, row, permission) {
  if (!row || assertLocationAccess(user, row.location_id)) notFound()
  if (!hasPermissionForLocation(user, row.location_id, permission)) redirect('/communications')
}

// ── WhatsApp ───────────────────────────────────────────────────────
async function renderWhatsapp(db, user, id) {
  const { data: broadcast } = await db.from('whatsapp_broadcasts')
    .select('*, whatsapp_templates(*), whatsapp_broadcast_recipients(*, contacts(name, phone, wa_phone))')
    .eq('id', id)
    .single()

  // IDOR guard — a broadcast (and its recipients' names/numbers) must belong to
  // a location the user can access. 404 (not 403) so foreign ids aren't
  // enumerable.
  gateRow(user, broadcast, 'whatsapp')

  // PAGEGATES.1 — the broadcast's own studio's templates, not the active one's.
  const { data: templates } = await db.from('whatsapp_templates')
    .select('*')
    .eq('location_id', broadcast.location_id)
    .eq('status', 'APPROVED')
    .order('name')

  // Failed recipients — fetched separately (the embed above is capped at 1000
  // rows for a large drip). Name · number · failure reason, newest first.
  const { data: failedRecipients } = await db.from('whatsapp_broadcast_recipients')
    .select('id, error_message, failed_at, contacts(name, wa_phone, phone)')
    .eq('broadcast_id', id)
    .eq('status', 'failed')
    .order('failed_at', { ascending: false })
    .limit(200)

  // COMMS-DETAIL-FIX.1 — the live recipient-row counts, for EVERY broadcast,
  // not just a drip. They were computed for an in-flight drip only, while the
  // finished-broadcast cards read whatsapp_broadcasts.total_* — which is how
  // one screen came to show "FAILED 0" above "Failed sends (22)". Everything
  // the body renders (cards, drip panel, recipients tab count, the failed-box
  // header) now comes off this one object, so they cannot disagree.
  //
  // The status column PROGRESSES in place, so "sent" is counted as
  // sent|delivered|read and "delivered" as delivered|read — see
  // whatsapp-broadcast-stats.js. No migration: five count-only queries need no
  // aggregate rpc, and code that depended on an unapplied one would 500.
  // WAREPLIES.1 — what people did next: how many wrote back and how many
  // opted out, counted from the message rows and the consent log (no text, no
  // names). Only for a finished broadcast, where the results panel shows it.
  // Started here so it runs beside the recipient counts, not after them. Only
  // `ok`, `tooLarge` and the counts cross to the client, never the error text.
  const finished = broadcast.status === 'sent' || broadcast.status === 'cancelled'
  const replyCountsPending = finished ? loadWhatsappBroadcastReplyCounts(db, broadcast) : null

  const recipientStats = await loadWhatsappBroadcastRecipientStats(db, id)
  const stats = whatsappBroadcastDisplayStats(broadcast, recipientStats)

  let replies = null
  if (replyCountsPending) {
    const answer = await replyCountsPending
    replies = { ok: answer.ok === true, tooLarge: answer.tooLarge === true, counts: answer.ok ? answer.counts : null }
  }

  // The drip panel additionally needs today's rolling-24h cap usage and the
  // send-window state; the counts themselves come from `stats` like everything
  // else.
  let dripProgress = null
  if (broadcast.delivery_mode === 'drip') {
    dripProgress = {
      sentToday: await countWhatsappSentToday(db, id),
      window: dripWindowStatus(new Date(), {
        start: broadcast.send_window_start, end: broadcast.send_window_end,
        tz: broadcast.send_window_tz, paused: !!broadcast.paused_at,
      }),
    }
  }

  // WAORGNUMBER.4 (R7) — the blast sign-off state, for the Send button. Only
  // these fields cross into the client component (never the studio's
  // `settings`, which hold credentials). Display only: the routes and the send
  // engine enforce the gate, so an unreadable studio just hides the notice.
  let signoff = null
  try {
    const signoffLocation = await readSignoffLocation(db, broadcast.location_id)
    const win = signoffWindow(signoffLocation)
    if (win) {
      signoff = {
        message: signoffMessage(signoffLocation.name, win.until),
        canSignOff: isOrganizationAdminFor(user, signoffLocation.organization_id),
        signedOff: Boolean(broadcast.signed_off_by),
        // The content this page shows: a sign-off of anything else is refused.
        contentKey: signedContentKey(broadcast),
      }
    }
  } catch { /* display only */ }

  return (
    <WABroadcastEditor
      broadcast={broadcast}
      signoff={signoff}
      templates={templates || []}
      locationId={broadcast.location_id}
      locationTimeZone={zoneOfUserLocation(user, broadcast.location_id)}
      userId={user.id}
      failedRecipients={failedRecipients || []}
      stats={stats}
      replies={replies}
      dripProgress={dripProgress}
    />
  )
}

// ── Email ──────────────────────────────────────────────────────────
async function renderEmail(db, user, id, searchParams) {
  const { data: campaign } = await db.from('campaigns')
    .select('*')
    .eq('id', id)
    .single()

  // IDOR guard — campaign (and its recipients) must belong to a location the
  // user can access. 404 (not 403) so foreign ids aren't enumerable. Must run
  // BEFORE the draft/edit branch below, or a foreign draft would open in the
  // editor.
  gateRow(user, campaign, 'email')

  // CAMPAIGN.4 — drafts (and any URL with ?edit=1) open in the editor.
  //
  // CAMPHIST.1 — but ONLY while the campaign's content may still change.
  // `?edit=1` used to open the full editor on any status, including 'sent'.
  // That is not a cosmetic problem: CampaignEditor then saved by writing the
  // `campaigns` row directly from the browser Supabase client, so no route's
  // 409 ran and the mig 014 RLS policy (FOR ALL, no status predicate)
  // permitted it (since MEMBERWRITESWEEP.1e it saves through
  // PUT /api/communications/campaigns/[id], which refuses a locked campaign,
  // and mig 684 closes the table to clients). The campaign's recipients,
  // opens, clicks and monthly rollups then describe an email nobody was sent,
  // with no copy of the real one anywhere. Reuse goes through
  // POST /api/campaigns/[id]/duplicate instead.
  const editRequested = searchParams?.edit === '1' || searchParams?.edit === 'true'
  const isDraft = campaign.status === 'draft'

  if ((isDraft || editRequested) && isCampaignContentEditable(campaign.status)) {
    return (
      <CampaignEditor
        campaign={campaign}
        locationId={campaign.location_id || user.activeLocation?.id}
        locationTimeZone={zoneOfUserLocation(user, campaign.location_id || user.activeLocation?.id)}
        userId={user.id}
      />
    )
  }

  const { data: recipients } = await db.from('campaign_recipients')
    .select('*, contacts(name, email)')
    .eq('campaign_id', id)
    .order('sent_at', { ascending: false })
    .limit(100)

  // REPORT-SOT.2 — the displayed figures come from campaign_recipients, not
  // from campaigns.total_*. The counters miss every send-time rejection (they
  // are counted from email_sends, which never gets a row for one). The rpc is
  // safe to call with this id: the IDOR guard above already resolved the
  // campaign through assertLocationAccess.
  const recipientStats = await loadCampaignRecipientStats(db, [id])

  // CAMPAIGN-AB — per-variant sends/opens for the A/B panel (mig 398).
  let abStats = null
  if (campaign.ab_subject_b) {
    const { data } = await db.rpc('campaign_ab_variant_stats', { p_campaign_id: id })
    abStats = data || []
  }

  // CAMPAIGN-RESEND (mig 506) — parent/child linkage for the banner and the
  // "Resend of …" header line. At most one child (partial unique idx).
  const { data: resendChild } = await db.from('campaigns')
    .select('id, name, status')
    .eq('parent_campaign_id', id)
    .maybeSingle()
  let resendParent = null
  if (campaign.parent_campaign_id) {
    const { data } = await db.from('campaigns')
      .select('id, name')
      .eq('id', campaign.parent_campaign_id)
      .maybeSingle()
    resendParent = data
  }

  return (
    <CampaignDetail
      campaign={campaign}
      recipients={recipients || []}
      stats={campaignDisplayStats(campaign, recipientStats)}
      abStats={abStats}
      resendChild={resendChild}
      resendParent={resendParent}
      locationId={campaign.location_id}
      timezone={zoneOfUserLocation(user, campaign.location_id)}
      userId={user.id}
      canExportRecipients={canExportContactsAt(user, campaign.location_id)}
    />
  )
}
