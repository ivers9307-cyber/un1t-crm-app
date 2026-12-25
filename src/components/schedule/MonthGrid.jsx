'use client'

import { indexByDate } from '@/lib/bank-holidays'
import { addDays, formatDate, liveAssignments } from '@/lib/roster'
import { dayHeaderStatus, monthCellLines } from '@/lib/roster-card-model'
import MonthCell from './MonthCell'
import { DAY_LABELS } from './rota-days'
import { TIME_OFF_CONFIG, TIME_OFF_FALLBACK } from './rota-time-off'

// Renders a 6x7 grid; each cell is a schedule/MonthCell: the date,
// the day's staffing status, and up to three lines of time + coach
// first names. Clicking drills into the week view.
// ROSTER-FIX.6b — seven columns with no breakpoint. On a 390px phone
// each day cell was ~50px wide and every block label inside it was an
// ellipsis. The grid keeps its seven columns and gets a floor instead;
// the page scrolls the calendar sideways rather than crushing it.
// Header row and cells share ONE scroller so the weekday labels stay
// over their own columns.
// ROSTERLOOK.1 — `relative` makes THIS scroller the containing block for
// every absolutely-positioned descendant (each sr-only span is one).
// Without it they are not clipped by the scroller and stretch the
// DOCUMENT sideways on a phone. Browser check, at 390 wide:
// document.documentElement.scrollWidth <= document.documentElement.clientWidth
// The floor is for a screen from md: a phone's cell keeps the date, the count
// and what is wrong, and its tap opens the day.
export default function MonthGrid({ gridStart, monthStart, blocks, timeOff, holidays, viewMode, userId, isManager, todayStr, onOpenWeek, rosterMissing = false }) {
  return (
    <div className="relative overflow-x-auto">
      {rosterMissing && <p className="mb-2 text-sm font-medium text-tone-rose-ink">The shifts for this month are not loaded, so the days below are not empty days.</p>}
      <div className="md:min-w-[840px]">
      <div className="mb-1 grid grid-cols-7 gap-1 md:gap-1.5">
        {DAY_LABELS.map(label => (
          <div key={label} className="py-1 text-center text-sm font-medium text-un1t-subtle">
            {label}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 md:gap-1.5">
        {(() => {
          const holidayByDate = indexByDate(holidays)
          const focusedMonth = monthStart.getMonth()
          const cells = []
          for (let i = 0; i < 42; i++) {
            const date = addDays(gridStart, i)
            const dateStr = formatDate(date)
            const dayBlocks = blocks.filter(b => b.block_date === dateStr)
            const visibleBlocks = viewMode === 'all'
              ? dayBlocks
              : dayBlocks.filter(b => liveAssignments(b.shift_assignments).some(a => a.profile_id === userId))
            const dayTimeOff = timeOff.filter(t => t.start_date <= dateStr && t.end_date >= dateStr)
            const inFocusedMonth = date.getMonth() === focusedMonth
            const isToday = dateStr === todayStr
            const holiday = holidayByDate.get(dateStr)
            const totalAssignmentCount = visibleBlocks.reduce((sum, b) => sum + liveAssignments(b.shift_assignments).length, 0)
            // ROSTERLOOK.1 — the lines name the coaches (monthCellLines),
            // and the day's status is the week headers' status, from the
            // same function. Manager-only, as "!1" / "↓1" were
            // (ROSTER-FIX.2: a coach gets no staffing cues). Like those
            // badges it answers for the VISIBLE blocks, so it agrees with
            // the lines under it.
            const { lines, more } = monthCellLines(visibleBlocks, { todayIso: todayStr, isManager })
            const firstTimeOff = dayTimeOff[0]
            const timeOffConf = firstTimeOff ? (TIME_OFF_CONFIG[firstTimeOff.type] || TIME_OFF_FALLBACK) : null

            cells.push(
              <MonthCell
                key={dateStr}
                dayNumber={date.getDate()}
                inFocusedMonth={inFocusedMonth}
                isToday={isToday}
                holiday={holiday}
                lines={lines}
                more={more}
                status={isManager ? dayHeaderStatus(visibleBlocks, { todayIso: todayStr }) : null}
                assignmentCount={totalAssignmentCount}
                timeOffEntry={firstTimeOff
                  ? { text: `${firstTimeOff.profiles?.full_name?.split(' ')[0]} ${timeOffConf.label}` }
                  : null}
                onOpen={() => onOpenWeek(date)}
              />
            )
          }
          return cells
        })()}
      </div>
      </div>
    </div>
  )
}
