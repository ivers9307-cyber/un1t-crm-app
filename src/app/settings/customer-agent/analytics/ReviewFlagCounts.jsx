// MIAREVIEW.1 — how often the nightly reviewer filed each of its thirteen
// fixed flags in the window, most frequent first. The flags used to be free
// text (about 170 different labels in 60 days), so nothing could be counted
// and the two largest problems were invisible. Reviews filed before the list
// carry the old labels and are not counted here.
//
// `counts` is null when the read failed: the section is not drawn, never a
// zero that was not read.

import { HEADING } from '@/components/admin/parts'

export default function ReviewFlagCounts({ counts }) {
  if (!Array.isArray(counts)) return null
  const rows = counts.filter((c) => c.count > 0)
  if (rows.length === 0) return null
  const most = Math.max(...rows.map((c) => c.count))
  return (
    <section>
      <h2 className={`mb-3 ${HEADING}`}>What the reviewer flagged</h2>
      <ul className="space-y-2">
        {rows.map((c) => (
          <li key={c.flag} className="flex items-center gap-3 text-sm">
            <span className="w-40 shrink-0 text-un1t-text sm:w-64">{c.label}</span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-un1t-control" aria-hidden="true">
              <span className="block h-full rounded-full bg-tone-apricot-ink" style={{ width: `${Math.round((c.count / most) * 100)}%` }} />
            </span>
            <span className="w-8 shrink-0 text-right tabular-nums text-un1t-text">{c.count}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 max-w-prose text-sm text-un1t-subtle">
        Reviewed conversations carrying each flag. One conversation can carry several. Reviews from before the fixed list of flags are not counted.
      </p>
    </section>
  )
}
