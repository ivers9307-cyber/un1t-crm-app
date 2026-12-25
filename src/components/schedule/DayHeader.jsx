// src/components/schedule/DayHeader.jsx
'use client'

// ROSTERLOOK.1 — a week-view day header that also carries the day's staffing
// status and, for a manager, opens the Studio Overview for that day.
//
// This is where the Studio Overview strip went. The strip was a second row of
// seven tiles saying, in colliding capitals and an unexplained "4/1", roughly
// what the column under it already showed. The header says it with a dot and
// "1 short", and the full breakdown (events, bookable types, who is on leave,
// the undermanned shifts) is one click away in the SAME dialog the strip
// opened.
//
// A coach gets the plain header: `status` is null and there is no `onOpen`,
// because both the staffing status and the overview are manager surfaces.
//
// FOCUS. On click the button focuses ITSELF and hands its element to `onOpen`.
// Safari does not focus a button on click, and the Modal primitive returns
// focus to whatever document.activeElement was when it opened; without this a
// Safari operator closing the overview would land on the previously focused
// control (or the page), not on the day they opened. The element is also the
// caller's restoreFocusRef fallback.
//
// Children are <span>s, not <div>s: a <button> may only hold phrasing content.

import { FOCUS } from './rota-styles'
import StatusDot from './StatusDot'

export default function DayHeader({ label, dayNumber, fullDate, isToday, holiday, status, onOpen }) {
  // `relative`: anchors any sr-only descendant to this header (see StatusDot).
  const cls = `relative block h-full w-full border-b-2 bg-un1t-bg px-1 py-2 text-left text-sm text-un1t-subtle ${isToday ? 'border-un1t-accent' : 'border-un1t-border'}`

  const body = (
    <>
      <span className="flex items-baseline gap-1.5">
        <span className={isToday ? 'font-semibold text-un1t-text' : ''}>{label}</span>
        <span className={`text-lg font-bold tabular-nums ${isToday ? 'rounded-full bg-un1t-accent px-2 text-white' : 'text-un1t-text'}`}>{dayNumber}</span>
      </span>
      {holiday && (
        <span className="mt-0.5 block truncate text-xs font-medium text-tone-apricot-ink">
          {holiday.source === 'national' ? '🇮🇪 ' : ''}{holiday.name}
        </span>
      )}
      {status && status.tone !== 'none' && (
        <span className="-ml-1.5 mt-0.5 flex">
          <StatusDot status={status} />
        </span>
      )}
    </>
  )

  if (!onOpen) {
    return <div data-testid="day-header" className={cls} title={holiday?.name || undefined}>{body}</div>
  }
  return (
    <button
      type="button"
      data-testid="day-header"
      onClick={(e) => {
        e.currentTarget.focus()
        onOpen(e.currentTarget)
      }}
      aria-label={[fullDate, holiday?.name, status?.srLabel, 'Open studio overview'].filter(Boolean).join('. ')}
      title={holiday?.name || 'Open studio overview'}
      className={`${cls} cursor-pointer hover:bg-un1t-surface ${FOCUS}`}
    >
      {body}
    </button>
  )
}
