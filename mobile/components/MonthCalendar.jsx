// Pure-JS tappable month range picker — NO native module, so it ships
// over-the-air (the +/- date stepper it replaces was a bad UX for dates
// far out; tapping a month header jumps there in one go).
//
// Controlled component: the SELECTED range comes from props
// (startDate/endDate, ISO YYYY-MM-DD); only the VISIBLE month anchor is
// internal state. onChange({ start, end }) fires ISO strings — a single-day
// leave is start === end.
//
// The 7-col grid is built by reusing shared/roster-month.js (the same
// matrix the Today dashboard month view uses) so day/week/in-month/past
// logic can't drift. We pass [] for shifts — we only need the day cells.
// Mobile cannot use the web `@shared` bundler alias (Metro doesn't read
// jsconfig) — it consumes the same file via the `shared` package import.

import { useState } from 'react'
import { View, Pressable } from 'react-native'
import { Text } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { monthBounds, buildMonthMatrix } from 'shared/roster-month'
import { calendarTap } from '../lib/month-calendar'
import { colors } from '../lib/colors'

const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

// "Mon 5 May 2026" — anchor on midday local so the label can't slip a day.
function pretty(iso) {
  if (!iso) return '—'
  return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  })
}

// "May 2026" header.
function monthLabel(iso) {
  return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, {
    month: 'long', year: 'numeric',
  })
}

// First day of the month N months away from the anchor's month.
function shiftMonth(anchorIso, delta) {
  const d = new Date(anchorIso + 'T12:00:00')
  const next = new Date(d.getFullYear(), d.getMonth() + delta, 1, 12)
  const y = next.getFullYear()
  const m = String(next.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}-01`
}

export default function MonthCalendar({ startDate, endDate, minDate, maxDate, onChange, initialMonth, single }) {
  // Visible month anchors on the current selection start, else today.
  // `initialMonth` (optional, any ISO day in it) overrides that: AVAIL.2's
  // started entry has a start in the past and opens on its last day's month.
  const todayIso = (() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()
  const [anchor, setAnchor] = useState(initialMonth || startDate || minDate || todayIso)

  const { monthStartIso, monthEndIso } = monthBounds(anchor)
  const weeks = buildMonthMatrix(monthStartIso, monthEndIso, [], todayIso)

  // Don't allow paging to a month entirely before minDate's month.
  const canGoPrev = !minDate || monthStartIso > minDate

  // maxDate (optional, inclusive) is the mirror of minDate: later days are
  // disabled and paging stops at its month. Existing users pass none.
  const canGoNext = !maxDate || shiftMonth(anchor, 1) <= maxDate

  function goPrev() {
    if (!canGoPrev) return
    setAnchor(shiftMonth(anchor, -1))
  }
  function goNext() {
    if (!canGoNext) return
    setAnchor(shiftMonth(anchor, 1))
  }

  function tap(iso) {
    // Disabled days never reach here (Pressable disabled), but the rule
    // guards anyway (lib/month-calendar.js, tested there).
    const next = calendarTap({ startDate, endDate, minDate, maxDate }, iso)
    if (next) onChange(next)
  }

  function cellState(iso, inMonth) {
    const disabled = !inMonth || (minDate && iso < minDate) || (maxDate && iso > maxDate)
    const isStart = startDate && iso === startDate
    const isEnd = endDate && iso === endDate
    const inRange =
      startDate && endDate && iso > startDate && iso < endDate
    return { disabled, isStart, isEnd, inRange, selected: isStart || isEnd }
  }

  return (
    <View className="bg-un1t-bg border border-un1t-border rounded-2xl overflow-hidden">
      {/* Month header — ‹  Month YYYY  › */}
      <View className="flex-row items-center justify-between px-1 py-1">
        <Pressable
          onPress={goPrev}
          disabled={!canGoPrev}
          className="w-[44px] h-[44px] items-center justify-center"
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          accessibilityState={{ disabled: !canGoPrev }}
        >
          <Ionicons
            name="chevron-back"
            size={22}
            color={canGoPrev ? colors.text : colors.border}
          />
        </Pressable>
        <Text className="flex-1 text-base font-semibold text-un1t-text text-center">
          {monthLabel(monthStartIso)}
        </Text>
        <Pressable
          onPress={goNext}
          disabled={!canGoNext}
          className="w-[44px] h-[44px] items-center justify-center"
          accessibilityRole="button"
          accessibilityLabel="Next month"
          accessibilityState={{ disabled: !canGoNext }}
        >
          <Ionicons name="chevron-forward" size={22} color={canGoNext ? colors.text : colors.border} />
        </Pressable>
      </View>

      {/* Weekday header (Mon-start) */}
      <View className="flex-row px-0.5">
        {WEEKDAY_LABELS.map((d, i) => (
          <View key={i} className="flex-1 items-center py-1">
            <Text className="text-[13px] font-medium text-un1t-subtle">{d}</Text>
          </View>
        ))}
      </View>

      {/* Day grid */}
      <View className="px-0.5 pb-2">
        {weeks.map((week, wIdx) => (
          <View key={wIdx} className="flex-row">
            {week.map(day => {
              const { disabled, inRange, selected } =
                cellState(day.iso, day.inMonth)
              return (
                <Pressable
                  key={day.iso}
                  onPress={() => tap(day.iso)}
                  disabled={disabled}
                  className="flex-1 min-h-[44px] items-center justify-center"
                  accessibilityRole="button"
                  accessibilityLabel={pretty(day.iso)}
                  accessibilityState={{ disabled: !!disabled, selected: !!(selected || inRange) }}
                >
                  <View
                    className={`w-10 h-10 items-center justify-center rounded-full ${
                      selected
                        ? 'bg-un1t-accent'
                        : inRange
                        ? 'bg-tone-mint'
                        : ''
                    }`}
                  >
                    <Text
                      maxFontSizeMultiplier={1.6}
                      className={`text-[15px] ${
                        selected
                          ? 'text-white font-semibold'
                          : !day.inMonth || disabled
                          ? 'text-un1t-disabled-text'
                          : inRange
                          ? 'text-tone-mint-ink font-medium'
                          : day.isToday
                          ? 'text-un1t-accent-hover font-semibold'
                          : 'text-un1t-text font-medium'
                      }`}
                    >
                      {day.dayNum}
                    </Text>
                  </View>
                </Pressable>
              )
            })}
          </View>
        ))}
      </View>

      {/* Footer — From … · To … */}
      <View className="px-4 py-3 border-t border-un1t-border">
        {single ? (
          // One date is being chosen (no range): just the chosen day, if any.
          <Text className="text-[15px] text-un1t-text font-medium">{startDate ? pretty(startDate) : 'Tap a day'}</Text>
        ) : (
          <Text className="text-[15px] text-un1t-subtle">
            From <Text className="text-un1t-text font-medium">{pretty(startDate)}</Text>
            {'  ·  '}
            To <Text className="text-un1t-text font-medium">{pretty(endDate || startDate)}</Text>
          </Text>
        )}
      </View>
    </View>
  )
}
