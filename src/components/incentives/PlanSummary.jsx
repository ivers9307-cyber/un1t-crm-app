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

const WORKED_OUT = "Worked out once the year's quarters are signed off."

/**
 * The KPI bonus so far (INCPLAN.2): the closed quarters' totals over four, capped. None closed yet:
 * it starts after the first quarter; a closed quarter with no total: awaiting sign-off, never €0.
 */
function bonusWords(bonusSoFar) {
  const quarters = bonusSoFar?.quarters
  if (quarters === 0) return { value: 'Starts after the first quarter', note: WORKED_OUT }
  const amount = euro(bonusSoFar?.amount)
  const after = typeof quarters === 'number' ? `So far, after ${quarters} of 4 quarters. ` : ''
  return { value: amount ?? AWAITING, note: `${after}${WORKED_OUT}` }
}

/**
 * @param {object} props
 * @param {object} props.terms
 * @param {number|null} props.paidTier  null when not known
 * @param {{ tier: number, rise: number }|null} props.nextTier  from nextTierRise(); null at the top tier
 * @param {{ base: number|null, supplement: number|null, total: number|null }} props.pay
 * @param {{ amount: number|null, quarters: number }} [props.bonusSoFar]  the detail's bonus_so_far
 * @param {boolean} [props.inputsUnreadable]  the entered figures could not be read: the base is unknown
 */
export default function PlanSummary({ terms, paidTier, pay, bonusSoFar, nextTier, inputsUnreadable = false }) {
  const tiers = [...terms.tiers].sort((a, b) => a.tier - b.tier)
  const current = paidTier === null ? null : (tiers.find((t) => t.tier === paidTier)?.supplement ?? 0)
  const total = euro(pay?.total)
  const base = euro(pay?.base)
  const supplement = euro(pay?.supplement)
  const bonus = bonusWords(bonusSoFar)
  const payNote = base
    ? `Base ${base}${paidTier === null ? ' · tier supplement ' + NOT_KNOWN.toLowerCase() : ` + ${supplement ?? euro(current)} tier supplement`}`
    : inputsUnreadable
      ? 'The base could not be read just now: the entered figures could not be read.'
      : undefined
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      <Stat label="Pay now (provisional)" note={payNote}>
        {total ?? NOT_KNOWN}
      </Stat>
      <Stat label="KPI bonus this year" note={bonus.note}>
        {bonus.value}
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
