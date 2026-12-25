// src/components/schedule/MonthCell.jsx
'use client'

// ROSTERLOOK.1 — one day in the month grid.
//
// Was: "5:45am 2/10" three times and "+4 more", nobody named, under two
// badges ("!1", "↓1") that only made sense if you already knew. Now each line
// is a time and first names ("5:45 Alex, Blake"; monthCellLines decides
// the words), an unstaffed or short line takes the status colour, and the
// day's status is the SAME StatusDot the week headers use, with its sentence
// as a title and as visually hidden text.
//
// Lines are plain text: the template colour is no longer a tint here either.
// On a phone the lines are left out; the week they open names everyone.
//
// The cell is ONE <button> that drills into that week, so nothing interactive
// may be nested in it. "+N more" is therefore text: the drill-down is the
// expander, as it always was.
// For the same reason every child is a <span> (block where it needs to be):
// a <button> may only hold phrasing content.

import { CalendarOff, Flag } from 'lucide-react'
import { FOCUS } from './rota-styles'
import StatusDot from './StatusDot'

const LINE_TONE = {
  ok: 'text-un1t-text',
  quiet: 'text-un1t-subtle',
  short: 'rounded bg-tone-apricot px-1 font-medium text-tone-apricot-ink',
  empty: 'rounded border border-dashed border-tone-rose-ink bg-tone-rose px-1 font-medium text-tone-rose-ink',
}

export default function MonthCell({ dayNumber, inFocusedMonth, isToday, holiday, lines, more, status, assignmentCount, timeOffEntry, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`relative flex min-h-[72px] min-w-0 flex-col items-stretch justify-start rounded-lg border p-1 text-left transition-colors hover:border-un1t-accent md:min-h-[96px] md:p-2 ${FOCUS} ${
        inFocusedMonth ? 'border-un1t-border bg-un1t-bg' : 'border-transparent bg-un1t-surface'
      } ${isToday ? 'ring-1 ring-un1t-accent' : ''}`}
    >
      <span className="mb-1 flex flex-wrap items-center justify-between gap-1">
        <span className={`text-sm font-semibold tabular-nums ${isToday ? 'rounded-full bg-un1t-accent px-1.5 text-white' : inFocusedMonth ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
          {dayNumber}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-1 max-md:[&_[data-visible-label]]:hidden max-md:[&_[data-testid=status-dot]]:px-0">
          <StatusDot status={status} compact />
          {assignmentCount > 0 && (
            <span
              data-testid="month-assignment-count"
              className="relative rounded bg-un1t-control px-1.5 py-0.5 text-xs text-un1t-subtle"
              title={`${assignmentCount} coach assignment${assignmentCount === 1 ? '' : 's'}`}
            >
              {assignmentCount}
              <span className="sr-only"> coach assignment{assignmentCount === 1 ? '' : 's'}</span>
            </span>
          )}
        </span>
      </span>
      {(holiday || timeOffEntry) && (
        <span className="flex gap-1 md:hidden">
          {holiday && <Flag size={13} role="img" aria-label={holiday.name} className="text-tone-apricot-ink" />}
          {timeOffEntry && <CalendarOff size={13} role="img" aria-label={timeOffEntry.text} className="text-tone-plum-ink" />}
        </span>
      )}
      {holiday && (
        <span className="mb-1 hidden truncate text-xs font-medium text-tone-apricot-ink md:block" title={holiday.name}>
          {holiday.name}
        </span>
      )}
      <span className="hidden space-y-0.5 md:block">
        {lines.map((line) => (
          <span
            key={line.id}
            data-testid="month-line"
            data-tone={line.tone}
            title={line.title}
            className={`block truncate text-xs ${LINE_TONE[line.tone] || LINE_TONE.ok}`}
          >
            {line.text}
          </span>
        ))}
        {more > 0 && <span className="block text-xs text-un1t-subtle">+{more} more</span>}
        {timeOffEntry && (
          <span className="block truncate rounded bg-tone-plum px-1 text-xs font-medium text-tone-plum-ink">
            {timeOffEntry.text}
          </span>
        )}
      </span>
    </button>
  )
}
