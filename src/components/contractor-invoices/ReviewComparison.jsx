'use client'

import { useViewerZone } from '@/lib/use-viewer-zone'
import { CARD_NOTE } from '../approvals/card-styles'
import { formatDay } from './dates'

function Line({ label, value, sub, strong = false }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-un1t-subtle">{label}</dt>
      <dd className={`text-right tabular-nums text-un1t-text ${strong ? 'font-bold' : ''}`}>
        {value}
        {sub && <span className="ml-2 text-un1t-subtle">({sub})</span>}
      </dd>
    </div>
  )
}

function Figures({ figures }) {
  return (
    <>
      <Line
        label="Scheduled hours"
        value={figures.scheduled_hours != null ? `${figures.scheduled_hours} h` : 'Not known'}
        sub={figures.shift_count != null ? `${figures.shift_count} shifts` : null}
      />
      <Line
        label="Hourly rate"
        value={figures.hourly_rate != null ? `€${figures.hourly_rate.toFixed(2)}/h` : <span className="text-tone-apricot-ink">Not set on profile</span>}
      />
      <Line label="Estimated cost" value={figures.estimated_cost != null ? `€${figures.estimated_cost.toFixed(2)}` : 'Not known'} strong />
    </>
  )
}

// Verdict from shared rosterComparison(): a delta under €1 or under 1%
// reads as a match, so a rate-rounding artefact (profile €19.98 vs
// invoices at €20) is not flagged as a mismatch.
function Verdict({ comparison }) {
  if (!comparison || comparison.verdict === 'unknown') return null
  if (comparison.verdict === 'matches') {
    return <p className={`font-semibold ${CARD_NOTE.ok}`}>Invoiced amount matches roster</p>
  }
  const over = comparison.verdict === 'over'
  return (
    <div className={comparison.significant ? CARD_NOTE.warn : CARD_NOTE.neutral}>
      <div className="text-base font-bold">Invoiced €{Math.abs(comparison.diff).toFixed(2)} {over ? 'over' : 'under'} roster</div>
      {comparison.pct != null && (
        <div>{over ? '+' : '−'}{Math.abs(comparison.pct).toFixed(1)}% vs scheduled hours × hourly rate</div>
      )}
    </div>
  )
}

// INVOICEREVIEW.2 — Schedule vs invoice. `comparison` is the server's
// selectReviewComparison(): before approval the live roster; after
// approval the SNAPSHOT saved at approval ("as approved on <date>"),
// plus the live roster as a secondary line only when it has drifted.
export default function ReviewComparison({ comparison, invoiced, zone = null }) {
  const viewerZone = useViewerZone()
  const { primary, current, snapshot_missing: snapshotMissing } = comparison
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold text-un1t-text">
        {primary.source === 'snapshot'
          ? `Schedule vs invoice, as approved on ${formatDay(primary.as_of, zone, viewerZone)}`
          : 'Schedule vs invoice'}
      </h3>
      <Verdict comparison={primary.comparison} />
      <dl className="space-y-1.5 text-sm">
        <Figures figures={primary} />
        <Line label="Invoiced amount" value={`€${invoiced.toFixed(2)}`} strong />
      </dl>
      {snapshotMissing && (
        <p className="text-sm text-un1t-subtle">
          Approved before snapshots were saved, so this is the current roster, not the roster at approval.
        </p>
      )}
      {current && (
        <div className="space-y-1.5 border-t border-un1t-border pt-3 text-sm">
          <h4 className="font-semibold text-un1t-text">Current roster (changed since approval)</h4>
          <dl className="space-y-1.5"><Figures figures={current} /></dl>
          <p className="text-un1t-subtle">{current.summary}</p>
        </div>
      )}
    </section>
  )
}
