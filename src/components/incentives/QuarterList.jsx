// INCPLAN.2 — the year's quarters: each quarter's total and its profit check, then the year's bonus.
// From January to March the year before is listed too (the detail's previous_year), since its last
// quarter closes only once the new year has begun. Unknown is never zero: a quarter with no total
// waits on a sign-off; a quarter whose profit check was missed is a known nothing.
// INCPLAN.3 — a locked quarter says so (its figures are what its lock stored).
import { CheckCircle2, Hourglass, Lock, XCircle } from 'lucide-react'
import RecordTable from '@/components/requests/RecordTable'
import { Tag } from '@/components/ui'
import { PlanSection } from './parts'
import { euro, quarterLabel, AWAITING, WORKED_OUT } from './format'

const GATE_MISSED = { icon: XCircle, tone: 'rose' }
const WAITING = { icon: Hourglass, tone: 'plum' }

function Total({ quarter }) {
  const gate = quarter.profit_gate?.passed ?? null
  if (quarter.quarter_total === 0 && gate === false) return <Tag {...GATE_MISSED}>Profit gate missed</Tag>
  const amount = euro(quarter.quarter_total)
  if (amount === null) return <Tag {...WAITING}>{AWAITING}</Tag>
  return <span className="font-medium text-un1t-text">{amount}</span>
}

/** The profit check's state only: passed, missed or not entered. Never its minimum or result. */
function Gate({ passed }) {
  if (passed === true) return <Tag icon={CheckCircle2} tone="mint">Passed</Tag>
  if (passed === false) return <Tag {...GATE_MISSED}>Missed</Tag>
  return <Tag {...WAITING}>Not entered yet</Tag>
}

const COLUMNS = [
  {
    key: 'quarter', header: 'Quarter', lead: true, rowHeader: true,
    render: (q) => (
      <span className="font-semibold">
        {quarterLabel(q.key)}
        {!q.closed && <span className="ml-1 text-sm font-normal text-un1t-subtle">(so far, provisional)</span>}
        {q.status === 'locked' && <span className="ml-2 font-normal"><Tag icon={Lock} tone="mint">Locked</Tag></span>}
      </span>
    ),
  },
  { key: 'total', header: 'KPI total', render: (q) => <Total quarter={q} /> },
  { key: 'gate', header: 'Profit check', render: (q) => <Gate passed={q.profit_gate?.passed ?? null} /> },
]

function YearTable({ year, quarters, yearBonus, captionId }) {
  return (
    <PlanSection id={captionId} title={`Quarters of ${year}`}>
      <RecordTable labelledBy={captionId} columns={COLUMNS} rows={quarters} rowKey={(q) => q.key} />
      <p className="mt-3 text-sm text-un1t-text green:text-[15px]">
        <span className="font-semibold">{year} bonus: </span>
        {euro(yearBonus) ?? <span className="text-un1t-subtle">{WORKED_OUT}</span>}
      </p>
    </PlanSection>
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
    <div className="space-y-8">
      {previousYear && previousYear.quarters?.length > 0 && (
        <YearTable year={previousYear.year} quarters={previousYear.quarters} yearBonus={previousYear.year_bonus} captionId={`quarters-${previousYear.year}`} />
      )}
      {quarters.length > 0 && <YearTable year={year} quarters={quarters} yearBonus={yearBonus} captionId={`quarters-${year}`} />}
    </div>
  )
}
