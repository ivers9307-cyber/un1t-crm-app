// INCPLAN.1 — the KPI table: one row per KPI, one column per studio. Native table semantics
// (caption, th scope) so a screen reader keeps the studio and the KPI with each cell; the wrapper
// scrolls sideways on a narrow screen rather than squeezing the columns.
import StatusChip from './StatusChip'
import { kpiLabel, formatKpiValue, euro, isEnteredKpi } from './format'

function Bar({ kpi }) {
  const lower = kpi.direction === 'lower_better'
  if (kpi.direction === 'pass_fail') return <span>Pass or fail, signed off by an admin</span>
  const bits = [['Threshold', kpi.threshold], ['Target', kpi.target], ['Stretch', kpi.stretch]]
    .filter(([, v]) => typeof v === 'number')
    .map(([name, v]) => `${name} ${formatKpiValue(kpi.key, v) ?? v}`)
  return <span>{lower ? 'Lower is better. ' : ''}{bits.join(' · ')}</span>
}

function Cell({ kpi, value, level, unread = false }) {
  const passFail = kpi.direction === 'pass_fail'
  // A level worked out elsewhere (events, cost control) arrives as { level, figure }.
  const figure = value && typeof value === 'object' ? value.figure : value
  const shown = formatKpiValue(kpi.key, figure)
  return (
    <div className="flex flex-col items-start gap-1">
      {shown !== null && <span className="font-medium text-un1t-text">{shown}</span>}
      {passFail && typeof value === 'boolean' && <span className="font-medium text-un1t-text">{value ? 'Passed' : 'Not passed'}</span>}
      <StatusChip level={level} entered={!unread && (passFail || isEnteredKpi(kpi.key))} />
    </div>
  )
}

/** A studio, or the whole KPI, with no event in the quarter: left out, not failed. */
function NoEvents() {
  return <span className="text-xs text-un1t-subtle">No events this quarter</span>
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
    <div>
      <div role="region" aria-labelledby={captionId} tabIndex={0} className="overflow-x-auto rounded-xl border border-un1t-border bg-white">
        <table className="w-full border-collapse text-sm">
          <caption id={captionId} className="px-4 py-3 text-left text-sm font-semibold text-un1t-text">
            KPIs for the quarter so far <span className="font-normal text-un1t-subtle">(provisional until signed off)</span>
          </caption>
          <thead>
            <tr className="border-y border-un1t-border text-left text-xs uppercase tracking-wide text-un1t-subtle">
              <th scope="col" className="px-4 py-2 font-medium">KPI</th>
              {studios.map((s) => <th key={s.id} scope="col" className="px-4 py-2 font-medium">{s.name}</th>)}
              <th scope="col" className="px-4 py-2 font-medium">Earned so far</th>
            </tr>
          </thead>
          <tbody>
            {kpis.map((k) => {
              const bar = termsByKey.get(k.key) || k
              const perStudio = k.scope === 'per_studio_half'
              const earned = euro(k.earned)
              const unread = k.key === 'events' && eventsUnread
              return (
                <tr key={k.key} className="border-b border-un1t-border last:border-0 align-top">
                  <th scope="row" className="px-4 py-3 text-left font-medium text-un1t-text">
                    {kpiLabel(k.key)}
                    <div className="mt-0.5 text-xs font-normal text-un1t-subtle"><Bar kpi={{ ...bar, key: k.key }} /></div>
                  </th>
                  {k.left_out
                    ? <td colSpan={Math.max(studios.length, 1)} className="px-4 py-3"><NoEvents /></td>
                    : perStudio
                    ? studios.map((s) => (
                      <td key={s.id} className="px-4 py-3">
                        {k.key === 'events' && k.values && typeof k.values === 'object' && !(s.id in k.values)
                          ? <NoEvents />
                          : <Cell kpi={{ ...bar, key: k.key }} value={k.values?.[s.id] ?? null} level={k.level?.[s.id] ?? null} unread={unread} />}
                      </td>
                    ))
                    : (
                      <td colSpan={Math.max(studios.length, 1)} className="px-4 py-3">
                        <Cell kpi={{ ...bar, key: k.key }} value={k.values ?? null} level={typeof k.level === 'string' ? k.level : null} unread={unread} />
                        <p className="mt-1 text-xs text-un1t-subtle">Both studios combined</p>
                      </td>
                    )}
                  <td className="px-4 py-3">{earned ?? <span className="text-un1t-subtle" title="Not counted until every figure is known"><span aria-hidden="true">–</span><span className="sr-only">Not known yet</span></span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
