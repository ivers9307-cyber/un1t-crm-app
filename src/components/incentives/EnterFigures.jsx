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
//
// INCPLAN.3 — a figure of a locked month or quarter is shown read-only ("Locked", with a link to the
// lock panel where the period is reopened). A month-end count the member record could not give
// (Needs you's month_figure) has a form per studio and measure in its month. Any figure "Needs you"
// still lists for a period this panel does not otherwise show (an earlier year, last year's Q4 after
// this year's Q1 is locked) gets a form under "Earlier figures", at the anchor Needs you links to.
// A confirmed debt milestone, like a delivered base rise, can be withdrawn with a reason.
import { Fragment } from 'react'
import Link from 'next/link'
import NoteStrip from '@/components/NoteStrip'
import {
  PassFailForm, CleanlinessForm, CostControlForm, EventCostForm, ProfitGateForm,
  DebtOpeningForm, DebtBalanceForm, DebtMilestoneForm, BaseRiseForm, MonthFigureForm, WithdrawForm,
} from './InputForms'
import { inputKey, rowInputKey } from '@/lib/incentive-input-keys'
import { planState, spanMonths } from '@/lib/incentive-periods'
import { PlanSection } from './parts'
import { kpiLabel, monthLabel, quarterLabel, quarterMonths } from './format'
import { MEASURE_WORDS } from './LockPanel'
import { entryHref } from './NeedsYou'

const anchor = (kind, period) => `enter-${kind}-${period}`
const figureAnchor = (item) => entryHref(item).split('#')[1]
const lockHref = (period) => `/settings/incentive-plans#lock-${period}`
const QUARTER_KINDS = ['coaching', 'cost_control', 'profit_gate']
const MONTH_KINDS = ['communication', 'cleanliness']
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1)
/** The day before a 'YYYY-MM-DD' (an event's day, from its item's due_since), as 'YYYY-MM'. */
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7)
/** The quarter a month ('YYYY-MM') falls in. */
const quarterOf = (ym) => `${ym.slice(0, 4)}-Q${Math.floor((Number(ym.slice(5, 7)) - 1) / 3) + 1}`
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
 * @param {object[]|null} [props.outstanding]  this plan's "Needs you" items (null: could not be checked)
 */
