// INCPLAN.1 — the summary row: pay now, KPI bonus this year, next tier.
import { ENDED, lastDayNote } from '@shared/incentive-words'
import { euro, NOT_KNOWN, bonusWords, nextTierWords } from './format'

/** One figure. An amount is drawn large; an answer in words is not, so a long one still fits. */
function Figure({ label, value, note }) {
  const amount = /^€[\d,.]+$/.test(String(value))
  return (
    <div className="min-w-0">
      <dt className="text-sm text-un1t-subtle green:text-[15px]">{label}</dt>
      <dd className={amount ? 'text-[30px] font-bold leading-tight tabular-nums text-un1t-text' : 'mt-1 text-lg font-semibold leading-snug text-un1t-text'}>{value}</dd>
      {note && <dd className="mt-1 text-sm text-un1t-subtle">{note}</dd>}
    </div>
  )
}

/**
 * @param {object} props
 * @param {object} props.terms
 * @param {number|null} props.paidTier  null when not known
 * @param {{ tier: number, rise: number }|null} props.nextTier  from nextTierRise(); null at the top tier
 * @param {{ base: number|null, supplement: number|null, total: number|null, lines?: Array<{ kind: string, label: string, amount: number|null }>|null }} props.pay
 *   `lines` beyond base and tier (a debt milestone due this month) are named in the note, so it adds up to the total.
 * @param {{ amount: number|null, quarters: number, of?: number|null }} [props.bonusSoFar]  the detail's bonus_so_far
 * @param {boolean} [props.inputsUnreadable]  the entered figures could not be read: the base is unknown
 * @param {{ ends_on?: string|null }|null} [props.endedPlan]  the plan, once it has ended: it pays nothing now and
 *   has no next tier, so "Pay now" says Ended with its last day (what it paid is in the pay due list)
 */
export default function PlanSummary({ terms, paidTier, pay, bonusSoFar, nextTier, inputsUnreadable = false, endedPlan = null }) {
  const tiers = [...terms.tiers].sort((a, b) => a.tier - b.tier)
  const current = paidTier === null ? null : (tiers.find((t) => t.tier === paidTier)?.supplement ?? 0)
  const total = euro(pay?.total)
  const base = euro(pay?.base)
  const supplement = euro(pay?.supplement)
  const bonus = bonusWords(bonusSoFar, { unreadable: inputsUnreadable })
  const extras = (pay?.lines || []).filter((l) => l.kind !== 'base' && l.kind !== 'tier')
    .map((l) => ` + ${euro(l.amount) ?? NOT_KNOWN.toLowerCase()} ${String(l.label).toLowerCase()}`).join('')
  const payNote = base
    ? `Base ${base}${paidTier === null ? ' · tier supplement ' + NOT_KNOWN.toLowerCase() : ` + ${supplement ?? euro(current)} tier supplement`}${extras}`
    : inputsUnreadable
      ? 'The base could not be read just now: the entered figures could not be read.'
      : undefined
  return (
    <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
      {endedPlan
        ? <Figure label="Pay now" value={ENDED} note={lastDayNote(endedPlan)} />
        : <Figure label="Pay now (provisional)" value={total ?? NOT_KNOWN} note={payNote} />}
      <Figure label="KPI bonus this year" value={bonus.value} note={bonus.note} />
      {!endedPlan && <Figure label="Next tier" value={nextTierWords(nextTier, paidTier)} />}
    </dl>
  )
}
