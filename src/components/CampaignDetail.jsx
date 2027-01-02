'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { campaignPath, campaignRequest } from '@/lib/campaign-route-client'
import {
  Mail, Eye, MousePointerClick, AlertTriangle,
  Ban, Send, CheckCircle2, XCircle, RotateCcw, X, Clock, SkipForward, Loader2, Copy
} from 'lucide-react'
import { Button, EmptyState, Tag, buttonClasses } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from './use-ask'
import { askPastDate } from './template-date-ask'
import { useOnce } from './communications/use-once'
import { neverAnswered, notKnown, readAnswer } from '@/lib/send-answer'
import SendDetailHeader from './communications/SendDetailHeader'
import SendStatusPill from './communications/SendStatusPill'
import SendTabs from './communications/SendTabs'
import RecipientRows, { recipientTime } from './communications/RecipientRows'
import Overview from './campaign-detail/Overview'
// COMMSFIX.F.4 — per-link click report (mig 510), self-contained so this
// file's diff stays small while #1314 rewrites the header/controls region.
import CampaignLinkReport from './CampaignLinkReport.jsx'
import CampaignOutcomeReport from './CampaignOutcomeReport.jsx'
// REPORT-SOT.2 — every figure on this page is counted from campaign_recipients.
// campaigns.total_* is still written and still on disk; it is just no longer
// what an operator reads. See campaign-display-stats.js for the measurements.
import { campaignDisplayStats, NO_RECIPIENT_STATS } from '@/lib/campaign-display-stats'
import { useLocationBrand } from './use-location-brand'
import { resendDueMs } from '@/lib/campaign-resend-time'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'

// COMMSFIX.D.1a — the header chip used to be a hardcoded green "Sent" for
// every campaign, including scheduled/queued/sending/cancelled ones — i.e. it
// lied in exactly the states where the operator is deciding whether to
// intervene. COMMS-DETAIL-FIX.4 moved the map itself to
// src/lib/send-status-display.js (values unchanged) so SMS and WhatsApp render
// the same labels and the same light-theme chip recipe instead of each doing
// their own thing; SendStatusPill is the shared renderer.

// COMMSFIX.D.1c — pre-send and terminal-skip statuses were missing, and the
// lookup fell back to `sent` — so a queued, mid-send, cancelled or
// frequency-capped recipient all rendered as a green "Sent" row.
const recipientStatusConfig = {
  queued:    { label: 'Queued',     icon: Clock,           tone: 'apricot' },
  sending:   { label: 'Sending',    icon: Loader2,         tone: 'apricot' },
  sent:      { label: 'Sent',       icon: Send,            tone: 'neutral' },
  delivered: { label: 'Delivered',  icon: CheckCircle2,    tone: 'mint' },
  opened:    { label: 'Opened',     icon: Eye,             tone: 'mint' },
  clicked:   { label: 'Clicked',    icon: MousePointerClick, tone: 'mint' },
  bounced:   { label: 'Bounced',    icon: XCircle,         tone: 'rose' },
  failed:    { label: 'Failed',     icon: AlertTriangle,   tone: 'rose' },
  complained:{ label: 'Complained', icon: Ban,             tone: 'rose' },
  cancelled: { label: 'Cancelled',  icon: X,               tone: 'neutral' },
  // FREQ-CAP.1 terminal skip — not an error, and never retried.
  skipped_frequency_cap: { label: 'Skipped (frequency cap)', icon: SkipForward, tone: 'neutral' },
}

const PHONE = 'max-md:min-h-[44px]'

