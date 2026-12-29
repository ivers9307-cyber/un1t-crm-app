'use client'

import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'

const DOT = { green: 'bg-tone-mint-ink', red: 'bg-tone-rose-ink', amber: 'bg-tone-apricot-ink', neutral: 'bg-un1t-muted' }

// InvoiceTimeline — chronological log of every state event on this
// invoice. Visible to both contractor and approver so the history
// is plain. We rebuild this from the row's stored timestamps
// rather than maintaining a separate audit table — every status
// transition has its own dedicated column already.
export default function InvoiceTimeline({ data, zone = null }) {
  const viewerZone = useViewerZone()
  const events = []
  const own = data.viewer_role === 'self' // the contractor's own words: Rejected, not Declined
  if (data.submitted_at) {
    events.push({
      ts: data.submitted_at,
      label: 'Submitted',
      sub: data.contractor?.full_name ? `by ${data.contractor.full_name}` : null,
      tone: 'amber',
    })
  }
  if (data.revoked_at) {
    events.push({
      ts: data.revoked_at,
      label: own ? 'Withdrawn by you' : 'Revoked by contractor',
      sub: own ? null : 'The contractor pulled this submission back. They may have resubmitted in a separate row.',
      tone: 'neutral',
    })
  }
  if (data.reviewed_at && data.status === 'declined') {
    events.push({
      ts: data.reviewed_at,
      label: own ? 'Rejected' : 'Declined',
      sub: data.reviewer?.full_name
        ? `by ${data.reviewer.full_name}${data.decline_reason ? `: ${data.decline_reason}` : ''}`
        : data.decline_reason || null,
      tone: 'red',
    })
  }
  if (data.reviewed_at && (data.status === 'approved' || data.status === 'awaiting_accountant_review')) {
    events.push({
      ts: data.reviewed_at,
      label: 'Approved',
      sub: data.reviewer?.full_name ? `by ${data.reviewer.full_name}` : null,
      tone: 'green',
    })
  }
  // CONTRINV.1 — approved first, then rejected by accounts: the approver's name
  // was replaced by whoever rejected it, so only the time is known here.
  if (data.status === 'declined' && data.approved_at) {
    events.push({ ts: data.approved_at, label: 'Approved', sub: null, tone: 'green' })
  }
  if (data.already_paid_at) {
    events.push({ ts: data.already_paid_at, label: 'Marked already paid', sub: 'No bill was sent to Xero.', tone: 'green' })
  }
  if (data.xero_synced_at) {
    events.push({
      ts: data.xero_synced_at,
      label: 'Forwarded to Xero',
      sub: 'Draft bill created in Bills to pay → Draft.',
      tone: 'green',
    })
  }
  // Sort newest-last (chronological top-down).
  events.sort((a, b) => new Date(a.ts) - new Date(b.ts))

  if (events.length === 0) return null

  return (
    <section className="space-y-2">
      <h3 className="text-base font-semibold text-un1t-text">History</h3>
      <ol className="space-y-3">
        {events.map((e) => (
          <li key={`${e.label}-${e.ts}`} className="flex gap-3 text-sm">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[e.tone]}`} aria-hidden="true" />
            <div className="min-w-0 flex-1 text-un1t-subtle">
              <div className="font-medium text-un1t-text">{e.label}</div>
              {e.sub && <div className="break-words">{e.sub}</div>}
              <div>{formatRecordTime(e.ts, zone, { dateStyle: 'medium', timeStyle: 'short' }, 'en-IE', viewerZone)}</div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
