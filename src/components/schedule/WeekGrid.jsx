'use client'

import { CalendarX, Plus } from 'lucide-react'
import { indexByDate } from '@/lib/bank-holidays'
import { addDays, formatDate } from '@/lib/roster'
import { futureBlockStaffing } from '@/lib/roster-staffing'
import { dayHeaderStatus, dayLeaveBars, dayUnavailableBars, shiftCardModel } from '@/lib/roster-card-model'
import DayHeader from './DayHeader'
import DayStrip from './DayStrip'
import ShiftCard from './ShiftCard'
import { DAY_LABELS } from './rota-days'
import { FOCUS, HATCHED } from './rota-styles'
import { TIME_OFF_CONFIG, TIME_OFF_FALLBACK } from './rota-time-off'

// Roster v2: one card per BLOCK. Each card is a
// schedule/ShiftCard. Click opens the block-detail dialog.
// ROSTER-FIX.6b — a floor, like the month grid's; a week card carries a
// template name, a time range and a coach list, none of which survive
// a 50px column.
// ROSTERLOOK.1 — 980px, not the month grid's 840: at 840 a card is 99px
// and the longest real one-line range ("10:45am–12pm", 95px of text)
// spilled over its border. 980 gives about 116px. The grid scrolls
// inside its own container, so a wider floor costs the page nothing.
// ROSTERLOOK.1 — `relative` makes THIS scroller the containing block for
// every absolutely-positioned descendant (each sr-only span is one).
// Without it they are not clipped by the scroller and stretch the
// DOCUMENT sideways on a phone. Browser check, at 390 wide:
// document.documentElement.scrollWidth <= document.documentElement.clientWidth
//
// THREE ROWS: the day headings, the shifts with no coach, then each day's
// shifts. The headings stay on screen: against the page from xl (nothing needs
// sideways scrolling there), against this scroller below it. A phone shows one
// day, chosen on the strip; the other days are only hidden by width.
export default function WeekGrid({
  weekStart, blocks, blocksByDay, timeOff, availability, staff, holidays, viewMode, userId, isManager, todayStr,
  selectMode, selectedBlockIds, onActivateBlock, onAddSlot, onOpenDayOverview, phoneDay, onPhoneDay,
  rosterMissing = false,
}) {
  const holidayByDate = indexByDate(holidays)
  // Only worth saying shift by shift while the week is part published: the
  // toolbar's chip answers for a week that is all one or the other.
  const isPublished = (b) => b.rosters?.status === 'published'
  const partPublished = isManager && blocks.some(isPublished) && blocks.some((b) => !isPublished(b))

  const days = DAY_LABELS.map((label, i) => {
    const date = addDays(weekStart, i)
    const dateStr = formatDate(date)
    const cards = blocksByDay[i].map((block) => ({
      block,
      model: shiftCardModel(block, block.shift_assignments, futureBlockStaffing(block, todayStr), { isManager, viewerId: userId }),
    }))
    return {
      label,
      date: dateStr,
      dayNumber: date.getDate(),
      isToday: formatDate(new Date()) === dateStr,
      holiday: holidayByDate.get(dateStr),
      // ROSTER-FIX.6b-7 — "Monday 4 May", so a block card's button
      // names its own day. In a controls list every card would
      // otherwise read "Manage the 09:30 Morning shift", seven times.
      spoken: date.toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long' }),
      // ROSTERLOOK.1 — the Studio Overview strip, folded into the
      // header. The status is the STUDIO's day (all blocks, whatever
      // the My shifts filter shows), manager-only, and answers from the
      // same futureBlockStaffing the cards and the banner use.
      status: isManager
        ? dayHeaderStatus(blocks.filter((b) => b.block_date === dateStr), { todayIso: todayStr })
        : null,
      // The model only says 'empty' to a manager, about a shift still to come.
      uncovered: cards.filter((c) => c.model.status?.kind === 'empty'),
      covered: cards.filter((c) => c.model.status?.kind !== 'empty'),
      cardCount: cards.length,
    }
  })
  const anyUncovered = days.some((d) => d.uncovered.length > 0)
  const onPhone = (day) => (day.date === phoneDay ? '' : 'max-md:hidden')

  // ROSTERLOOK.1 — one ShiftCard per block. WHAT the card says is
  // shiftCardModel's decision (pure, tested in
  // src/lib/roster-card-model.test.js), including the coach boundary: for a
  // non-manager the model carries no staffing status, and it reads max_coaches
  // for nobody.
  const renderCard = (day, { block, model }) => {
    const isMine = model.coaches.some((c) => c.isMe)
    return (
      <ShiftCard
        key={block.id}
        model={model}
        dayLabel={day.spoken}
        isMine={isMine}
        unpublished={partPublished && !isPublished(block)}
        showHint={isManager || isMine}
        selectMode={selectMode}
        isSelected={selectedBlockIds.has(block.id)}
        onActivate={() => onActivateBlock(block)}
      />
    )
  }

  return (
    <>
    <DayStrip days={days} selected={phoneDay} onSelect={onPhoneDay} />
    <div className="relative overflow-x-auto max-md:overflow-visible md:max-xl:max-h-[calc(100dvh-6rem)] xl:overflow-visible">
    <div className="md:min-w-[980px]">
      <div className="sticky top-0 z-10 grid gap-x-2 bg-un1t-bg md:grid-cols-7">
        {days.map((day) => (
          <div key={day.date} className={onPhone(day)}>
            <DayHeader
              label={day.label}
              dayNumber={day.dayNumber}
              fullDate={day.spoken}
              isToday={day.isToday}
              holiday={day.holiday}
              status={day.status}
              onOpen={isManager && onOpenDayOverview ? (el) => onOpenDayOverview(day.date, el) : undefined}
            />
          </div>
        ))}
      </div>

      {anyUncovered && (
        <section aria-label="Shifts with no coach" data-testid="uncovered-row" className={`border-b border-un1t-border pb-2 pt-1.5 ${days.some((d) => d.uncovered.length > 0 && d.date === phoneDay) ? '' : 'max-md:hidden'}`}>
          <h3 className="mb-1.5 text-sm font-semibold text-tone-rose-ink">No coach yet</h3>
          <div className="grid gap-x-2 md:grid-cols-7">
            {days.map((day) => (
              <div key={day.date} role="group" aria-label={day.spoken} className={`space-y-1.5 ${onPhone(day)}`}>
                {day.uncovered.map((c) => renderCard(day, c))}
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-x-2 md:grid-cols-7">
        {days.map((day) => (
          <div key={day.date} role="group" aria-label={day.spoken} className={`min-h-[160px] space-y-1.5 py-2 ${onPhone(day)}`}>
            {/* Time-off bars. ROSTERLOOK.1 — one per PERSON per day
                (two overlapping requests drew the same bar twice), and
                "Firstname · Type" so it fits the column; the full name
                and the date range are in the title. WHO is shown is
                still this filter's decision, unchanged: dayLeaveBars
                only dedupes what it is handed. */}
            {dayLeaveBars(
              timeOff.filter(t => viewMode === 'all' || t.profile_id === userId),
              day.date,
            ).map(bar => {
              const Icon = (TIME_OFF_CONFIG[bar.type] || TIME_OFF_FALLBACK).icon
              return (
                <div
                  key={`to-${bar.id}`}
                  data-testid="leave-bar"
                  title={bar.title}
                  className="flex items-start gap-1.5 rounded-lg bg-tone-plum px-1.5 py-1.5 text-xs font-medium text-tone-plum-ink"
                >
                  <Icon size={14} className="mt-px shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{bar.text}</span>
                </div>
              )
            })}

            {/* AVAIL.1 — who has said they cannot work that day.
                Manager and "All" only (a coach is never shown other
                coaches' availability); a person with a leave bar
                today is not drawn twice. Advisory: nothing here
                blocks an assignment. The words are
                dayUnavailableBars' (pure, tested). */}
            {isManager && viewMode === 'all' && dayUnavailableBars(
              availability,
              day.date,
              staff,
              // Weekly rules from today on only: on a past week they
              // would claim an unavailability nobody declared then.
              { skipProfileIds: dayLeaveBars(timeOff, day.date).map((b) => b.profileId), todayIso: todayStr },
            ).map((bar) => (
              <div
                key={bar.id}
                data-testid="unavailable-bar"
                title={bar.title}
                // Dashed and hatched, not filled: an absence must not read
                // as a shift.
                className={`flex items-start gap-1.5 rounded-lg px-1.5 py-1.5 text-xs font-medium ${HATCHED}`}
              >
                <CalendarX size={14} className="mt-px shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{bar.text}</span>
              </div>
            ))}

            {(rosterMissing || (day.cardCount === 0 && timeOff.filter(t => t.start_date <= day.date && t.end_date >= day.date).length === 0)) && (
              <div className="py-6 text-center text-sm text-un1t-subtle">{rosterMissing ? 'Shifts not loaded' : 'No shifts'}</div>
            )}

            {day.covered.map((c) => renderCard(day, c))}

            {/* Add ad-hoc block button (manager only) */}
            {isManager && (
              <button
                type="button"
                onClick={() => onAddSlot(day.date)}
                className={`flex min-h-[36px] w-full items-center justify-center gap-1 rounded-lg border border-dashed border-un1t-border text-xs text-un1t-subtle transition-colors hover:border-un1t-accent hover:text-un1t-text max-md:min-h-[44px] max-md:text-sm ${FOCUS}`}
              >
                <Plus size={14} aria-hidden="true" /> Add slot
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
    </div>
    </>
  )
}
