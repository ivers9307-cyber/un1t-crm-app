// INCPLAN.1 — the list a person with several plans sees first. The list reads no live figures, so a
// plan whose tier is not known says "Open the plan", never a zero. Pay now is the API's
// provisional_pay ({ base, supplement, total, lines }): the plan page's own figure for this month,
// a debt milestone due this month included; the list shows its total.
import Link from 'next/link'
import { euro, bonusWords, planStateLabel } from './format'

// The plan's state in words: shared with the phone's list (shared/incentive-words).
export { planStateLabel }

export default function PlanList({ rows }) {
  return (
    <div role="region" aria-labelledby="plan-list-caption" tabIndex={0} className="overflow-x-auto rounded-xl border border-un1t-border bg-white">
      <table className="w-full border-collapse text-sm">
        <caption id="plan-list-caption" className="px-4 py-3 text-left text-sm font-semibold text-un1t-text">Incentive plans you can see</caption>
        <thead>
          <tr className="border-y border-un1t-border text-left text-xs uppercase tracking-wide text-un1t-subtle">
            <th scope="col" className="px-4 py-2 font-medium">Person</th>
            <th scope="col" className="px-4 py-2 font-medium">Tier</th>
            <th scope="col" className="px-4 py-2 font-medium">Pay now (provisional)</th>
            <th scope="col" className="px-4 py-2 font-medium">KPI bonus so far</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const total = euro(r.provisional_pay?.total)
            // The detail's words (bonusWords): none closed yet, not read, or awaiting sign-off.
            const bonus = bonusWords(
              {
                amount: r.bonus_so_far ?? null,
                quarters: typeof r.bonus_quarters === 'number' ? r.bonus_quarters : null,
                of: typeof r.bonus_of === 'number' ? r.bonus_of : null,
              },
              { unreadable: r.bonus_unreadable === true })
            return (
              <tr key={r.id} className="border-b border-un1t-border last:border-0">
                <th scope="row" className="px-4 py-3 text-left font-medium text-un1t-text">
                  <Link href={`/dashboard/plan/${r.id}`} className="underline underline-offset-2">{r.person_name || 'Unnamed'}</Link>
                  <div className="text-xs font-normal text-un1t-subtle">{r.role_label}{planStateLabel(r) ? ` · ${planStateLabel(r)}` : ''}</div>
                </th>
                <td className="px-4 py-3">{r.paid_tier === null || r.paid_tier === undefined ? 'Open the plan' : r.paid_tier === 0 ? 'Base' : `Tier ${r.paid_tier}`}</td>
                <td className="px-4 py-3">{total ?? 'Open the plan'}</td>
                <td className="px-4 py-3">{bonus.value}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
