// MIAREVIEW.1 — how often the nightly reviewer filed each of its thirteen
// fixed flags in the window, most frequent first. The flags used to be free
// text (about 170 different labels in 60 days), so nothing could be counted
// and the two largest problems were invisible. Reviews filed before the list
// carry the old labels and are not counted here.
//
// `counts` is null when the read failed: the section is not drawn, never a
// zero that was not read.

export default function ReviewFlagCounts({ counts }) {
  if (!Array.isArray(counts)) return null
  const rows = counts.filter((c) => c.count > 0)
  if (rows.length === 0) return null
  const most = Math.max(...rows.map((c) => c.count))
  return (
    <section className="mb-8">
      <h3 className="text-sm font-semibold text-un1t-text mb-2">What the reviewer flagged</h3>
      <ul className="space-y-1">
        {rows.map((c) => (
          <li key={c.flag} className="flex items-center gap-3 text-sm">
            <span className="w-64 shrink-0 text-un1t-text">{c.label}</span>
            <span className="flex-1 h-1.5 rounded bg-un1t-border overflow-hidden" aria-hidden="true">
              <span className="block h-full bg-amber-500/60" style={{ width: `${Math.round((c.count / most) * 100)}%` }} />
            </span>
            <span className="w-8 shrink-0 text-right tabular-nums text-un1t-muted">{c.count}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-un1t-subtle mt-2">
        Reviewed conversations carrying each flag. One conversation can carry several. Reviews from before the fixed list of flags are not counted.
      </p>
    </section>
  )
}
