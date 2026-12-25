'use client'

import { Tag } from '@/components/ui'
import { AlertTriangle, Check } from 'lucide-react'
import { staffingGapsHeadline, staffingGapsBreakdown } from '@/lib/roster-staffing'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
import { leaveClashesHeadline, leaveRangeLabel } from '@/lib/roster-publish-advisories'
import { hoursMinutesLabel, longWeeksHeadline, restGapsHeadline, untimedShiftsLabel, MIN_REST_HOURS, MAX_WEEK_HOURS, REST_BETWEEN_LABEL } from '@shared/working-time'
import { STUDIO_TRAVEL_MINUTES } from '@shared/studio-travel'

// ROSTERVIS.1 — the empty and below-minimum shifts in the period about to be
// published. `gaps` comes from projectPublishImpact; an older server that does
// not send it renders nothing rather than a false "all staffed".
export function PublishStaffingGaps({ gaps }) {
  if (!Array.isArray(gaps)) return null
  if (gaps.length === 0) {
    return (
      <div className="mb-3 flex items-center gap-1.5 text-sm text-tone-mint-ink" data-testid="publish-staffing-ok">
        <Check size={16} aria-hidden="true" /> Every upcoming shift in this period has its minimum coaches.
      </div>
    )
  }
  const empty = gaps.filter((g) => g.status === 'empty').length
  const short = gaps.length - empty
  return (
    <div
      data-testid="publish-staffing-gaps"
      className={`mb-3 rounded-xl px-4 py-3 text-sm ${empty > 0 ? 'bg-tone-rose' : 'bg-tone-apricot'}`}
    >
      <div className={`font-semibold ${empty > 0 ? 'text-tone-rose-ink' : 'text-tone-apricot-ink'}`}>
        {staffingGapsHeadline({ total: gaps.length }, 'in this period')}
      </div>
      <div className="text-sm text-un1t-text mt-0.5">
        {staffingGapsBreakdown({ empty, short })}. You can still publish.
      </div>
      <ul className="mt-2 max-h-40 overflow-y-auto space-y-1">
        {gaps.map((g) => {
          const day = new Date(`${g.block_date}T00:00:00`).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
          return (
            <li key={g.block_id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-un1t-text truncate">
                {day} · {formatTime(g.start_time)} {g.name}
              </span>
              <Tag tone={g.status === 'empty' ? 'rose' : 'apricot'} className="shrink-0 !bg-un1t-bg">
                {g.status === 'empty' ? 'No coach' : `${g.count} of ${g.min}`}
              </Tag>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// COPYLEAVE.1 — coaches rostered on approved leave, and double bookings, in
// the period about to be published. Both come from projectPublishImpact. An
// older server that sends neither renders nothing. Names and times only.
export function PublishRosterClashes({ leaveClashes, doubleBookings, crossLocationChecked }) {
  if (!Array.isArray(leaveClashes) || !Array.isArray(doubleBookings)) return null
  const unchecked = crossLocationChecked === false
  if (leaveClashes.length === 0 && doubleBookings.length === 0 && !unchecked) return null
  const dayOf = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
  // Same parse-local / format-local pattern as dayOf, without the weekday.
  const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })
  const slot = (s) => `${formatTime(s.start_time)}–${formatTime(s.end_time)} ${s.name}${s.location_name ? ` (${s.location_name})` : ''}`
  // CROSSGAP.1 — two shifts at once, and two classes at two studios too close
  // to get between, are listed apart (an older server sends no type: overlap).
  const tight = doubleBookings.filter((d) => d.type === 'travel')
  const overlaps = doubleBookings.filter((d) => d.type !== 'travel')
  return (
    <div
      data-testid="publish-roster-clashes"
      className="mb-3 rounded-xl bg-tone-apricot px-4 py-3 text-sm"
    >
      {leaveClashes.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-tone-apricot-ink">
            <AlertTriangle size={16} aria-hidden="true" />
            {leaveClashesHeadline(leaveClashes)}
          </div>
          <ul className="mt-1.5 max-h-32 overflow-y-auto space-y-1">
            {leaveClashes.map((c) => (
              <li key={`${c.block_id}|${c.profile_id}`} className="text-sm text-un1t-text">
                <span className="font-medium">{c.coach_name}</span> · {dayOf(c.block_date)} · {formatTime(c.start_time)} {c.name}
                <span className="text-un1t-subtle"> · {leaveRangeLabel(c.leave_start, c.leave_end, shortDay, c.leave_source)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {overlaps.length > 0 && (
        <div className={leaveClashes.length > 0 ? 'mt-3' : ''}>
          <div className="flex items-center gap-1.5 font-semibold text-tone-apricot-ink">
            <AlertTriangle size={16} aria-hidden="true" />
            {overlaps.length} double booking{overlaps.length === 1 ? '' : 's'}
          </div>
          <ul className="mt-1.5 max-h-32 overflow-y-auto space-y-1">
            {overlaps.map((d) => (
              <li key={`${d.profile_id}|${d.first.block_id}|${d.second.block_id}`} className="text-sm text-un1t-text">
                <span className="font-medium">{d.coach_name}</span> · {dayOf(d.block_date)} · {slot(d.first)} and {slot(d.second)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {tight.length > 0 && (
        <div className={leaveClashes.length > 0 || overlaps.length > 0 ? 'mt-3' : ''}>
          <div className="flex items-center gap-1.5 font-semibold text-tone-apricot-ink">
            <AlertTriangle size={16} aria-hidden="true" />
            {tight.length} tight turnaround{tight.length === 1 ? '' : 's'} between studios
          </div>
          <ul className="mt-1.5 max-h-32 overflow-y-auto space-y-1">
            {tight.map((d) => (
              <li key={`${d.profile_id}|${d.first.block_id}|${d.second.block_id}`} className="text-sm text-un1t-text">
                <span className="font-medium">{d.coach_name}</span> · {dayOf(d.block_date)} · {slot(d.first)} and {slot(d.second)}
                <span className="text-un1t-subtle"> · {d.gap_minutes} min between, under the {STUDIO_TRAVEL_MINUTES} min to travel</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {unchecked && (
        <div className="text-sm text-un1t-text mt-2">Some clash checks could not be completed.</div>
      )}
      <div className="text-sm text-un1t-text mt-2">You can still publish.</div>
    </div>
  )
}

// WORKTIME.1 — from projectPublishImpact's `workingTime`. An older server that
// sends none renders nothing; `checked: false` says the check is incomplete
// instead of implying an all-clear. Names, dates, times and hours only.
export function PublishWorkingTime({ workingTime }) {
  if (!workingTime || !Array.isArray(workingTime.restGaps) || !Array.isArray(workingTime.longWeeks)) return null
  const { restGaps, longWeeks } = workingTime
  const unchecked = workingTime.checked === false
  // Shifts with no usable times were not counted: the check is partial.
  const untimed = Number(workingTime.untimed) > 0 ? Number(workingTime.untimed) : 0
  if (restGaps.length === 0 && longWeeks.length === 0 && !unchecked && untimed === 0) return null
  const dayOf = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
  const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })
  const where = (s) => (s.location_name ? ` (${s.location_name})` : '')
  return (
    <div
      data-testid="publish-working-time"
      className="mb-3 rounded-xl bg-tone-apricot px-4 py-3 text-sm"
    >
      {longWeeks.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-tone-apricot-ink">
            <AlertTriangle size={16} aria-hidden="true" />
            {longWeeksHeadline(longWeeks)}
          </div>
          <ul className="mt-1.5 max-h-32 overflow-y-auto space-y-1">
            {longWeeks.map((w) => (
              <li key={`${w.profile_id}|${w.week_start}`} className="text-sm text-un1t-text">
                <span className="font-medium">{w.coach_name}</span> · week of {shortDay(w.week_start)} · {hoursMinutesLabel(w.minutes)} rostered
                {w.studio_count > 1 && <span className="text-un1t-subtle">, across {w.studio_count} studios</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {restGaps.length > 0 && (
        <div className={longWeeks.length > 0 ? 'mt-3' : ''}>
          <div className="flex items-center gap-1.5 font-semibold text-tone-apricot-ink">
            <AlertTriangle size={16} aria-hidden="true" />
            {restGapsHeadline(restGaps)}
          </div>
          <ul className="mt-1.5 max-h-32 overflow-y-auto space-y-1">
            {restGaps.map((g) => (
              <li key={`${g.profile_id}|${g.before.block_id}|${g.after.block_id}`} className="text-sm text-un1t-text">
                <span className="font-medium">{g.coach_name}</span> · {dayOf(g.before.date)} ends {formatTime(g.before.end)}{where(g.before)}, {dayOf(g.after.date)} starts {formatTime(g.after.start)}{where(g.after)}
                <span className="text-un1t-subtle"> · {hoursMinutesLabel(g.rest_minutes)} rest</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {unchecked && (
        <div className="text-sm text-un1t-text mt-2">The working-time check could not be completed.</div>
      )}
      {untimed > 0 && (
        <div className="text-sm text-un1t-text mt-2">{untimedShiftsLabel(untimed)}</div>
      )}
      <div className="text-sm text-un1t-text mt-2">
        Employees only, every studio counted: {MIN_REST_HOURS} hours {REST_BETWEEN_LABEL}, {MAX_WEEK_HOURS} hours in a Monday to Sunday week. You can still publish.
      </div>
    </div>
  )
}
