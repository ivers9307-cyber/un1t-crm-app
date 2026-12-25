// INCPLAN.1 — the KPI table: one row per KPI, one column per studio. Native table semantics
// (a heading that names it, th scope) so a screen reader keeps the studio and the KPI with each cell; the wrapper
// scrolls sideways on a narrow screen. On a phone each KPI is a block with a line per studio.
import StatusChip from './StatusChip'
import { PlanSection } from './parts'
import { kpiLabel, formatKpiValue, euro, isEnteredKpi } from './format'

function Bar({ kpi }) {
  const lower = kpi.direction === 'lower_better'
  if (kpi.direction === 'pass_fail') return <span>Pass or fail, signed off by an admin</span>
  const bits = [['Threshold', kpi.threshold], ['Target', kpi.target], ['Stretch', kpi.stretch]]
    .filter(([, v]) => typeof v === 'number')
    .map(([name, v]) => `${name} ${formatKpiValue(kpi.key, v) ?? v}`)
  return <span>{lower ? 'Lower is better. ' : ''}{bits.join(' · ')}</span>
}

// On a phone the studio's name sits in front of its figure.
const CELL = 'text-un1t-text md:px-3 md:py-3 md:last:pr-0 max-md:flex max-md:items-start max-md:justify-between max-md:gap-4 max-md:py-1.5 max-md:before:shrink-0 max-md:before:text-un1t-subtle max-md:before:content-[attr(data-label)]'
const HEAD = 'px-3 py-2 font-medium first:pl-0 last:pr-0'

function Cell({ kpi, value, level, unread = false }) {
  const passFail = kpi.direction === 'pass_fail'
  // A level worked out elsewhere (events, cost control) arrives as { level, figure }.
  const figure = value && typeof value === 'object' ? value.figure : value
  const shown = formatKpiValue(kpi.key, figure)
  return (
    <div className="flex flex-col items-start gap-1 max-md:items-end">
      {shown !== null && <span className="font-medium text-un1t-text">{shown}</span>}
      {passFail && typeof value === 'boolean' && <span className="font-medium text-un1t-text">{value ? 'Passed' : 'Not passed'}</span>}
      <StatusChip level={level} entered={!unread && (passFail || isEnteredKpi(kpi.key))} />
    </div>
  )
}

/** A studio, or the whole KPI, with no event in the quarter: left out, not failed. */
function NoEvents() {
  return <span className="text-un1t-subtle">No events this quarter</span>
}

/**
 * @param {object} props
 * @param {Array} props.kpis      the route's scored KPIs
 * @param {object} props.terms    the terms in force (for each KPI's bar)
 * @param {Array<{id:string,name:string}>} props.studios
 * @param {string[]} [props.unknown]  what could not be read for the quarter (the detail's kpis_unknown):
 *   with 'events', the events KPI was not read, so it is "Not tracked yet", not awaiting a person
 */
export default function KpiTable({ kpis, terms, studios, unknown = [], captionId = 'kpi-table-caption' }) {
  const termsByKey = new Map((terms?.kpis || []).map((k) => [k.key, k]))
  const eventsUnread = (unknown || []).includes('events')
  return (
    <PlanSection id={captionId} title="KPIs for the quarter so far" note="provisional until signed off">
      <div className="border-y border-un1t-border md:overflow-x-auto">
        <table role="table" aria-labelledby={captionId} className="w-full border-collapse text-sm tabular-nums max-md:block green:text-[15px]">
          <thead role="rowgroup" className="max-md:sr-only">
            <tr role="row" className="border-b border-un1t-border text-left text-un1t-subtle">
              <th role="columnheader" scope="col" className={HEAD}>KPI</th>
              {studios.map((s) => <th key={s.id} role="columnheader" scope="col" className={HEAD}>{s.name}</th>)}
              <th role="columnheader" scope="col" className={HEAD}>Earned so far</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="divide-y divide-un1t-border max-md:block">
            {kpis.map((k) => {
              const bar = termsByKey.get(k.key) || k
              const perStudio = k.scope === 'per_studio_half'
              const earned = euro(k.earned)
              const unread = k.key === 'events' && eventsUnread
              return (
                <tr key={k.key} role="row" className="align-top max-md:block max-md:py-3">
                  <th role="rowheader" scope="row" className="text-left font-semibold text-un1t-text max-md:block max-md:pb-1 max-md:text-base md:py-3 md:pr-3">
                    {kpiLabel(k.key)}
                    <div className="mt-0.5 text-sm font-normal text-un1t-subtle"><Bar kpi={{ ...bar, key: k.key }} /></div>
                  </th>
                  {k.left_out
                    ? <td role="cell" colSpan={Math.max(studios.length, 1)} data-label="Studios" className={CELL}><NoEvents /></td>
                    : perStudio
                    ? studios.map((s) => (
                      <td key={s.id} role="cell" data-label={s.name} className={CELL}>
                        {k.key === 'events' && k.values && typeof k.values === 'object' && !(s.id in k.values)
                          ? <NoEvents />
                          : <Cell kpi={{ ...bar, key: k.key }} value={k.values?.[s.id] ?? null} level={k.level?.[s.id] ?? null} unread={unread} />}
                      </td>
                    ))
                    : (
                      <td role="cell" colSpan={Math.max(studios.length, 1)} data-label="Both studios combined" className={CELL}>
                        <Cell kpi={{ ...bar, key: k.key }} value={k.values ?? null} level={typeof k.level === 'string' ? k.level : null} unread={unread} />
                        <p className="mt-1 text-sm text-un1t-subtle max-md:hidden">Both studios combined</p>
                      </td>
                    )}
                  <td role="cell" data-label="Earned so far" className={CELL}>{earned ?? <span className="text-un1t-subtle" title="Not counted until every figure is known"><span aria-hidden="true">–</span><span className="sr-only">Not known yet</span></span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </PlanSection>
  )
}
