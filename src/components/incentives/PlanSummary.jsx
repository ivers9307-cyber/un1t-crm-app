// INCPLAN.1 — the summary row: pay now, KPI bonus this year, next tier.
import { euro, NOT_KNOWN, AWAITING } from './format'

function Stat({ label, children, note }) {
  return (
    <div className="rounded-xl border border-un1t-border bg-white p-4">
      <dt className="text-xs uppercase tracking-wide text-un1t-subtle">{label}</dt>
      <dd className="mt-1 text-xl font-semibold text-un1t-text">{children}</dd>
      {note && <p className="mt-1 text-xs text-un1t-subtle">{note}</p>}
    </div>
  )
}

/**
 * @param {object} props
 * @param {object} props.terms
 * @param {number|null} props.paidTier  null when not known
 * @param {{ tier: number, rise: number }|null} props.nextTier  from nextTierRise(); null at the top tier
 * @param {{ base: number|null, supplement: number|null, total: number|null }} props.pay
 * @param {number|null} props.quarterTotal  null until the profit gate is tracked and signed off
 */
export default function PlanSummary({ terms, paidTier, pay, quarterTotal, nextTier }) {
  const tiers = [...terms.tiers].sort((a, b) => a.tier - b.tier)
  const current = paidTier === null ? null : (tiers.find((t) => t.tier === paidTier)?.supplement ?? 0)
  const total = euro(pay?.total)
  const base = euro(pay?.base)
  const supplement = euro(pay?.supplement)
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      <Stat
        label="Pay now (provisional)"
        note={base ? `Base ${base}${paidTier === null ? ' · tier supplement ' + NOT_KNOWN.toLowerCase() : ` + ${supplement ?? euro(current)} tier supplement`}` : undefined}
      >
        {total ?? NOT_KNOWN}
      </Stat>
      <Stat label="KPI bonus this year" note="Paid in January, after the year's quarters are signed off.">
        {quarterTotal === null || quarterTotal === undefined ? AWAITING : euro(quarterTotal)}
      </Stat>
      <Stat label="Next tier">
        {paidTier === null
          ? NOT_KNOWN
          : !nextTier
            ? 'Top tier'
            : nextTier.rise > 0
              ? `+${euro(nextTier.rise)} a month at Tier ${nextTier.tier}`
              : `Tier ${nextTier.tier} adds nothing: the locked part already covers it`}
      </Stat>
    </dl>
  )
}