export default function CampaignDetail({ campaign, recipients = [], stats = null, abStats = null, resendChild = null, resendParent = null, locationId, timezone = undefined, userId: _userId, canExportRecipients = false }) {
  // W1.S2 — the From NAME is the operator's or the studio's brand. The From
  // ADDRESS (campaign.from_email) applies only when it is on the org's
  // verified sending domain; otherwise the platform address sends with the
  // From name, and the details card says so.
  const { companyName: brand } = useLocationBrand(locationId)
  const fromDisplayName = campaign.from_name || brand || ''
  const fromLine = campaign.from_email
    ? (fromDisplayName ? `${fromDisplayName} <${campaign.from_email}>` : campaign.from_email)
    : (fromDisplayName || '—')
  const router = useRouter()
  const [ask, askDialog] = useAsk()
  const [once] = useOnce()
  const [tab, setTab] = useState('overview')  // overview, recipients, preview
  // COMMSFIX.D.1b — stop/resend state. `status` is local so the header
  // reflects the write immediately, before router.refresh() lands.
  const [status, setStatus] = useState(campaign.status)
  const [stopBusy, setStopBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  // CAMPAIGN-RESEND — cancel-pending-resend state (the child doesn't
  // exist yet, so cancelling is just clearing the parent's flag).
  const [resendBusy, setResendBusy] = useState(false)
  const [resendCancelled, setResendCancelled] = useState(false)

  const resendPending = campaign.resend_enabled && !resendChild && !resendCancelled
  // RESENDDAY.1 — 11:00 is the studio's clock, and is shown on it.
  const viewerZone = useViewerZone()
  const resendDue = resendDueMs(campaign, timezone)
  const resendDueAt = resendDue == null ? null
    : formatRecordTime(resendDue, timezone, { dateStyle: 'medium', timeStyle: 'short' }, 'en-IE', viewerZone)

  async function cancelResend() {
    setResendBusy(true)
    setActionError(null)
    try {
      const { res, body } = await readAnswer(fetch(`/api/campaigns/${campaign.id}/resend`, { method: 'DELETE' }), notKnown('the resend was cancelled'))
      if (!res.ok) throw new Error(body?.error || 'Could not cancel the resend. Try again.')
      setResendCancelled(true)
      router.refresh()
    } catch (err) {
      setActionError(err.message)
    } finally {
      setResendBusy(false)
    }
  }

  // COMMSFIX.D.1b — stop a scheduled/queued/sending campaign from the page the
  // composer actually links to. Same mechanism CampaignEditor.handleCancel
  // uses (POST /api/communications/campaigns/[id]/stop since
  // MEMBERWRITESWEEP.1e; a direct browser write before): 'scheduled' flips back to
  // draft so the cron stops treating it as a promotion candidate; 'queued' /
  // 'sending' stamp cancel_requested_at, which the run-campaigns cron sees
  // between chunks. Until this existed the ONLY cancel control lived behind
  // the undiscoverable ?edit=1 query param.
  const stoppable = ['scheduled', 'queued', 'sending'].includes(status)

  // CAMPHIST.1 — the reuse control. Before this the ONLY way to reuse a
  // campaign was to hand-type ?edit=1, which opened the editor on the sent
  // campaign itself and saved over it, leaving its recipients, opens and
  // clicks describing an email that was never sent. Duplicating gives a fresh
  // draft with the same creative and none of the parent's history, which is
  // what the send route's own comment has told operators to do since
  // CAMPAIGN.13 for a capability that did not exist.
  const [duplicating, setDuplicating] = useState(false)
  async function duplicateCampaign() {
    setDuplicating(true)
    setActionError(null)
    try {
      const { res, body: json } = await readAnswer(fetch(`/api/campaigns/${campaign.id}/duplicate`, { method: 'POST' }), notKnown('a copy was made'))
      if (!res.ok || !json?.success) {
        setActionError(json?.error || 'Could not duplicate this campaign.')
        return
      }
      router.push(`/communications/sent/email/${json.data.id}?edit=1`)
    } catch (err) {
      setActionError(err?.message || 'Could not duplicate this campaign.')
    } finally {
      setDuplicating(false)
    }
  }
  // REPORT-SOT.2 — every displayed figure on this page comes from
  // campaign_recipients via the server page. `stats` is never absent in the
  // app; the fallback keeps the component renderable on its own (and in the
  // tests that predate the prop), and campaignDisplayStats records which
  // source answered so the page can label a fallback rather than pass stored
  // counters off as recipient figures.
  const figures = stats || campaignDisplayStats(campaign, NO_RECIPIENT_STATS)
  const pendingCount = figures.recipients || figures.sent || 0

  async function stopCampaign() {
    const who = pendingCount ? `${pendingCount.toLocaleString()} recipients` : 'this audience'
    const question = status === 'scheduled'
      ? `Unschedule "${campaign.name}"? It will go back to draft and will NOT send to ${who}.`
      : `Stop "${campaign.name}"? Sending to ${who} halts within a minute. Already-sent emails cannot be unsent.`
    const ok = await ask(status === 'scheduled'
      ? { title: 'Unschedule this email?', body: question, confirmLabel: 'Unschedule', cancelLabel: 'Keep it scheduled' }
      : { title: 'Stop sending?', body: question, confirmLabel: 'Stop sending', cancelLabel: 'Keep sending', danger: true })
    if (!ok) return
    setStopBusy(true)
    setActionError(null)
    try {
      // MEMBERWRITESWEEP.1e — through the stop route (session auth, email at
      // the campaign's studio; mig 684 closes campaigns to the browser). The
      // server picks the branch from the CURRENT status: scheduled → back to
      // draft, queued/sending → cancel_requested_at for the cron.
      const result = await campaignRequest(campaignPath(campaign.id, 'stop'), { method: 'POST' })
      if (!result.ok) throw new Error(neverAnswered(result) ? notKnown('the campaign was stopped') : result.error)
      if (result.data?.status) setStatus(result.data.status)
      router.refresh()
    } catch (err) {
      setActionError(err?.message || 'Could not stop this campaign')
    } finally {
      setStopBusy(false)
    }
  }

  // COMMSFIX.D.1b — a campaign the cron marked 'failed' (fix/stats-integrity)
  // lands here, not in the editor, so the re-send path was unreachable. The
  // send route re-queues it and clears last_error. No-ops harmlessly on a
  // deployment where nothing is ever marked failed.
  async function resendFailed() {
    if (!await ask({ title: 'Try again?', body: `Try sending "${campaign.name}" again?`, confirmLabel: 'Send it again' })) return
    setStopBusy(true)
    setActionError(null)
    try {
      const answer = await askPastDate(ask, 'Send it anyway', async (more) => {
        const { res, body } = await readAnswer(fetch(`/api/campaigns/${campaign.id}/send`, {
          method: 'POST', ...(more ? { body: JSON.stringify(more) } : {}),
        }), notKnown('the campaign was sent'))
        return { ok: res.ok && body?.success !== false, error: body?.error || `Request failed (${res.status})`, code: body?.code }
      })
      if (!answer) return
      if (!answer.ok) throw new Error(answer.error)
      setStatus('queued')
      router.refresh()
    } catch (err) {
      setActionError(err?.message || 'Could not re-queue this campaign')
    } finally {
      setStopBusy(false)
    }
  }

  // CAMPAIGN.4 — drafts are routed to <CampaignEditor> by the page.
  // If we somehow get here with a draft, send the user to the editor
  // explicitly rather than returning null and showing a blank page.
  if (campaign.status === 'draft') {
    if (typeof window !== 'undefined') {
      router.replace(`/communications/sent/email/${campaign.id}?edit=1`)
    }
    return (
      <div className="py-16 text-center text-un1t-subtle">
        Opening draft editor…
      </div>
    )
  }

  const totalSent = figures.sent

  const sentDate = campaign.sent_at
    ? new Date(campaign.sent_at).toLocaleDateString('en-IE', {
        weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      })
    : 'Not sent yet'

  const tabs = [
    { key: 'overview',   label: 'Overview' },
    { key: 'recipients', label: `Recipients (${totalSent})` },
    { key: 'links',      label: 'Links' },
    { key: 'outcomes',   label: 'Outcomes' },
    { key: 'preview',    label: 'Preview' },
  ]

  return (
    <div>
      {/* COMMS-IA.1 — the shared send-detail chrome. This view used to take the
          full viewport with a top bar of its own; it now renders inside the
          Communications shell like its SMS and WhatsApp siblings. The campaign
          controls (stop / retry) are body state, so they ride in as actions. */}
      <SendDetailHeader
        channel="email"
        title={
          <div className="min-w-0">
            <h1 className="break-words text-xl font-bold text-un1t-text">{campaign.name}</h1>
            <p className="break-words text-sm text-un1t-subtle">{campaign.subject || 'No subject'}</p>
          </div>
        }
        // COMMS-DETAIL-FIX.4 — the map this used to read privately now lives
        // in src/lib/send-status-display.js and all three channels render it
        // through SendStatusPill. Values are byte-identical, so email's chip
        // is unchanged; SMS and WhatsApp moved onto it. The test handle is
        // kept so the COMMSFIX.D.1a guard still has its target.
        status={<SendStatusPill status={campaign.status} title={campaign.last_error || undefined} testId="campaign-status-chip" />}
        meta={
          <>
            <p className="text-sm text-un1t-subtle">{sentDate}</p>
            {resendParent && (
              <p className="mt-0.5 text-sm text-un1t-subtle">
                <RotateCcw size={14} className="mr-1 inline" aria-hidden="true" />
                Resend of{' '}
                <Link href={`/communications/sent/email/${resendParent.id}`} className="underline hover:text-un1t-text">
                  {resendParent.name}
                </Link>
                {' '}(non-openers only)
              </p>
            )}
          </>
        }
        actions={
          <>
            {stoppable && (
              <Button
                variant="secondary" size="sm" className={`${PHONE} !text-un1t-danger`} icon={X} loading={stopBusy}
                data-testid="campaign-cancel" onClick={() => once('stopCampaign', stopCampaign)} disabled={!!campaign.cancel_requested_at}
              >
                {campaign.cancel_requested_at
                  ? 'Cancelling…'
                  : status === 'scheduled' ? 'Unschedule' : 'Stop sending'}
              </Button>
            )}
            <Button
              variant="secondary" size="sm" className={PHONE} icon={Copy} loading={duplicating}
              data-testid="campaign-duplicate" onClick={() => once('duplicateCampaign', duplicateCampaign)}
              title="Create an editable draft with the same subject, design and audience"
            >
              Duplicate
            </Button>
            {status === 'failed' && (
              <Button size="sm" className={PHONE} icon={RotateCcw} data-testid="campaign-resend-failed" onClick={() => once('resendFailed', resendFailed)} disabled={stopBusy}>
                Try again
              </Button>
            )}
          </>
        }
      />

      {(actionError || (status === 'failed' && campaign.last_error)) && (
        <NoteStrip className="mb-5">
          {actionError || `This campaign failed to send: ${campaign.last_error}`}
        </NoteStrip>
      )}

      <SendTabs label="This email" tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'overview' && (
        <Overview
          campaign={campaign} figures={figures} fromLine={fromLine} abStats={abStats} resendPending={resendPending}
          resendDueAt={resendDueAt} resendChild={resendChild} cancelResend={() => once('cancelResend', cancelResend)} resendBusy={resendBusy}
        />
      )}

      {tab === 'recipients' && (
        <div>
          {/* EXPORTCSV.1 — the list below shows the newest 100; the CSV has everyone. */}
          {recipients.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm text-un1t-subtle">
              <span>{totalSent > recipients.length ? `Showing the latest ${recipients.length} of ${totalSent.toLocaleString()}.` : null}</span>
              {canExportRecipients && (
                <a href={`/api/communications/campaigns/${campaign.id}/recipients-csv`} className={buttonClasses({ variant: 'secondary', size: 'sm', className: PHONE })}>
                  Download all recipients (CSV)
                </a>
              )}
            </div>
          )}
          {recipients.length === 0 ? (
            <EmptyState padding="md" title="No recipient data available yet" />
          ) : (
            <RecipientRows
              timeLabels={['Sent', 'Opened', 'Clicked']}
              rows={recipients.map(r => {
                const config = recipientStatusConfig[r.status]
                  || { label: r.status || 'Unknown', icon: AlertTriangle, tone: 'neutral' }
                return {
                  id: r.id,
                  href: `/contacts/${r.contact_id}`,
                  name: r.contacts?.name || 'Unknown',
                  sub: r.contacts?.email || r.contact_id,
                  status: <Tag tone={config.tone} icon={config.icon} data-testid={`recipient-status-${r.id}`}>{config.label}</Tag>,
                  times: [r.sent_at, r.opened_at, r.clicked_at].map(recipientTime),
                }
              })}
            />
          )}
        </div>
      )}

      {tab === 'links' && <CampaignLinkReport campaignId={campaign.id} />}
      {tab === 'outcomes' && <CampaignOutcomeReport campaignId={campaign.id} />}

      {tab === 'preview' && (
        <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-un1t-border green:rounded-[16px]">
          <div className="space-y-1 break-words border-b border-un1t-border bg-un1t-surface px-4 py-3 text-sm text-un1t-subtle">
            <p><strong>From:</strong> {fromLine}</p>
            <p><strong>Subject:</strong> {campaign.subject || '(no subject)'}</p>
            {campaign.preview_text && <p><strong>Preview:</strong> {campaign.preview_text}</p>}
          </div>
          {/* The email itself, untouched, on the white page an inbox gives it. */}
          {campaign.html_content ? (
            <iframe
              srcDoc={campaign.html_content}
              title="Email preview"
              className="block w-full border-0"
              style={{ minHeight: '600px', background: '#ffffff' }}
              sandbox="allow-same-origin"
            />
          ) : (
            <EmptyState icon={<Mail size={24} aria-hidden="true" />} title="No email content" />
          )}
        </div>
      )}
      {askDialog}
    </div>
  )
}
