// FILTER-A.4 — the connector column. It is DECORATIVE for assistive tech: the
// row group's accessible name already says "AND — Filter 2 of 3", so repeating
// the word here would double-announce. It stays visible, and now carries the
// row NUMBER, which is what makes a 30-row list navigable at all.
export default function RowConnector({ index, logic }) {
  return (
    <span data-testid="row-connector" aria-hidden="true" className="w-8 shrink-0 text-center text-xs leading-tight text-un1t-subtle">
      <span className="block tabular-nums">{index + 1}</span>
      {index > 0 && <span className="block font-semibold">{logic}</span>}
    </span>
  )
}
