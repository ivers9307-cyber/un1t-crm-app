import { Tag } from '@/components/ui'
import { pillFor, reasonChips } from './review-status'

export function StatusPill({ status, stage, queuedAt = null, claimedAt = null }) {
  // INV-BULK.3 — a row queued for background analysis sits in
  // 'quality_approved'; surface the live sub-state instead of the
  // static label so the operator sees it move through the queue.
  // INVOICEPREP.3 — every queued row reads "Reading…"; a claimed one
  // (being read right now) keeps its pulse.
  const extra = pillFor({ status, analysis_queued_at: queuedAt })
  if (extra) {
    return <Tag tone="neutral" className={extra.tone === 'blue' && claimedAt ? 'motion-safe:animate-pulse' : undefined}>{extra.label}</Tag>
  }
  const map = {
    received:         ['Awaiting review', 'apricot'],
    quality_approved: ['Waiting to be read', 'neutral'],
    extracted:        ['Read, not sent', 'neutral'],
    data_approved:    ['Waiting to send', 'plum'],
    forwarded:        ['Sent to Xero', 'mint'],
    rejected:         [`Rejected (${stage || 'quality'})`, 'rose'],
  }
  const [label, tone] = map[status] || [status, 'neutral']
  return <Tag tone={tone}>{label}</Tag>
}

// INVOICEPREP.3 — why a row needs a look, or a green Ready.
const CHIP_TONE = { red: 'rose', amber: 'apricot', green: 'mint' }
export function ReasonChips({ row }) {
  return reasonChips(row).map((c) => <Tag key={c.key} tone={CHIP_TONE[c.tone]}>{c.label}</Tag>)
}
