// INCPLAN.3 — pay due month by month for the year so far (the detail's `months`), on the plan page for
// everyone who may see the plan. A locked month is what its lock stored; any other is provisional.
// Unknown is never zero: a null figure reads "Not known yet". Once all the year's quarters are locked,
// the year's KPI bonus is a line of its own, with no month named.
import { Lock, Hourglass } from 'lucide-react'
import RecordTable from '@/components/requests/RecordTable'
import { Tag } from '@/components/ui'
import { PlanSection } from './parts'
import { euro, monthLabel, NOT_KNOWN, paidTierWords } from './format'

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

const COLUMNS = [
  { key: 'month', header: 'Month', lead: true, rowHeader: true, render: (m) => <span className="font-semibold">{monthLabel(m.month)}</span> },
  {
    key: 'state', header: 'State',
    render: (m) => (m.status === 'locked' ? <Tag icon={Lock} tone="mint">Locked</Tag> : <Tag icon={Hourglass}>Provisional</Tag>),
  },
  // The tier the month's pay is for (paid_tier), not the tier its end reached.
  { key: 'tier', header: 'Tier paid', render: (m) => paidTierWords(m.paid_tier) ?? <Unknown /> },
  { key: 'base', header: 'Base', align: 'right', render: (m) => <Amount value={m.split.base} /> },
  { key: 'supplement', header: 'Tier supplement', align: 'right', render: (m) => <Amount value={m.split.supplement} noneWhenZero /> },
  { key: 'milestones', header: 'Milestones', align: 'right', render: (m) => <Amount value={m.split.milestones} noneWhenZero /> },
  { key: 'total', header: 'Total', align: 'right', render: (m) => <span className="font-semibold"><Amount value={m.split.total} /></span> },
]

/**
 * @param {object} props
 * @param {Array<{ month: string, status: 'locked'|'provisional', tier: number|null, paid_tier: number|null, pay: object|null }>} props.months
 * @param {{ year: number, amount: number|null }|null} props.yearBonusDue
 */
export default function PayDue({ months = [], yearBonusDue = null }) {
  if (months.length === 0 && !yearBonusDue) return null
  return (
    <PlanSection id="pay-due-heading" title="Pay due">
      {months.length > 0 && (
        <>
          <p className="-mt-2 mb-3 text-sm text-un1t-subtle">A provisional month can still change until it is locked.</p>
          <RecordTable labelledBy="pay-due-heading" columns={COLUMNS} rows={months.map((m) => ({ ...m, split: split(m.pay) }))} rowKey={(m) => m.month} />
        </>
      )}
      {yearBonusDue && (
        <p className="mt-3 text-sm text-un1t-text green:text-[15px]">
          <span className="font-semibold">KPI bonus for {yearBonusDue.year}: </span>
          <Amount value={yearBonusDue.amount} />
          <span className="text-un1t-subtle"> All its quarters are signed off.</span>
        </p>
      )}
    </PlanSection>
  )
}
