// INCPLAN.3 — pay due month by month for the year so far (the detail's `months`), on the plan page for
// everyone who may see the plan. A locked month is what its lock stored; any other is provisional.
// Unknown is never zero: a null figure reads "Not known yet". Once all the year's quarters are locked,
// the year's KPI bonus is a row of its own, with no month named.
import { Lock, Hourglass } from 'lucide-react'
import { euro, monthLabel, NOT_KNOWN, paidTierWords } from './format'

function Chip({ locked }) {
  const Icon = locked ? Lock : Hourglass
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${locked ? 'bg-green-500/10 text-green-700' : 'bg-gray-500/10 text-gray-700'}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {locked ? 'Locked' : 'Provisional'}
    </span>
  )
}

const Unknown = () => <span className="text-un1t-subtle">{NOT_KNOWN}</span>

/** An amount, "None" for a known nothing (no supplement, no milestone), "Not known yet" for null. */
function Amount({ value, noneWhenZero = false }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return <Unknown />
  if (noneWhenZero && value === 0) return <span className="text-un1t-subtle">None</span>
  return <span>{euro(value)}</span>
}

/** The month's lines by kind: base, tier supplement, and the milestones summed (null if any is unknown). */
function split(pay) {
  if (!pay) return { base: null, supplement: null, milestones: null, total: null }
  const lines = Array.isArray(pay.lines) ? pay.lines : []
  const line = (kind) => lines.find((l) => l.kind === kind)?.amount ?? null
  const ms = lines.filter((l) => l.kind === 'milestone')
  const milestones = ms.length === 0 ? 0
    : ms.every((l) => typeof l.amount === 'number') ? ms.reduce((a, l) => a + l.amount, 0) : null
  return { base: line('base'), supplement: line('tier'), milestones, total: pay.total ?? null }
}

const cell = 'px-4 py-3'

/**
 * @param {object} props
 * @param {Array<{ month: string, status: 'locked'|'provisional', tier: number|null, paid_tier: number|null, pay: object|null }>} props.months
 * @param {{ year: number, amount: number|null }|null} props.yearBonusDue
 */
export default function PayDue({ months = [], yearBonusDue = null }) {
  if (months.length === 0 && !yearBonusDue) return null
  return (
    <div role="region" aria-labelledby="pay-due-caption" tabIndex={0} className="overflow-x-auto rounded-xl border border-un1t-border bg-white">
      <table className="w-full border-collapse text-sm">
        <caption id="pay-due-caption" className="px-4 py-3 text-left text-sm font-semibold text-un1t-text">
          Pay due
          <span className="ml-2 text-xs font-normal text-un1t-subtle">A provisional month can still change until it is locked.</span>
        </caption>
        <thead>
          <tr className="border-y border-un1t-border text-left text-xs uppercase tracking-wide text-un1t-subtle">
            <th scope="col" className="px-4 py-2 font-medium">Month</th>
            <th scope="col" className="px-4 py-2 font-medium">State</th>
            <th scope="col" className="px-4 py-2 font-medium">Tier paid</th>
            <th scope="col" className="px-4 py-2 font-medium">Base</th>
            <th scope="col" className="px-4 py-2 font-medium">Tier supplement</th>
            <th scope="col" className="px-4 py-2 font-medium">Milestones</th>
            <th scope="col" className="px-4 py-2 font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => {
            const p = split(m.pay)
            // The tier the month's pay is for (paid_tier), not the tier its end reached.
            const tier = paidTierWords(m.paid_tier)
            return (
              <tr key={m.month} className="border-b border-un1t-border align-top">
                <th scope="row" className={`${cell} text-left font-medium text-un1t-text`}>{monthLabel(m.month)}</th>
                <td className={cell}><Chip locked={m.status === 'locked'} /></td>
                <td className={cell}>{tier ?? <Unknown />}</td>
                <td className={cell}><Amount value={p.base} /></td>
                <td className={cell}><Amount value={p.supplement} noneWhenZero /></td>
                <td className={cell}><Amount value={p.milestones} noneWhenZero /></td>
                <td className={`${cell} font-medium text-un1t-text`}><Amount value={p.total} /></td>
              </tr>
            )
          })}
          {yearBonusDue && (
            <tr className="align-top">
              <th scope="row" colSpan={6} className={`${cell} text-left font-medium text-un1t-text`}>
                KPI bonus for {yearBonusDue.year}
                <span className="ml-2 text-xs font-normal text-un1t-subtle">All its quarters are signed off.</span>
              </th>
              <td className={`${cell} font-medium text-un1t-text`}><Amount value={yearBonusDue.amount} /></td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
