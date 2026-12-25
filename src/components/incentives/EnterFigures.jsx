'use client'
// INCPLAN.2 — the organisation admin's entry panel on a plan page (PlanView shows it only when the
// viewer may manage plans; the inputs route is the judge either way). A section per quarter of the
// plan year (and of the year before while its last quarter is still being signed off), with a form
// for each figure the terms score. Each figure sits under the anchor "Needs you" links to:
// #enter-{kind}-{period} (incentive-needs-you.js / NeedsYou.jsx entryHref).
//
// A month or quarter that has not ended has no form yet (the route would refuse it). A per-studio
// figure has one form per studio under its one anchor. Only periods inside the plan's span get a form;
// an ended plan keeps those (its last period's figures fall due after its last day) and loses the
// plan-wide figures, which the route no longer takes.
import { Fragment } from 'react'
import NoteStrip from '@/components/NoteStrip'
import {
  PassFailForm, CleanlinessForm, CostControlForm, EventCostForm, ProfitGateForm,
  DebtOpeningForm, DebtBalanceForm, DebtMilestoneForm, BaseRiseForm,
} from './InputForms'
import { inputKey } from '@/lib/incentive-input-keys'
import { planState } from '@/lib/incentive-periods'
import { PlanSection } from './parts'
import { kpiLabel, monthLabel, quarterLabel, quarterMonths } from './format'

const anchor = (kind, period) => `enter-${kind}-${period}`
const block = 'min-w-0 scroll-mt-24 space-y-3 rounded-xl target:ring-2 target:ring-un1t-accent target:ring-offset-2'

// Two forms side by side where there is room; a line of words takes the whole row.
const GRID = 'grid items-start gap-3 md:grid-cols-2'

function Pending({ children }) {
  return <p className="text-sm text-un1t-subtle md:col-span-2">{children}</p>
}

/**
 * @param {object} props
 * @param {object} props.detail   loadPlanDetail()'s answer, read as a full viewer
 * @param {Array<{id:string,name:string}>} props.studios
 * @param {Record<string,string>} [props.names]  entered_by id → name
 * @param {string} [props.zone]   the plan's studio zone, for "entered on"
 * @param {string} props.today    the plan's studio day (planToday): a month before today's has ended.
 *   Never taken from the measures, which are null when their read failed.
 */
