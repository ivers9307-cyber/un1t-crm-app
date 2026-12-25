// The "who's booked into the class running now" panel. Shared by the full live
// board (LiveClassClient) and the roster-only view (LiveRosterClient,
// UN1TBOOK.13). `hasBridge` is false when the location has no BLE bridge, so no
// strap can ever be present and "p/n booked here" would only ever read 0/n.
// `showHr` is false for the roster-only view: a class_roster holder sees who is
// booked and nothing about straps or arrival, so the header is always
// "{n} booked" and the per-row bpm / "no strap" cell is not rendered.

import { Tag } from '@/components/ui'

export default function ClassRosterPanel({ roster, occurrence, hasBridge = true, showHr = true }) {
  // Only shown while a class is live (occurrence resolved) and there's a roster
  // or walk-ins to show. HR-CLASS-ALLOC.2.
  if (!occurrence || roster.length === 0) return null
  const booked = roster.filter((r) => r.booked)
  const presentBooked = booked.filter((r) => r.hasHr).length
  const walkins = roster.filter((r) => !r.booked)

  return (
    <section className={showHr ? 'mt-8' : ''}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold text-un1t-text green:font-bold">
          Class roster{occurrence.class_name ? `: ${occurrence.class_name}` : ''}
        </h2>
        <span className="text-sm tabular-nums text-un1t-subtle">
          {showHr && hasBridge ? `${presentBooked}/${booked.length} booked here` : `${booked.length} booked`}
          {walkins.length > 0 && ` · ${walkins.length} walk-in${walkins.length > 1 ? 's' : ''}`}
        </span>
      </div>

      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
        {roster.map((r, i) => (
          <li key={r.sessionId || `roster-${i}`} className="flex min-h-[48px] items-center gap-3 py-2 text-sm">
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <span className={`break-words text-base ${r.hasHr ? 'font-semibold text-un1t-text' : 'text-un1t-text'}`}>{r.label}</span>
              {r.anon && <Tag tone="plum">Walk-in</Tag>}
              {!r.booked && !r.anon && <Tag tone="apricot">Not booked</Tag>}
              {r.booked && <Tag tone="mint">Booked</Tag>}
            </span>
            {showHr && (r.hasHr ? (
              <span className="shrink-0 text-base font-semibold tabular-nums text-un1t-text">
                {r.currentBpm ?? '—'}<span className="ml-1 text-sm font-normal text-un1t-subtle">bpm</span>
              </span>
            ) : (
              <span className="shrink-0 text-un1t-subtle">no strap</span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
}