export default function EnterFigures({ detail, studios, names = {}, zone, today, outstanding = [] }) {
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

  const held = new Map(inputs.map((r) => [rowInputKey(r), r]))
  const common = { planId: plan.id, names, zone }
  const currentMonth = String(today ?? '').slice(0, 7)
  const dayInSpan = (day) => typeof day === 'string' && day >= plan.starts_on && (!plan.ends_on || day <= plan.ends_on)
  const ended = planState(plan, String(today ?? '')) === 'ended'

  // Which months and quarters are locked: the detail's stored rows, and each quarter's own status.
  const lockedMonths = new Set((detail.locked_months || []).map((m) => String(m).slice(0, 7)))
  const lockedQuarters = new Set([
    ...(detail.locked_quarters || []),
    ...[...(previousYear?.quarters || []), ...quarters].filter((q) => q.status === 'locked').map((q) => q.key),
  ])
  for (const q of lockedQuarters) for (const m of quarterMonths(q)) lockedMonths.add(m)
  /** The lock panel's anchor when the figure's period is locked, else null. */
  const lockedFor = (kind, period) => {
    if (QUARTER_KINDS.includes(kind)) return lockedQuarters.has(period) ? lockHref(period) : null
    if (MONTH_KINDS.includes(kind) || kind === 'month_figure') return lockedMonths.has(period) ? lockHref(period) : null
    return null
  }
  const items = Array.isArray(outstanding) ? outstanding.filter((i) => i.plan_id === plan.id) : []

  /** One month-end count's form: the outstanding item's, or the figure already entered. */
  const monthFigureBlock = (f) => {
    const measureWords = MEASURE_WORDS[f.measure] || 'members'
    const title = [capital(measureWords), studioName(f.location_id), monthLabel(f.period)].join(', ')
    return (
      <div key={figureAnchor(f)} id={figureAnchor(f)} className={block}>
        <MonthFigureForm
          {...common}
          period={f.period}
          locationId={f.location_id}
          measure={f.measure}
          measureWords={measureWords}
          current={held.get(inputKey('month_figure', f.location_id, f.period, f.measure)) ?? null}
          title={title}
          note="The member record could not give this count. Enter it by hand, with the reason."
          lockedHref={lockedFor('month_figure', f.period)}
        />
      </div>
    )
  }
  /** The month-end counts of a month: those "Needs you" asks for, and those already entered by hand. */
  const monthFigures = (m) => {
    const out = new Map()
    for (const i of items) if (i.kind === 'month_figure' && i.period === m) out.set(figureAnchor(i), i)
    for (const r of inputs) {
      if (r.kind !== 'month_figure' || r.period !== m || !r.value?.measure) continue
      const f = { plan_id: plan.id, kind: 'month_figure', period: m, location_id: r.location_id, measure: r.value.measure }
      if (!out.has(figureAnchor(f))) out.set(figureAnchor(f), f)
    }
    return [...out.values()].sort((a, b) => `${a.location_id}|${a.measure}`.localeCompare(`${b.location_id}|${b.measure}`))
  }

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
              lockedHref: lockedFor(kind, period),
            }, loc)}
          </Fragment>
        ))}
      </div>
    )
  }

  const quarterSection = (q) => {
    // The quarter's own terms (those in force on its first day): its scored KPIs carry key and scope.
    const kpiOf = (key) => (q.kpis || []).find((k) => k.key === key) || null
    // Only the quarter's months inside the plan's span (the rule scoring and the locks use).
    const months = spanMonths(plan, q.key).map((m) => m.slice(0, 7))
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
              {monthFigures(m).map(monthFigureBlock)}
            </Fragment>
          )
        })}

        {q.closed ? (
          <>
            {kpiBlock(kpiOf, 'coaching', 'coaching', q.key, qWords, (p) => <PassFailForm {...p} kind="coaching" />)}
            {kpiBlock(kpiOf, 'cost_control', 'cost_control', q.key, qWords, (p) => <CostControlForm {...p} />)}
            <div id={anchor('profit_gate', q.key)} className={block}>
              <ProfitGateForm {...common} period={q.key} current={held.get(inputKey('profit_gate', null, q.key)) ?? null} title={`Profit check, ${qWords}`} lockedHref={lockedFor('profit_gate', q.key)} />
            </div>
          </>
        ) : (
          <Pending>{quarterWords} for {qWords} can be entered after the quarter ends.</Pending>
        )}

        {kpiOf('events') && (
          !Array.isArray(q.events)
            ? (lockedQuarters.has(q.key)
              ? <Pending>Event costs for {qWords} are locked with the quarter. <Link href={lockHref(q.key)} className="underline underline-offset-2">Reopen it on the lock panel</Link> to change one.</Pending>
              : <NoteStrip tone="apricot" className="md:col-span-2">This quarter&apos;s events could not be read just now. Reload to try again.</NoteStrip>)
            : q.events.filter((e) => dayInSpan(e.race_date)).length === 0
              ? <Pending>No UN1T events at these studios in {qWords}{lockedQuarters.has(q.key) ? '' : ' so far'}.</Pending>
              : q.events.filter((e) => dayInSpan(e.race_date)).map((e) => (
                <div key={e.id} id={anchor('event_cost', `event:${e.id}`)} className={block}>
                  <EventCostForm
                    {...common}
                    event={e}
                    current={held.get(inputKey('event_cost', e.location_id, `event:${e.id}`)) ?? null}
                    title={`Event cost: ${e.name}, ${studioName(e.location_id)}`}
                    lockedHref={lockedQuarters.has(q.key) ? lockHref(q.key) : null}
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
  const confirmedMilestones = debt && !debt.unreadable ? (debt.confirmed || []) : []

  // What the quarter sections already give a form to: their quarters, their ended months in the span,
  // and their events. Any other outstanding figure goes under "Earlier figures".
  const shownPeriods = new Set()
  for (const q of allQuarters) {
    shownPeriods.add(q.key)
    for (const m of spanMonths(plan, q.key)) if (m.slice(0, 7) < currentMonth) shownPeriods.add(m.slice(0, 7))
    for (const e of Array.isArray(q.events) ? q.events : []) shownPeriods.add(`event:${e.id}`)
    if (lockedQuarters.has(q.key)) for (const m of quarterMonths(q.key)) shownPeriods.add(m)
  }
  const FORM_KINDS = new Set([...QUARTER_KINDS, ...MONTH_KINDS, 'event_cost', 'month_figure'])
  const earlier = items.filter((i) => FORM_KINDS.has(i.kind) && !shownPeriods.has(i.period)
    && !(i.kind === 'event_cost' && i.due_since && lockedQuarters.has(quarterOf(dayBefore(i.due_since)))))
  // One block per anchor (kind and period); a month-end count has one of its own per studio and measure.
  const earlierBlocks = new Map()
  for (const i of earlier) {
    const key = i.kind === 'month_figure' ? figureAnchor(i) : anchor(i.kind, i.period)
    if (!earlierBlocks.has(key)) earlierBlocks.set(key, [])
    earlierBlocks.get(key).push(i)
  }
  const itemForm = (i) => {
    const p = {
      ...common,
      period: i.period,
      locationId: i.location_id ?? null,
      current: held.get(inputKey(i.kind, i.location_id ?? null, i.period)) ?? null,
      title: i.label,
      lockedHref: lockedFor(i.kind, i.period),
    }
    switch (i.kind) {
      case 'communication':
      case 'coaching': return <PassFailForm {...p} kind={i.kind} />
      case 'cleanliness': return <CleanlinessForm {...p} />
      case 'cost_control': return <CostControlForm {...p} />
      case 'profit_gate': return <ProfitGateForm {...p} />
      case 'event_cost': return <EventCostForm {...p} event={{ id: i.period.slice(6), name: i.label, location_id: i.location_id }} />
      default: return null
    }
  }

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
              {confirmedMilestones.map((n) => (
                <div key={n} id={anchor('debt_milestone', `m${n}`)} className={`${block} bg-un1t-surface p-4`}>
                  <h5 className="text-[15px] font-semibold text-un1t-text">Milestone {n} confirmed</h5>
                  <WithdrawForm planId={plan.id} kind="debt_milestone" period={`m${n}`} what={`Milestone ${n}`} />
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

      {earlierBlocks.size > 0 && (
        <section aria-labelledby="enter-earlier" className="border-t border-un1t-border pt-4">
          <h4 id="enter-earlier" className="text-base font-semibold text-un1t-text">Earlier figures</h4>
          <p className="mb-3 text-sm text-un1t-subtle">Figures still due for periods not shown above.</p>
          <div className={GRID}>
          {[...earlierBlocks.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([key, list]) => (
            list[0].kind === 'month_figure'
              ? monthFigureBlock(list[0])
              : (
                <div key={key} id={key} className={block}>
                  {list.map((i) => <Fragment key={`${i.location_id ?? 'all'}`}>{itemForm(i)}</Fragment>)}
                </div>
              )
          ))}
          </div>
        </section>
      )}
      {outstanding === null && (
        <NoteStrip tone="apricot">We could not check which figures are still due just now, so figures for earlier periods and month-end counts may be missing here. Reload to try again.</NoteStrip>
      )}
      </div>
    </PlanSection>
  )
}
