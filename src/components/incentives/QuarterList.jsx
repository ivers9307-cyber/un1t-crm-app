// INCPLAN.2 — the year's quarters: each quarter's total and its profit check, then the year's bonus.
// From January to March the year before is listed too (the detail's previous_year), since its last
// quarter closes only once the new year has begun. Unknown is never zero: a quarter with no total
// waits on a sign-off; a quarter whose profit check was missed is a known nothing.
// INCPLAN.3 — a locked quarter says so (its figures are what its lock stored).
import { CheckCircle2, Hourglass, Lock, XCircle } from 'lucide-react'
import { euro, quarterLabel, AWAITING } from './format'

const WORKED_OUT = "Worked out once the year's quarters are signed off."

function Chip({ Icon, tone, children }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </span>
  )
}

const GATE_MISSED = { Icon: XCircle, tone: 'bg-red-500/10 text-red-700' }
const WAITING = { Icon: Hourglass, tone: 'bg-blue-500/10 text-blue-700' }

function Total({ quarter }) {
  const gate = quarter.profit_gate?.passed ?? null
  if (quarter.quarter_total === 0 && gate === false) return <Chip {...GATE_MISSED}>Profit gate missed</Chip>
  const amount = euro(quarter.quarter_total)
  if (amount === null) return <Chip {...WAITING}>{AWAITING}</Chip>
  return <span className="font-medium text-un1t-text">{amount}</span>
}

/** The profit check's state only: passed, missed or not entered. Never its minimum or result. */
function Gate({ passed }) {
  if (passed === true) return <Chip Icon={CheckCircle2} tone="bg-green-500/10 text-green-700">Passed</Chip>
  if (passed === false) return <Chip {...GATE_MISSED}>Missed</Chip>
  return <Chip {...WAITING}>Not entered yet</Chip>
}

function YearTable({ year, quarters, yearBonus, captionId }) {
  const bonus = euro(yearBonus)
  return (
    <div role="region" aria-labelledby={captionId} tabIndex={0} className="overflow-x-auto rounded-xl border border-un1t-border bg-white">
      <table className="w-full border-collapse text-sm">
        <caption id={captionId} className="px-4 py-3 text-left text-sm font-semibold text-un1t-text">
          Quarters of {year}
        </caption>
        <thead>
          <tr className="border-y border-un1t-border text-left text-xs uppercase tracking-wide text-un1t-subtle">
            <th scope="col" className="px-4 py-2 font-medium">Quarter</th>
            <th scope="col" className="px-4 py-2 font-medium">KPI total</th>
            <th scope="col" className="px-4 py-2 font-medium">Profit check</th>
          </tr>
        </thead>
        <tbody>
          {quarters.map((q) => (
            <tr key={q.key} className="border-b border-un1t-border align-top">
              <th scope="row" className="px-4 py-3 text-left font-medium text-un1t-text">
                {quarterLabel(q.key)}
                {!q.closed && <span className="ml-1 text-xs font-normal text-un1t-subtle">(so far, provisional)</span>}
                {q.status === 'locked' && <span className="ml-2"><Chip Icon={Lock} tone="bg-green-500/10 text-green-700">Locked</Chip></span>}
              </th>
              <td className="px-4 py-3"><Total quarter={q} /></td>
              <td className="px-4 py-3"><Gate passed={q.profit_gate?.passed ?? null} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-3 text-sm text-un1t-text">
        <span className="font-medium">{year} bonus: </span>
        {bonus ?? <span className="text-un1t-subtle">{WORKED_OUT}</span>}
      </p>
    </div>
  )
}

/**
 * @param {object} props
 * @param {number} props.year
 * @param {Array} props.quarters  the detail's quarters (key, closed, quarter_total, profit_gate)
 * @param {number|null} props.yearBonus
 * @param {{ year: number, quarters: Array, year_bonus: number|null }|null} [props.previousYear]
 */
export default function QuarterList({ year, quarters = [], yearBonus = null, previousYear = null }) {
  return (
    <div className="space-y-3">
      {previousYear && previousYear.quarters?.length > 0 && (
        <YearTable year={previousYear.year} quarters={previousYear.quarters} yearBonus={previousYear.year_bonus} captionId={`quarters-${previousYear.year}`} />
      )}
      {quarters.length > 0 && <YearTable year={year} quarters={quarters} yearBonus={yearBonus} captionId={`quarters-${year}`} />}
    </div>
  )
}
