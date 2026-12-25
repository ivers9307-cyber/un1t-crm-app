// src/components/schedule/RosterCompareSection.jsx
'use client'

// SNAPSHOT.1 — "Published vs now", inside the change-log dialog. One section
// per published roster the period on screen sits on (a Mon-Sun week can
// straddle two month rosters), each reading
// GET /api/schedule/rosters/[id]/compare for that period.
//
// Four states that must never be confused: loading, an ERROR, a roster with
// no snapshot (published before snapshots began, or not saved at the time),
// and a real comparison. Only the last can say "Every shift is as it was
// published". "No arrival recorded" is advisory and worded that way.

import { useEffect, useState } from 'react'
import { Loading, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { readJson } from './useScheduleData'
import {
  COMPARE_CHANGE_LABELS, ARRIVAL_CAVEAT,
  dayLabel, periodLabel, publishedLabel, windowLabel,
  totalsSentence, changeCountsSentence, arrivalSentence,
  compareRowSummary, arrivalLabel, blockChangeNotes,
  missingSnapshotMessage, publishOptionLabel, visibleCompareBlocks,
} from '@/lib/roster-compare-format'

export const MAX_COMPARE_ROSTERS = 4

const CHANGE_TONE = { unchanged: 'neutral', moved: 'apricot', added: 'mint', removed: 'rose' }

export default function RosterCompareSection({ rosterIds, from, to }) {
  const [showUnchanged, setShowUnchanged] = useState(false)
  const all = rosterIds || []
  const ids = all.slice(0, MAX_COMPARE_ROSTERS)

  if (ids.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-un1t-subtle">
        Nothing in this period is on a published roster, so there is nothing to compare.
      </p>
    )
  }

  return (
    <div data-testid="roster-compare-section">
      <p className="mb-2 text-sm text-un1t-subtle">
        What was published, against who is rostered now and who arrived. Nothing here alerts anyone.
      </p>
      <label className="mb-3 inline-flex min-h-[44px] items-center gap-2 text-sm text-un1t-text md:min-h-[32px]">
        <input
          type="checkbox"
          checked={showUnchanged}
          onChange={(e) => setShowUnchanged(e.target.checked)}
          className="h-4 w-4 accent-un1t-accent"
        />
        Show unchanged shifts
      </label>
      <div className="space-y-6">
        {ids.map((id) => (
          <RosterCompareOne key={id} rosterId={id} from={from} to={to} showUnchanged={showUnchanged} />
        ))}
      </div>
      {all.length > ids.length && (
        <p className="mt-2 text-sm text-un1t-subtle">
          Showing the first {ids.length} of {all.length} rosters in this period. Pick a shorter period to see the rest.
        </p>
      )}
    </div>
  )
}

function RosterCompareOne({ rosterId, from, to, showUnchanged }) {
  const [against, setAgainst] = useState(null)
  // Starts in `loading`, so the effect never sets state synchronously.
  const [state, setState] = useState({ loading: true, error: null, data: null })

  useEffect(() => {
    // Effect-scoped generation guard: an answer for a baseline or period that
    // is no longer the one asked for writes nothing.
    let cancelled = false
    async function load() {
      try {
        const qs = new URLSearchParams({ from, to })
        if (against) qs.set('against', against)
        const body = await readJson(`/api/schedule/rosters/${rosterId}/compare?${qs.toString()}`)
        if (cancelled) return
        setState({ loading: false, error: null, data: body.data || null })
      } catch (e) {
        if (cancelled) return
        const message = e instanceof TypeError || !e?.message
          ? 'Network error, could not load the comparison.'
          : e.message
        setState((s) => ({ loading: false, error: message, data: s.data }))
      }
    }
    load()
    return () => { cancelled = true }
  }, [rosterId, from, to, against])

  // The previous answer stays on screen while the new one loads, so the select
  // the manager just used keeps its focus.
  function chooseBaseline(snapshotId) {
    setState((s) => ({ ...s, loading: true, error: null }))
    setAgainst(snapshotId || null)
  }

  const { loading, error, data } = state
  const headingId = `roster-compare-${rosterId}`
  return (
    <section
      aria-labelledby={headingId}
      data-testid="roster-compare"
      className="border-t border-un1t-border pt-3"
    >
      <h3 id={headingId} className="text-base font-semibold text-un1t-text">
        {data?.roster ? `Roster ${periodLabel(data.roster.period_start, data.roster.period_end)}` : 'Roster'}
      </h3>
      {loading && !data && <Loading inline className="py-3" label="Loading the comparison…" />}
      {loading && data && <div className="text-xs text-un1t-subtle" aria-live="polite">Updating…</div>}
      {!loading && error && (
        <div role="alert" className="mt-2 rounded-xl bg-tone-rose px-4 py-3 text-sm text-tone-rose-ink">
          {error}
        </div>
      )}
      {!error && data && (
        <CompareBody data={data} rosterId={rosterId} showUnchanged={showUnchanged} onChooseBaseline={chooseBaseline} />
      )}
    </section>
  )
}

