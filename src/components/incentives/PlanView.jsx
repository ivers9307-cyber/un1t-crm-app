// INCPLAN.1 — one plan, laid out as the design sketches it: summary row, tier ladder, KPI table;
// INCPLAN.2 adds the year's quarters, the debt milestones and base rise, and (for an organisation
// admin only) the entry panel. The holder sees the same figures, never the entry panel.
// INCPLAN.3 adds pay due month by month (every viewer); the lock panel is on the settings page only.
import PlanSummary from './PlanSummary'
import TierLadder from './TierLadder'
import KpiTable from './KpiTable'
import QuarterList from './QuarterList'
import DebtPanel from './DebtPanel'
import EnterFigures from './EnterFigures'
import PayDue from './PayDue'
import { CalendarClock, CalendarX2 } from 'lucide-react'
import { planState } from '@/lib/incentive-periods'
import { dayLabel } from './format'

/**
 * The plan's state in words, as the list says it (planState on the plan's studio day): "Ends on {day}"
 * while the last day is still to come, "Ended" once it has passed or the plan was ended. Without a
 * day, only a plan marked ended says so.
 */
export function planStateWords(plan, today) {
  const state = typeof today === 'string' && today ? planState(plan, today) : (plan.status === 'ended' ? 'ended' : 'active')
  if (state === 'ending' && plan.ends_on) return { words: `Ends on ${dayLabel(plan.ends_on)}`, Icon: CalendarClock }
  if (state === 'ended') return { words: 'Ended', Icon: CalendarX2 }
  return null
}

const monthName = (month) => {
  const d = new Date(`${String(month).slice(0, 7)}-01T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-IE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/**
 * @param {object} props
 * @param {object} props.detail   loadPlanDetail()'s answer
 * @param {Array<{id:string,name:string}>} props.studios  in the plan's order
 * @param {boolean} [props.canManage]  canManagePlans(): shows the entry panel
 * @param {Record<string,string>} [props.names]  entered_by id → name, for the entry panel
 * @param {string} [props.zone]  the plan's studio zone, for the entry panel's dates
 * @param {string} [props.today]  the plan's studio day (planToday), for which periods have ended
 * @param {object[]|null} [props.outstanding]  this plan's "Needs you" items, for the entry panel (admins only)
 */
export default function PlanView({ detail, studios, canManage = false, names = {}, zone, today, outstanding = [] }) {
  const { plan, person, version, measures, paid_tier: paidTier, pay, next_tier: nextTier, kpis } = detail
  const terms = version.terms
  const month = monthName(measures?.month)
  const unknownCount = measures?.unknown?.length ?? 0
  const unreadable = detail.inputs_unreadable === true
  const state = planStateWords(plan, today)
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-un1t-text">
          {person?.name ? `${person.name}’s plan` : 'Plan'}
          <span className="ml-2 text-sm font-normal text-un1t-subtle">{plan.role_label}</span>
        </h2>
        <p className="text-sm text-un1t-subtle">
          {month ? `${month} · month to date (provisional)` : 'Month to date (provisional)'}
        </p>
        {state && (
          <p className="inline-flex items-center gap-1 rounded-full bg-gray-500/10 px-2 py-0.5 text-xs font-medium text-gray-700">
            <state.Icon className="h-3.5 w-3.5" aria-hidden="true" />
            {state.words}
          </p>
        )}
      </div>

      {unknownCount > 0 && (
        <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700">
          <span aria-hidden="true">⚠ </span>Some figures could not be read just now. They show as “Not tracked yet”, never as zero.
        </p>
      )}
      {unreadable && (
        <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700">
          <span aria-hidden="true">⚠ </span>The figures typed in (sign-offs, scores, the profit check{terms.base_rise ? ', the base rise' : ''}) could not be read just now. Anything that depends on them shows as not known, never as zero.
        </p>
      )}

      <PlanSummary terms={terms} paidTier={paidTier} pay={pay} bonusSoFar={detail.bonus_so_far} nextTier={nextTier} inputsUnreadable={unreadable} />
      <TierLadder terms={terms} studios={studios} counts={measures?.byLocation ?? {}} paidTier={paidTier} />
      <KpiTable kpis={kpis} terms={terms} studios={studios} unknown={detail.kpis_unknown ?? []} />
      <PayDue months={detail.months ?? []} yearBonusDue={detail.year_bonus_due ?? null} />
      <QuarterList year={detail.year} quarters={detail.quarters ?? []} yearBonus={detail.year_bonus ?? null} previousYear={detail.previous_year ?? null} />
      <DebtPanel terms={terms} debt={detail.debt ?? null} baseRise={detail.base_rise ?? null} inputsUnreadable={unreadable} />
      {canManage && <EnterFigures detail={detail} studios={studios} names={names} zone={zone} today={today} outstanding={outstanding} />}
    </div>
  )
}
