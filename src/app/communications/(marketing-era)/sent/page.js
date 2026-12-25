// PILLAR2 — the unified "Sent" history. One list across WhatsApp and email
// sends for the active location (replaces the per-channel list pages, which
// now redirect here). SMS broadcasts left the list when SMS was retired with
// Twilio (TWILIO-RETIRE.1); their rows stay on disk as history. Email
// campaigns joined in Phase 2 and this is the parent every channel detail view
// links back to (COMMSLAYOUT.4).
//
// COMMS-IA.1 — every row now opens a child of THIS route
// (/communications/sent/[channel]/[id]) instead of one of three unrelated URL
// spaces, so the detail views inherit this hub's shell and tab strip.
// COMMS-IA.3 — the label is "Sent", matching the route it has always had.
import { escapeLikePattern } from '@/lib/like-escape'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Mail, Send } from 'lucide-react'
import { EmptyState, PageHeader, buttonClasses } from '@/components/ui'
import { INPUT, TEXT_LINK, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { logError } from '@/lib/log'
import SendsTable from './SendsTable'
// REPORT-SOT.2 — the email rows on this list are counted from
// campaign_recipients, not from campaigns.total_*.
import { loadCampaignRecipientStats, campaignDisplayStats } from '@/lib/campaign-display-stats'

export const dynamic = 'force-dynamic'

const SELECT = 'id, name, status, total_recipients, total_sent, total_failed, created_at, scheduled_at, sent_at'

// SENTSEARCH.1 — search by name, filter by status, and "Show more". Each
// source is read newest-first up to `limit` rows (50 a step, 500 at most), then
// the two lists are merged and cut to `limit`, so the newest `limit` sends
// across both channels are always the ones shown.
const PAGE = 50
const MAX_LIMIT = 500
export const SENT_STATUS_FILTERS = Object.freeze({
  all: null,
  drafts: ['draft'],
  scheduled: ['scheduled', 'queued', 'sending'],
  sent: ['sent', 'failed', 'cancelled'],
})

function readParams(searchParams) {
  const q = typeof searchParams?.q === 'string' ? searchParams.q.trim().slice(0, 100) : ''
  const status = Object.hasOwn(SENT_STATUS_FILTERS, searchParams?.status) ? searchParams.status : 'all'
  const n = Number.parseInt(searchParams?.limit, 10)
  const limit = Number.isFinite(n) ? Math.min(MAX_LIMIT, Math.max(PAGE, Math.round(n / PAGE) * PAGE)) : PAGE
  return { q, status, limit }
}

function narrow(query, { q, status }) {
  let out = query
  if (q) out = out.ilike('name', `%${escapeLikePattern(q)}%`)
  const statuses = SENT_STATUS_FILTERS[status]
  if (statuses) out = out.in('status', statuses)
  return out
}

export default async function SendsHistoryPage(props) {
  const searchParams = (await props?.searchParams) || {}
  const params = readParams(searchParams)
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const canWa = hasPermission(user, 'whatsapp')
  const canEmail = hasPermission(user, 'email')
  if (!canWa && !canEmail) redirect('/communications')

  const locationId = user.activeLocation?.id
  const db = createServerClient()
  const rows = []
  // A channel whose list could not be read is named, never shown as "nothing sent".
  const unread = []

  if (canWa && locationId) {
    const { data, error } = await narrow(db.from('whatsapp_broadcasts').select(`${SELECT}, delivery_summary, delivery_mode`)
      .eq('location_id', locationId), params).order('created_at', { ascending: false }).limit(params.limit + 1)
    if (error) {
      unread.push('WhatsApp')
      logError('sent-page', 'whatsapp sends read failed', { message: error.message })
    }
    for (const b of data || []) {
      const row = { ...b, channel: 'whatsapp', detail: `/communications/sent/whatsapp/${b.id}` }
      // An in-flight drip's total_sent is a per-tick snapshot that lags the live
      // "dispatched" (sent+delivered+read) count the detail page shows. Recompute
      // it here so the list and the detail agree. Bounded — only in-flight drips.
      if (b.status === 'sending' && b.delivery_mode === 'drip') {
        const { count } = await db.from('whatsapp_broadcast_recipients')
          .select('id', { count: 'exact', head: true })
          .eq('broadcast_id', b.id)
          .in('status', ['sent', 'delivered', 'read'])
        row.total_sent = count ?? b.total_sent
      }
      rows.push(row)
    }
  }
  if (canEmail && locationId) {
    // campaigns has its own count columns (total_bounced, not total_failed).
    // COMMSFIX.C.5 — last_error (mig 509) is why a campaign is 'failed', or why
    // one still sitting at 'queued' is not moving.
    const campaignQuery = db.from('campaigns')
      .select('id, name, status, total_recipients, total_sent, total_bounced, created_at, scheduled_at, sent_at, parent_campaign_id, resend_enabled, last_error, created_via')
      .eq('location_id', locationId)
    const { data, error } = await narrow(campaignQuery, params).order('created_at', { ascending: false }).limit(params.limit + 1)
    if (error) {
      unread.push('email')
      logError('sent-page', 'email campaigns read failed', { message: error.message })
    }
    // REPORT-SOT.2 — the displayed counts come from campaign_recipients, one
    // RPC for the whole page rather than one per row. The stored counters stay
    // in the select: campaignDisplayStats falls back to them if the RPC fails,
    // so a degraded render is the OLD behaviour rather than a third answer.
    const stats = await loadCampaignRecipientStats(db, (data || []).map((c) => c.id))
    for (const c of data || []) {
      const d = campaignDisplayStats(c, stats)
      rows.push({
        ...c,
        channel: 'email',
        total_recipients: d.recipients,
        total_sent: d.sent,
        total_failed: d.bounced,
        // MKTSHELL.2 — delivered and clicked in the row, so campaigns can be
        // compared without opening each one. Only from campaign_recipients:
        // the select above does not carry the stored delivered/clicked
        // counters, so a counters-fallback render shows a dash, not a zero.
        // `delivered` is null when the count is provably incomplete
        // (REPORT-SOT.3), and that reads as a dash too.
        delivered: d.source === 'recipients' ? d.delivered : null,
        clicked: d.source === 'recipients' ? d.clicked : null,
        click_rate: d.source === 'recipients' ? d.click_rate : null,
        detail: `/communications/sent/email/${c.id}`,
      })
    }
  }
  rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  const moreAvailable = rows.length > params.limit
  rows.splice(params.limit)
  const filtering = !!params.q || params.status !== 'all'
  const hrefWith = (patch) => {
    const qs = new URLSearchParams()
    const next = { ...params, ...patch }
    if (next.q) qs.set('q', next.q)
    if (next.status !== 'all') qs.set('status', next.status)
    if (next.limit !== PAGE) qs.set('limit', String(next.limit))
    const str = qs.toString()
    return `/communications/sent${str ? `?${str}` : ''}`
  }

  return (
    <div>
      <PageHeader
        title="Sent"
        context="One-off WhatsApp and email sends at this location."
        action={(
          <div className="flex flex-wrap gap-2 max-md:w-full max-md:[&>a]:min-h-[44px] max-md:[&>a]:flex-1">
            {/* NEWEMAIL.1 — the full editor's own way in, blank or from a template. */}
            {canEmail && (
              <Link href="/communications/new-email" className={buttonClasses({ variant: 'secondary' })}>
                <Mail size={16} aria-hidden="true" /> New email
              </Link>
            )}
            <Link href="/communications/send" className={buttonClasses()}>
              <Send size={16} aria-hidden="true" /> Send a message
            </Link>
          </div>
        )}
      />

      {/* SENTSEARCH.1 — a plain GET form: the page is a server component, so
          the search and the status chips are links and need no client JS. */}
      <form method="get" action="/communications/sent" role="search" className="mb-3 flex gap-2">
        <input type="search" name="q" defaultValue={params.q} placeholder="Search by name" aria-label="Search sends by name" maxLength={100}
          className={`${INPUT} w-full md:w-72`} />
        {params.status !== 'all' && <input type="hidden" name="status" value={params.status} />}
        <button type="submit" className={buttonClasses({ variant: 'secondary', className: 'max-md:min-h-[44px]' })}>Search</button>
      </form>
      <nav aria-label="Which sends to show" className="-mx-4 mb-4 flex items-center gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:px-0">
        {[['all', 'All'], ['drafts', 'Drafts'], ['scheduled', 'Scheduled'], ['sent', 'Sent']].map(([key, label]) => (
          <Link key={key} href={hrefWith({ status: key, limit: PAGE })}
            aria-current={params.status === key ? 'page' : undefined}
            className={chipClasses(params.status === key)}>
            {label}
          </Link>
        ))}
        {filtering && <Link href="/communications/sent" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center px-1 text-sm md:min-h-0`}>Clear</Link>}
      </nav>

      {unread.length > 0 && (
        <NoteStrip className="mb-4">
          Could not load the {unread.join(' and ')} sends, so they are missing here. Reload the page to try again.
        </NoteStrip>
      )}

      {rows.length > 0 ? <SendsTable rows={rows} /> : unread.length > 0 ? null : filtering ? (
        <EmptyState
          title="Nothing matches."
          description="Try another name, or a different filter."
          action={<Link href="/communications/sent" className={buttonClasses({ variant: 'secondary' })}>Show everything</Link>}
        />
      ) : (
        <EmptyState
          icon={<Send size={28} aria-hidden="true" />}
          title="Nothing sent from this studio yet"
          description="Every WhatsApp and email send shows here with who it went to and how it did."
          action={<Link href="/communications/send" className={buttonClasses({ variant: 'secondary' })}>Send your first message</Link>}
        />
      )}
      {moreAvailable && params.limit < MAX_LIMIT && (
        <div className="mt-4 text-center">
          <Link href={hrefWith({ limit: params.limit + PAGE })} scroll={false}
            className={buttonClasses({ variant: 'secondary', className: 'max-md:min-h-[44px] max-md:w-full' })}>
            Show more
          </Link>
        </div>
      )}
    </div>
  )
}