function CompareBody({ data, rosterId, showUnchanged, onChooseBaseline }) {
  if (!data.baseline) {
    return (
      <p data-testid="roster-compare-missing" className="mt-2 text-sm text-un1t-subtle">
        {missingSnapshotMessage(data)}
      </p>
    )
  }
  // Review 3 — a baseline whose dates miss the period on screen has no
  // window and no totals. It is named (and another publish can be chosen),
  // but nothing below the chooser may render: an empty list here would read
  // "Every shift is as it was published", which nobody checked.
  const comparable = Boolean(data.window && data.totals && !data.missing_reason)
  const t = data.totals
  const shown = comparable ? visibleCompareBlocks(data.blocks, showUnchanged) : []
  const arrival = comparable ? arrivalSentence(t) : null
  const selectId = `roster-compare-against-${rosterId}`
  return (
    <div className="mt-1">
      <div className="text-sm text-un1t-subtle">
        Compared with the publish of {publishedLabel(data.baseline.published_at, data.timezone)}
        {data.baseline.published_by_name ? ` by ${data.baseline.published_by_name}` : ''}
      </div>
      {(data.publishes || []).length > 1 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={selectId} className="text-un1t-subtle">Compare with</label>
          <select
            id={selectId}
            value={data.baseline.snapshot_id}
            onChange={(e) => onChooseBaseline(e.target.value)}
            className={`max-w-full ${INPUT}`}
          >
            {data.publishes.map((p) => (
              <option key={p.snapshot_id} value={p.snapshot_id}>{publishOptionLabel(p, rosterId, data.timezone)}</option>
            ))}
          </select>
        </div>
      )}
      {!comparable ? (
        <p data-testid="roster-compare-missing" className="mt-2 text-sm text-un1t-subtle">
          {missingSnapshotMessage(data)}
        </p>
      ) : (
        <>
          <div data-testid="roster-compare-totals" className="mt-2 text-sm font-semibold text-un1t-text">{totalsSentence(t)}</div>
          <div className="text-sm text-un1t-subtle">{changeCountsSentence(t)}</div>
          {arrival && <div className="mt-1 text-sm text-un1t-subtle">{arrival}. {ARRIVAL_CAVEAT}</div>}

          {shown.length === 0 ? (
            <p className="mt-3 text-sm text-un1t-subtle">
              {showUnchanged ? 'No shifts in this period.' : 'Every shift is as it was published.'}
            </p>
          ) : (
            <ul data-testid="roster-compare-list" className="mt-3 divide-y divide-un1t-border">
              {shown.map((b) => (
                <li key={b.slot} className="py-2">
                  <div className="text-sm text-un1t-text">
                    {dayLabel(b.date)} · {windowLabel(b.current || b.published)} · {b.template_name || 'Shift'}
                  </div>
                  {blockChangeNotes(b).map((note) => (
                    <div key={note} className="text-xs font-medium text-tone-apricot-ink">{note}</div>
                  ))}
                  {b.coaches.length > 0 && (
                    <ul className="mt-1 space-y-1">
                      {b.coaches.map((r) => {
                        const arrivalText = arrivalLabel(r)
                        return (
                          <li
                            key={r.profile_id}
                            data-testid="roster-compare-coach"
                            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                          >
                            <span className="text-un1t-text">{r.name || 'Name unavailable'}</span>
                            <span className="text-un1t-subtle">{compareRowSummary(r)}</span>
                            <Tag tone={CHANGE_TONE[r.change]}>{COMPARE_CHANGE_LABELS[r.change]}</Tag>
                            {arrivalText && (
                              <Tag tone={r.no_show_candidate ? 'apricot' : 'mint'}>{arrivalText}</Tag>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
