// INCPLAN.1 — one plan, laid out as the design sketches it: summary row, tier ladder, KPI table.
import PlanSummary from './PlanSummary'
import TierLadder from './TierLadder'
import KpiTable from './KpiTable'

const monthName = (month) => {
  const d = new Date(`${String(month).slice(0, 7)}-01T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/**
 * @param {object} props
 * @param {object} props.detail   loadPlanDetail()'s answer
 * @param {Array<{id:string,name:string}>} props.studios  in the plan's order
 */
export default function PlanView({ detail, studios }) {
  const { plan, person, version, measures, paid_tier: paidTier, pay, next_tier: nextTier, kpis, quarter_total: quarterTotal } = detail
  const terms = version.terms
  const month = monthName(measures?.month)
  const unknownCount = measures?.unknown?.length ?? 0
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-un1t-text">
          {person?.name ? `${person.name}’s plan` : 'Plan'}
          <span className="ml-2 text-sm font-normal text-un1t-subtle">{plan.role_label}</span>
        </h2>
        <p className="text-sm text-un1t-subtle">
          {month ? `${month} · month to date (provisional)` : 'Month to date (provisional)'}
          {plan.status === 'ended' ? ' · plan ended' : ''}
        </p>
      </div>

      {unknownCount > 0 && (
        <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700">
          Some figures could not be read just now. They show as “Not tracked yet”, never as zero.
        </p>
      )}

      <PlanSummary terms={terms} paidTier={paidTier} pay={pay} quarterTotal={quarterTotal} nextTier={nextTier} />
      <TierLadder terms={terms} studios={studios} counts={measures?.byLocation ?? {}} paidTier={paidTier} />
      <KpiTable kpis={kpis} terms={terms} studios={studios} />
    </div>
  )
}
