// INCPLAN.1 — the tier ladder: Base, Tier 1..3 with the one being paid outlined, and one native
// <progress> per studio (it has the progressbar role built in) toward the next tier's count.
import { NOT_TRACKED } from './format'

/** The next tier a studio has not reached, from its count; null when it is at the top. */
export function nextTierFor(terms, studioId, count) {
  const tiers = [...terms.tiers].sort((a, b) => a.tier - b.tier)
  for (const t of tiers) {
    const need = t.thresholds?.[studioId]
    if (typeof need === 'number' && count < need) return { tier: t.tier, need, short: need - count }
  }
  return null
}

function StudioBar({ terms, studio, entry, ladderTop }) {
  const count = entry?.qualifying
  const known = typeof count === 'number'
  const next = known ? nextTierFor(terms, studio.id, count) : null
  const labelId = `ladder-${studio.id}`
  const descId = `ladder-${studio.id}-desc`
  return (
    <div className="grid gap-1 sm:grid-cols-[10rem_1fr_16rem] sm:items-center sm:gap-3">
      <span id={labelId} className="text-sm font-medium text-un1t-text">{studio.name}</span>
      {known
        ? <progress aria-labelledby={labelId} aria-describedby={descId} value={Math.min(count, ladderTop)} max={ladderTop} className="incentive-progress w-full" />
        : <span className="text-sm text-un1t-subtle">{NOT_TRACKED}</span>}
      <span id={descId} className="text-sm text-un1t-subtle">
        {known && (
          <>
            {count} {count === 1 ? 'member' : 'members'}{entry?.provisional ? ' (provisional)' : ''}
            {' · '}
            {next ? `${next.short} to Tier ${next.tier}` : 'Top tier reached'}
          </>
        )}
      </span>
    </div>
  )
}

/**
 * @param {object} props
 * @param {object} props.terms
 * @param {Array<{id:string,name:string}>} props.studios
 * @param {Record<string, { qualifying: number|null, provisional?: boolean }>} props.counts  measures.byLocation
 * @param {number|null} props.paidTier  null when not known
 */
export default function TierLadder({ terms, studios, counts, paidTier }) {
  const tiers = [...terms.tiers].sort((a, b) => a.tier - b.tier)
  const topFor = (id) => Math.max(...tiers.map((t) => t.thresholds?.[id] ?? 0), 1)
  return (
    <section aria-labelledby="tier-ladder-heading" className="rounded-xl border border-un1t-border bg-white p-4">
      <h3 id="tier-ladder-heading" className="mb-3 text-sm font-semibold text-un1t-text">
        Members for each tier <span className="font-normal text-un1t-subtle">(this month, provisional)</span>
      </h3>
      <ol className="mb-4 flex flex-wrap gap-2 text-sm">
        {[{ tier: 0, label: 'Base' }, ...tiers.map((t) => ({ tier: t.tier, label: `Tier ${t.tier}` }))].map((t) => (
          <li
            key={t.tier}
            aria-current={paidTier === t.tier ? 'true' : undefined}
            className={`rounded-lg border px-3 py-1 ${paidTier === t.tier ? 'border-un1t-text font-semibold text-un1t-text' : 'border-un1t-border text-un1t-subtle'}`}
          >
            <span>{t.label}</span>{paidTier === t.tier && <span className="ml-1 text-xs">(paid now)</span>}
          </li>
        ))}
      </ol>
      <div className="space-y-3">
        {studios.map((s) => (
          <StudioBar key={s.id} terms={terms} studio={s} entry={counts?.[s.id]} ladderTop={topFor(s.id)} />
        ))}
      </div>
    </section>
  )
}
