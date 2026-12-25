// INCPLAN.1 — the list a person with several plans sees first. The list reads no live figures, so a
// plan whose tier is not known says "Open the plan", never a zero. Pay now is the API's
// provisional_pay ({ base, supplement, total, lines }): the plan page's own figure for this month,
// a debt milestone due this month included; the list shows its total.
import Link from 'next/link'
import RecordTable from '@/components/requests/RecordTable'
import { ENDED } from '@shared/incentive-words'
import { NAME_LINK, PlanSection } from './parts'
import { euro, bonusWords, planStateLabel } from './format'

// The plan's state in words: shared with the phone's list (shared/incentive-words).
export { planStateLabel }

const tierWords = (tier) => (tier === null || tier === undefined ? 'Open the plan' : tier === 0 ? 'Base' : `Tier ${tier}`)

const COLUMNS = [
  {
    key: 'person', header: 'Person', lead: true, rowHeader: true,
    render: (r) => (
      <>
        <Link href={`/dashboard/plan/${r.id}`} className={`max-md:inline-flex max-md:min-h-[44px] max-md:items-center ${NAME_LINK}`}>{r.person_name || 'Unnamed'}</Link>
        <div className="text-sm font-normal text-un1t-subtle">{r.role_label}{planStateLabel(r) ? ` · ${planStateLabel(r)}` : ''}</div>
      </>
    ),
  },
  { key: 'tier', header: 'Tier', render: (r) => tierWords(r.paid_tier) },
  { key: 'pay', header: 'Pay now (provisional)', render: (r) => (r.state === 'ended' ? ENDED : euro(r.provisional_pay?.total) ?? 'Open the plan') },
  {
    key: 'bonus', header: 'KPI bonus so far',
    // The detail's words (bonusWords): none closed yet, not read, or awaiting sign-off.
    render: (r) => bonusWords(
      {
        amount: r.bonus_so_far ?? null,
        quarters: typeof r.bonus_quarters === 'number' ? r.bonus_quarters : null,
        of: typeof r.bonus_of === 'number' ? r.bonus_of : null,
      },
      { unreadable: r.bonus_unreadable === true }).value,
  },
]

export default function PlanList({ rows }) {
  return (
    <PlanSection as="h2" id="plan-list-heading" title="Incentive plans you can see">
      <RecordTable labelledBy="plan-list-heading" columns={COLUMNS} rows={rows} rowKey={(r) => r.id} />
    </PlanSection>
  )
}
