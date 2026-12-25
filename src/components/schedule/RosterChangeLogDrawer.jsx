// src/components/schedule/RosterChangeLogDrawer.jsx
'use client'

// CHANGELOG.1 — "Changes since publish". Opened from the schedule's Published
// chip. Reads GET /api/schedule/change-log for the period on screen and prints
// each edit as a sentence (src/lib/roster-change-format.js).
//
// Three states that must never be confused: loading, an ERROR, and a genuinely
// empty period. An error is rendered as an error; "No changes" is only ever
// said about a read that succeeded.
//
// SNAPSHOT.1 — and "Published vs now". When the period's shifts sit on at
// least one published roster (`rosterIds`, from the blocks the calendar
// already holds), a two-button switch shows RosterCompareSection instead of
// the change list. The comparison is read on first switch, so opening the
// dialog still reads exactly one thing.

import { useEffect, useState } from 'react'
import { Button, EmptyState, Loading, Modal, Tag } from '@/components/ui'
import {
  rosterChangeSentence, rosterChangeTold, rosterChangeByline, ROSTER_CHANGE_LOG_MAX_ROWS,
} from '@/lib/roster-change-format'
import { readJson } from './useScheduleData'
import RosterCompareSection from './RosterCompareSection'
import { SWITCH, switchButton, TOUCH } from './rota-styles'

// TZ.8a — `timeZone` is the studio's locations.timezone: "told 14:02" and
// the byline read on the studio's clock (null = DEFAULT_TZ).
export default function RosterChangeLogDrawer({ locationId, timeZone = null, periodStart, periodEnd, periodLabel, rosterIds = [], onClose, restoreFocusRef }) {
  // Starts in `loading`, so the effect below never sets state synchronously.
  const [state, setState] = useState({ loading: true, error: null, changes: [], truncated: false })
  // SNAPSHOT.1 — 'changes' | 'compare'.
  const [view, setView] = useState('changes')

  useEffect(() => {
    // The generation guard in its effect-scoped form: a response for a period
    // that is no longer the one on screen (or for a drawer that has closed)
    // writes nothing.
    let cancelled = false
    async function load() {
      try {
        // readJson is the schedule screen's one reader: it THROWS on anything
        // that is not a success, in words an operator can act on. A dead
        // session reads as signed out whether it arrives as a 401 or, as in
        // production, as a followed redirect to /login (200 + HTML); a 403
        // keeps the server's own sentence.
        const body = await readJson(`/api/schedule/change-log?location_id=${locationId}&from=${periodStart}&to=${periodEnd}`)
        if (cancelled) return
        setState({ loading: false, error: null, changes: body.data?.changes || [], truncated: Boolean(body.data?.truncated) })
      } catch (e) {
        if (cancelled) return
        // ROSTER-FIX.6a — fetch rejects with a TypeError when the connection
        // drops, and its message ("Failed to fetch") is not for an operator.
        // Everything readJson throws itself is a plain Error written for one.
        const message = e instanceof TypeError || !e?.message
          ? 'Network error, could not load the changes.'
          : e.message
        setState({ loading: false, error: message, changes: [], truncated: false })
      }
    }
    load()
    return () => { cancelled = true }
  }, [locationId, periodStart, periodEnd])

  const { loading, error, changes, truncated } = state
  const untold = changes.filter((c) => !c.notified_at).length
  const canCompare = (rosterIds || []).length > 0

  return (
    <Modal
      open
      onClose={onClose}
      title="Changes since publish"
      size="lg"
      restoreFocusRef={restoreFocusRef}
      footer={(
        <Button variant="secondary" className={TOUCH} onClick={onClose}>Close</Button>
      )}
    >
      <div>
        <div className="mb-3 text-sm text-un1t-subtle">{periodLabel}</div>

        {canCompare && (
          <div role="group" aria-label="Show" className={`mb-3 ${SWITCH}`}>
            <button type="button" aria-pressed={view === 'changes'} onClick={() => setView('changes')} className={switchButton(view === 'changes')}>
              Changes
            </button>
            <button type="button" aria-pressed={view === 'compare'} onClick={() => setView('compare')} className={switchButton(view === 'compare')}>
              Published vs now
            </button>
          </div>
        )}

        {view === 'compare' ? (
          <RosterCompareSection rosterIds={rosterIds} from={periodStart} to={periodEnd} />
        ) : (
          <>
            {loading && (
              <Loading label="Loading changes…" />
            )}

            {!loading && error && (
              <div role="alert" className="rounded-xl bg-tone-rose px-4 py-3 text-sm text-tone-rose-ink">
                {error}
              </div>
            )}

            {!loading && !error && changes.length === 0 && (
              <EmptyState
                padding="sm"
                title="No changes since this was published."
                description="Only edits to shifts on a published roster are recorded here. Edits to a week that is not published yet are part of its first publish."
              />
            )}

            {!loading && !error && changes.length > 0 && (
              <>
                <div data-testid="roster-change-summary" className="mb-2 text-sm text-un1t-subtle">
                  {changes.length} change{changes.length === 1 ? '' : 's'}
                  {untold > 0 && (
                    <span className="font-semibold text-tone-apricot-ink"> · {untold} not told yet. Publish again to tell them.</span>
                  )}
                </div>
                {/* A scrolling box with nothing focusable inside cannot be scrolled
                    from the keyboard, so the box itself takes focus and a name.

                    ONE scroller, not two. Modal's body scrolls too, and a fixed
                    60vh list inside it double-scrolled on a short viewport. The cap
                    is the viewport minus everything else the dialog stacks: 2rem
                    of backdrop padding, the header and footer bars (~3.1rem and
                    ~3.6rem), the body's 2rem of padding, and the period, summary
                    and cut-short lines above and below the list (~5rem). 17rem
                    leaves a little slack, so the body never needs its own scroll
                    while the list has room; min-h keeps a usable list on a very
                    short screen, where the body scrolling is the lesser evil.
                    SNAPSHOT.1 — the switch row adds ~2.5rem when it shows. */}
                <div
                  role="region"
                  aria-label="Changes, newest first"
                  tabIndex={0}
                  className={`${canCompare ? 'max-h-[calc(100vh-19.5rem)]' : 'max-h-[calc(100vh-17rem)]'} min-h-[6rem] overflow-y-auto rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-un1t-accent`}
                >
                  <ul data-testid="roster-change-list" className="divide-y divide-un1t-border">
                    {changes.map((c) => {
                    // null = stamped, but the stamp does not mean anybody was told
                    // (stampMeansTold): no chip, rather than a time nobody was told at.
                    const told = rosterChangeTold(c, timeZone)
                    return (
                      <li key={c.id} className="py-2">
                        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                          <span className="text-sm text-un1t-text">
                            {rosterChangeSentence(c)}
                            {c.shift_name ? <span className="text-un1t-subtle"> · {c.shift_name}</span> : null}
                          </span>
                          {told && (
                            <Tag data-testid="roster-change-told" tone={c.notified_at ? 'mint' : 'apricot'} className="shrink-0">{told}</Tag>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-un1t-subtle">{rosterChangeByline(c, timeZone)}</div>
                      </li>
                    )
                  })}
                  </ul>
                </div>
                {truncated && (
                  <p className="mt-2 text-sm text-un1t-subtle">Showing the most recent {ROSTER_CHANGE_LOG_MAX_ROWS.toLocaleString('en-IE')}. Pick a shorter period to see older ones.</p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
