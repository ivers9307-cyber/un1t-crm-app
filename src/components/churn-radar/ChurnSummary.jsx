// The churn page's key figures, with the change on last week under each. When
// the radar could not be read (`summary` null) every figure says so.
import { Figure, Figures, Notice } from '@/components/dashboard/Report'
import { overdueCardBreakdown } from '@/lib/radar-copy'
import { formatMoney } from './bits'

// RADAR-TREND.1: null until there is a weekly snapshot to compare with.
// Good or bad only where a direction means something (fewer at risk is good).
function trendOf(delta, goodDirection, money) {
  if (!Number.isFinite(delta)) return undefined
  if (delta === 0) return { direction: 'flat', label: 'no change on last week', tone: 'neutral' }
  const up = delta > 0
  const amount = money ? formatMoney(Math.abs(delta)) : Math.abs(delta)
  return {
    direction: up ? 'up' : 'down',
    label: `${up ? '+' : '-'}${amount} on last week`,
    tone: goodDirection ? ((goodDirection === 'up') === up ? 'good' : 'bad') : 'neutral',
  }
}

export default function ChurnSummary({ summary }) {
  const change = summary?.trend?.deltas || {}
  const split = (key) => (summary
    ? `${summary.bySegment?.member?.[key] || 0} members, ${summary.bySegment?.credit?.[key] || 0} packs`
    : undefined)
  return (
    <>
      <Figures className="mb-7 xl:![grid-template-columns:repeat(7,minmax(0,1fr))]">
        <Figure label="Active base" value={summary?.activeBase} hint={split('activeBase')} trend={trendOf(change.activeBase, 'up')} />
        <Figure label="At risk" value={summary?.atRisk} hint={split('atRisk')} trend={trendOf(change.atRisk, 'down')} />
        <Figure label="Revenue at risk" value={summary ? formatMoney(summary.revenueAtRiskCents) : null} hint="per month" trend={trendOf(change.revenueAtRiskCents, 'down', true)} />
        <Figure label="High risk" value={summary?.highRisk} danger={summary?.highRisk > 0} trend={trendOf(change.highRisk, 'down')} />
        <Figure label="Overdue" value={summary?.overdue} danger={summary?.overdue > 0} hint={summary ? overdueCardBreakdown(summary) : undefined} trend={trendOf(change.overdue, 'down')} />
        <Figure label="Paused" value={summary?.paused} hint="planned freeze" trend={trendOf(change.paused)} />
        <Figure label="Quarantine" value={summary?.quarantine} trend={trendOf(change.quarantine, 'down')} />
      </Figures>

      {/* RADAR-OUTCOMES.1: of everyone contacted, how many came back. */}
      {summary?.recovery?.contacted > 0 && (
        <Notice tone="mint" className="mb-7">
          <strong>{summary.recovery.recovered} of {summary.recovery.contacted}</strong> members contacted in the last 90 days
          came back training <strong>({Math.round(summary.recovery.recoveryRate * 100)}%)</strong>.
        </Notice>
      )}
    </>
  )
}