export default function EnterFigures({ detail, studios, names = {}, zone, today }) {
  const { plan, version, quarters = [], previous_year: previousYear, inputs, inputs_unreadable: unreadable, debt } = detail
  const terms = version?.terms || {}
  const studioName = (id) => studios.find((s) => s.id === id)?.name || 'Studio'

  if (unreadable || !Array.isArray(inputs)) {
    return (
      <PlanSection id="enter-figures-heading" title="Enter figures">
        <NoteStrip>The entered figures could not be read just now, so nothing can be entered here. Reload to try again.</NoteStrip>
      </PlanSection>
    )
  }

  const held = new Map(inputs.map((r) => [inputKey(r.kind, r.location_id, r.period), r]))
  const common = { planId: plan.id, names, zone }
  const currentMonth = String(today ?? '').slice(0, 7)
  const firstMonth = String(plan.starts_on).slice(0, 7)
  const lastMonth = plan.ends_on ? String(plan.ends_on).slice(0, 7) : null
  const inSpan = (m) => m >= firstMonth && (!lastMonth || m <= lastMonth)
  const dayInSpan = (day) => typeof day === 'string' && day >= plan.starts_on && (!plan.ends_on || day <= plan.ends_on)
  const ended = planState(plan, String(today ?? '')) === 'ended'

  /** One figure's anchor, with a form per studio when the KPI is per studio (on the quarter's terms). */
  const kpiBlock = (kpiOf, kind, kpiKey, period, words, render) => {
    const kpi = kpiOf(kpiKey)
    if (!kpi) return null
    const locs = kpi.scope === 'per_studio_half' ? plan.location_ids : [null]
    return (
      <div key={anchor(kind, period)} id={anchor(kind, period)} className={block}>
        {locs.map((loc) => (
          <Fragment key={loc ?? 'all'}>
            {render({
              ...common,
              period,
              locationId: loc,
              current: held.get(inputKey(kind, loc, period)) ?? null,
              title: [kpiLabel(kpiKey), loc ? studioName(loc) : null, words].filter(Boolean).join(', '),
            }, loc)}
          </Fragment>
        ))}
      </div>
    )
  }

  const quarterSection = (q) => {
    // The quarter's own terms (those in force on its first day): its scored KPIs carry key and scope.
    const kpiOf = (key) => (q.kpis || []).find((k) => k.key === key) || null
    const months = quarterMonths(q.key).filter(inSpan)
    const qWords = quarterLabel(q.key)
    const churnFor = (month, loc) => (loc ? [loc] : plan.location_ids)
      .map((l) => ({ studio: studioName(l), pct: q.churn_by_month?.[l]?.[month] ?? null }))
    const quarterKinds = [kpiOf('coaching') && 'coaching', kpiOf('cost_control') && 'cost control', 'the profit check'].filter(Boolean)
    const listed = quarterKinds.length > 1
      ? `${quarterKinds.slice(0, -1).join(', ')} and ${quarterKinds[quarterKinds.length - 1]}`
      : quarterKinds[0]
    const quarterWords = listed.charAt(0).toUpperCase() + listed.slice(1)
    return (
      <section key={q.key} aria-labelledby={`enter-${q.key}`} className="border-t border-un1t-border pt-4">
        <h4 id={`enter-${q.key}`} className="mb-3 text-base font-semibold text-un1t-text">{qWords}</h4>
        <div className={GRID}>
        {months.map((m) => {
          const words = monthLabel(m)
          if (!(m < currentMonth)) {
            return (kpiOf('communication') || kpiOf('cleanliness'))
              ? <Pending key={m}>{words}: communication and cleanliness can be entered after {words} ends.</Pending>
              : null
          }
          return (
            <Fragment key={m}>
              {kpiBlock(kpiOf, 'communication', 'communication', m, words, (p, loc) => <PassFailForm {...p} kind="communication" churn={churnFor(m, loc)} />)}
              {kpiBlock(kpiOf, 'cleanliness', 'cleanliness', m, words, (p) => <CleanlinessForm {...p} />)}
            </Fragment>
          )
        })}

        {q.closed ? (
          <>
            {kpiBlock(kpiOf, 'coaching', 'coaching', q.key, qWords, (p) => <PassFailForm {...p} kind="coaching" />)}
            {kpiBlock(kpiOf, 'cost_control', 'cost_control', q.key, qWords, (p) => <CostControlForm {...p} />)}
            <div id={anchor('profit_gate', q.key)} className={block}>
              <ProfitGateForm {...common} period={q.key} current={held.get(inputKey('profit_gate', null, q.key)) ?? null} title={`Profit check, ${qWords}`} />
            </div>
          </>
        ) : (
          <Pending>{quarterWords} for {qWords} can be entered after the quarter ends.</Pending>
        )}

        {kpiOf('events') && (
          !Array.isArray(q.events)
            ? <NoteStrip tone="apricot" className="md:col-span-2">This quarter&apos;s events could not be read just now. Reload to try again.</NoteStrip>
            : q.events.filter((e) => dayInSpan(e.race_date)).length === 0
              ? <Pending>No UN1T events at these studios in {qWords} so far.</Pending>
              : q.events.filter((e) => dayInSpan(e.race_date)).map((e) => (
                <div key={e.id} id={anchor('event_cost', `event:${e.id}`)} className={block}>
                  <EventCostForm
                    {...common}
                    event={e}
                    current={held.get(inputKey('event_cost', e.location_id, `event:${e.id}`)) ?? null}
                    title={`Event cost: ${e.name}, ${studioName(e.location_id)}`}
                  />
                </div>
              ))
        )}
        </div>
      </section>
    )
  }

  // Newest first: the figures most likely due lead.
  const allQuarters = [...(previousYear?.quarters || []), ...quarters].slice().reverse()
  const toConfirm = debt && !debt.unreadable
    ? (debt.reached || []).filter((n) => !(debt.confirmed || []).includes(n))
    : []

  return (
    <PlanSection id="enter-figures-heading" title="Enter figures">
      <div className="space-y-6">
      <p className="-mt-2 text-sm text-un1t-subtle">
        Only organisation admins see this panel. A figure already entered keeps its history: a change needs a reason.
      </p>

      {!ended && (terms.debt || terms.base_rise) && (
        <section aria-labelledby="enter-plan-figures" className="border-t border-un1t-border pt-4">
          <h4 id="enter-plan-figures" className="mb-3 text-base font-semibold text-un1t-text">Plan figures</h4>
          <div className={GRID}>
          {terms.debt && (
            <>
              <div id={anchor('debt_opening', 'plan')} className={block}>
                <DebtOpeningForm {...common} current={held.get(inputKey('debt_opening', null, 'plan')) ?? null} />
              </div>
              <div id={anchor('debt_balance', 'new')} className={block}>
                <DebtBalanceForm {...common} />
              </div>
              {toConfirm.map((n) => (
                <div key={n} id={anchor('debt_milestone', `m${n}`)} className={block}>
                  <DebtMilestoneForm {...common} n={n} current={held.get(inputKey('debt_milestone', null, `m${n}`)) ?? null} />
                </div>
              ))}
            </>
          )}
          {terms.base_rise && (
            <div id={anchor('base_rise', 'plan')} className={block}>
              <BaseRiseForm {...common} current={held.get(inputKey('base_rise', null, 'plan')) ?? null} />
            </div>
          )}
          </div>
        </section>
      )}

      {allQuarters.map(quarterSection)}
      </div>
    </PlanSection>
  )
}
