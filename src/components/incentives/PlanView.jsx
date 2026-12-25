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
import NoteStrip from '@/components/NoteStrip'
import { Tag } from '@/components/ui'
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
  const ended = state?.words === 'Ended'
  return (
    <div className="space-y-8">
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-xl font-bold text-un1t-text green:text-[22px]">{person?.name ? `${person.name}’s plan` : 'Plan'}</h2>
          {state && <Tag icon={state.Icon}>{state.words}</Tag>}
        </div>
        <p className="mt-0.5 text-sm text-un1t-subtle green:text-[15px]">
          {plan.role_label ? `${plan.role_label}. ` : ''}{month ? `${month}, month to date (provisional)` : 'Month to date (provisional)'}
        </p>
        {unknownCount > 0 && (
          <NoteStrip tone="apricot" className="mt-4">Some figures could not be read just now. They show as “Not tracked yet”, never as zero.</NoteStrip>
        )}
        {unreadable && (
          <NoteStrip tone="apricot" className="mt-4">
            The figures typed in (sign-offs, scores, the profit check{terms.base_rise ? ', the base rise' : ''}) could not be read just now. Anything that depends on them shows as not known, never as zero.
          </NoteStrip>
        )}
      </div>

      <PlanSummary terms={terms} paidTier={paidTier} pay={pay} bonusSoFar={detail.bonus_so_far} nextTier={nextTier} inputsUnreadable={unreadable} endedPlan={ended ? plan : null} />
      <TierLadder terms={terms} studios={studios} counts={measures?.byLocation ?? {}} paidTier={ended ? null : paidTier} />
      <KpiTable kpis={kpis} terms={terms} studios={studios} unknown={detail.kpis_unknown ?? []} />
      <PayDue months={detail.months ?? []} yearBonusDue={detail.year_bonus_due ?? null} />
      <QuarterList year={detail.year} quarters={detail.quarters ?? []} yearBonus={detail.year_bonus ?? null} previousYear={detail.previous_year ?? null} />
      <DebtPanel terms={terms} debt={detail.debt ?? null} baseRise={detail.base_rise ?? null} inputsUnreadable={unreadable} />
      {canManage && <EnterFigures detail={detail} studios={studios} names={names} zone={zone} today={today} outstanding={outstanding} />}
    </div>
  )
}
