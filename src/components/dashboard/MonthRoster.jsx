'use client'

// MonthRoster: "My roster" on /dashboard/today, as the coming weeks in a grid
// (Upcoming) or as this week and next week in two lists (Week). Phones open on
// Week, wider screens on Upcoming; the person's own choice then stands.
//
// Props:
//   weeks        output of buildMonthMatrix (plain objects, serialisable)
//   monthLabel   e.g. "21 December to 7 February"
//   monthSummary e.g. "17 shifts, 94 hours"
//   weekPanels   [{title, startIso, endIso, shifts}] for Week
//   todayIso     the studio's own today, which the page works out
//   showLocation true when the person works at more than one studio
//
// Task 2 additions (Phase 2):
//   • Each shift chip / row is clickable → ShiftActionMenu. Hidden for past
//     shifts and swapped shifts.
//   • "Request time off" button in the header → RequestTimeOffModal.
//
// ROSTER-FIX.3 (D3) — this is a COACH surface, so the menu offers swaps
// only. A coach is paid for a window a manager set; the "Adjust time" panel
// that used to live here PUT /api/schedule/assignments/[id], which is now
// manager-only and would 403. The "(adjusted)" marker stays so a coach can
// still see when a manager moved their hours.

import { useState, useCallback, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { briefingOf } from '@shared/shift-briefing'
import { effectiveShiftStart, effectiveShiftEnd } from '@shared/roster-month'
import { Button, Field, Modal, Tag, buttonClasses } from '@/components/ui'
import { Notice } from '@/components/dashboard/Report'
import RequestTimeOffModal from './RequestTimeOffModal'
import { canRequestTimeOff } from '@shared/time-off'
import { formatRecordDay } from '@/lib/record-time'
import { formatDate } from '@/lib/roster'
import { shiftHours } from '@/lib/payroll'

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent'

// Roster days are calendar days, so no zone moves them.
const day = (iso, options) => formatRecordDay(iso, undefined, options) || iso
const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long' }

// REPORTS.2: override, then block, then template (shared/roster-month.js).
function shiftTime(shift) {
  const start = (effectiveShiftStart(shift) || '').slice(0, 5)
  const end = (effectiveShiftEnd(shift) || '').slice(0, 5)
  return `${start} to ${end}`
}

function hoursLabel(shift) {
  const n = Math.round(shiftHours(shift) * 10) / 10
  return `${n} hour${n === 1 ? '' : 's'}`
}

function buildWeek(weekStartIso, shifts, todayIso) {
  const start = new Date(weekStartIso + 'T00:00:00')
  const days = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const iso = formatDate(d)
    days.push({
      iso,
      isToday: iso === todayIso,
      isPast: iso < todayIso,
      shifts: shifts.filter(s => s.shift_date === iso),
    })
  }
  return days
}

function rangeLabelFor(startIso, endIso) {
  const sameMonth = startIso.slice(0, 7) === endIso.slice(0, 7)
  const full = { day: 'numeric', month: 'long' }
  return `${day(startIso, sameMonth ? { day: 'numeric' } : full)} to ${day(endIso, full)}`
}

const PHONE = '(max-width: 767px)'
function watchPhone(onChange) {
  const query = window.matchMedia?.(PHONE)
  query?.addEventListener?.('change', onChange)
  return () => query?.removeEventListener?.('change', onChange)
}

// ── Shift action helpers ─────────────────────────────────────────────────────

// A shift is "actionable" when it's not past and not already swapped.
function isActionable(shift, isPast) {
  if (isPast) return false
  if (shift.status === 'swapped') return false
  return true
}

function Choice({ title, detail, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx('flex w-full items-center gap-3 rounded-xl bg-un1t-control px-4 py-3 text-left text-sm text-un1t-text transition-colors hover:bg-un1t-control-hover', FOCUS)}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-un1t-subtle">{detail}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </button>
  )
}

// ── ShiftActionMenu — modal that provides the coach's two swap routes ───────

function ShiftActionMenu({ shift, shiftDate, onClose, onDone }) {
  const name = shift.shift_templates?.name || 'Shift'
  const hasOverride    = !!(shift.start_time_override || shift.end_time_override)

  // Which sub-panel is open: null | 'swap' | 'target'
  const [panel, setPanel]       = useState(null)
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState(null)
  const [success, setSuccess]   = useState(null)

  // Targeted-swap colleague picker state
  const [colleagues, setColleagues] = useState(null)   // null = not loaded yet
  const [loadingColleagues, setLoadingColleagues] = useState(false)
  const [colleagueSearch, setColleagueSearch] = useState('')

  // ── Post for swap ──────────────────────────────────────────────────────────
  async function handlePostSwap() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/schedule/swaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requester_shift_id: shift.id }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not post swap request. Please try again.')
        setSaving(false)
        return
      }
      setSuccess('Posted for swap. Your manager will confirm it.')
      setSaving(false)
      onDone?.()
    } catch {
      setError('Network error. Please try again.')
      setSaving(false)
    }
  }

  // ── Swap with a specific coach — open the picker + lazy-load colleagues ──────
  async function openTargetPicker() {
    setPanel('target')
    setError(null)
    if (colleagues !== null || loadingColleagues) return
    setLoadingColleagues(true)
    try {
      // ROSTER-FIX.6c — two params, two different defects, one line.
      // `fields=picker` is the pay-free shape: without it an admin caller's
      // browser received `*` off `profiles` (hourly_rate, annual_salary,
      // overtime_rate) to render a list of names, the same leak the calendar
      // just closed. `location_id` is honoured by the route now: the read
      // service scopes to ALL of the caller's locations, so a manager at two
      // studios was offered the other studio's coaches as swap partners for a
      // shift they cannot work.
      const res = await fetch(
        `/api/staff?location_id=${encodeURIComponent(shift.location_id)}&fields=picker`
      )
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not load colleagues. Please try again.')
        setColleagues([])
      } else {
        // Exclude the shift's own coach (the current user posts the swap).
        const list = (data.data || []).filter((p) => p.id && p.id !== shift.profile_id)
        setColleagues(list)
      }
    } catch {
      setError('Network error loading colleagues.')
      setColleagues([])
    } finally {
      setLoadingColleagues(false)
    }
  }

  async function handlePostTargetedSwap(coachId) {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/schedule/swaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requester_shift_id: shift.id, target_id: coachId }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not send swap request. Please try again.')
        setSaving(false)
        return
      }
      setSuccess('Swap request sent. Your colleague can accept it, then your manager confirms.')
      setSaving(false)
      onDone?.()
    } catch {
      setError('Network error. Please try again.')
      setSaving(false)
    }
  }

  // ── Shift label ────────────────────────────────────────────────────────────
  const dateLabel = shiftDate
    ? day(shiftDate, LONG_DAY)
    : ''

  return (
    <Modal open onClose={onClose} title={`${name}${dateLabel ? `, ${dateLabel}` : ''}`} size="sm">
      <div className="space-y-3">
        <p className="text-sm text-un1t-subtle">
          {shiftTime(shift)}{shift.locations?.name ? `, ${shift.locations.name}` : ''}
          {hasOverride && <span className="ml-1">(adjusted)</span>}
        </p>

        {success && <Notice tone="mint" role="status">{success}</Notice>}
        {error && <Notice tone="rose" role="alert">{error}</Notice>}

        {/* Hidden once a sub-panel is open */}
        {!panel && !success && (
          <div className="space-y-2">
            <Choice title="Post for swap" detail="Open to anyone. The first to claim takes it." onClick={() => setPanel('swap')} />
            <Choice title="Swap with a specific coach" detail="Send the request straight to one colleague." onClick={openTargetPicker} />
            {/* ROSTER-FIX.3 (D3): say who owns the hours, now that the coach
                cannot change them here. */}
            <p className="pt-1 text-sm text-un1t-subtle">
              Your hours are set by your manager. If you worked different hours, tell them and they will adjust the shift.
            </p>
          </div>
        )}

        {/* Swap confirm panel */}
        {panel === 'swap' && !success && (
          <div className="space-y-3">
            <p className="text-sm text-un1t-text">
              Post <strong>{name}</strong> on <strong>{dateLabel}</strong> as open for swap?
              Your manager will be notified and will confirm a replacement.
            </p>
            <div className="flex gap-2 justify-end">
              <Button type="button" variant="secondary" onClick={() => { setPanel(null); setError(null) }} disabled={saving}>
                Back
              </Button>
              <Button type="button" variant="primary" loading={saving} onClick={handlePostSwap}>
                Post for swap
              </Button>
            </div>
          </div>
        )}

        {/* Targeted-swap colleague picker panel */}
        {panel === 'target' && !success && (
          <div className="space-y-3">
            <p className="text-sm text-un1t-text">
              Send <strong>{name}</strong> on <strong>{dateLabel}</strong> to a specific colleague.
              They can accept it, then your manager confirms.
            </p>
            <Field id="swap-colleague" label="Colleague">
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={colleagueSearch}
                  onChange={(e) => setColleagueSearch(e.target.value)}
                  disabled={saving}
                  placeholder="Search colleagues…"
                  className="min-h-[44px] w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-sm text-un1t-text placeholder:text-un1t-subtle focus:outline-none focus:ring-2 focus:ring-un1t-accent"
                />
              )}
            </Field>
            <div className="max-h-56 divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border">
              {loadingColleagues ? (
                <p className="text-sm text-un1t-subtle px-3 py-3">Loading colleagues…</p>
              ) : (() => {
                const q = colleagueSearch.trim().toLowerCase()
                const list = (colleagues || []).filter(
                  (p) => !q || (p.full_name || '').toLowerCase().includes(q),
                )
                if (list.length === 0) {
                  return (
                    <p className="text-sm text-un1t-subtle px-3 py-3">
                      {colleagueSearch.trim() ? 'No matching colleagues.' : 'No colleagues to swap with.'}
                    </p>
                  )
                }
                return list.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={saving}
                    onClick={() => handlePostTargetedSwap(p.id)}
                    className="min-h-[44px] w-full px-3 py-2.5 text-left text-sm text-un1t-text transition-colors hover:bg-un1t-control disabled:opacity-50"
                  >
                    {p.full_name || 'Unnamed coach'}
                  </button>
                ))
              })()}
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={() => { setPanel(null); setError(null) }} disabled={saving}>
                Back
              </Button>
            </div>
          </div>
        )}

        {/* Close button when success is shown */}
        {success && (
          <div className="flex justify-end pt-1">
            <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

// ── One shift, in either view ───────────────────────────────────────────────

function ShiftButton({ shift, isPast, date, onShiftClick, className, children }) {
  const actionable = isActionable(shift, isPast)
  return (
    <button
      type="button"
      disabled={!actionable}
      onClick={() => actionable && onShiftClick?.(shift, date)}
      title={actionable ? `${shift.shift_templates?.name || 'Shift'}: open to swap it` : undefined}
      className={clsx(
        'block w-full rounded-lg text-left',
        isPast ? 'bg-un1t-control text-un1t-subtle' : 'bg-tone-mint text-tone-mint-ink',
        actionable ? 'transition hover:brightness-95' : 'cursor-default',
        FOCUS,
        className,
      )}
    >
      {children}
    </button>
  )
}

// ── Week: one list per week ─────────────────────────────────────────────────

function WeekPanel({ title, startIso, endIso, shifts, showLocation, todayIso, onShiftClick }) {
  const days = buildWeek(startIso, shifts || [], todayIso)
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3 border-b border-un1t-border pb-2">
        <h3 className="text-sm font-bold text-un1t-text green:text-[15px]">{title}</h3>
        <span className="text-sm text-un1t-subtle">{rangeLabelFor(startIso, endIso)}</span>
      </div>
      <ul className="divide-y divide-un1t-border">
        {days.map((d) => (
          <li key={d.iso} className="flex min-h-[59px] items-center gap-3 py-1">
            <span className={clsx('w-[60px] shrink-0 text-sm font-semibold', d.isToday ? 'text-un1t-accent' : d.isPast ? 'text-un1t-subtle' : 'text-un1t-text')}>
              {day(d.iso, { weekday: 'short' })} {day(d.iso, { day: 'numeric' })}
              {d.isToday && <span className="sr-only"> (today)</span>}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              {d.shifts.length === 0 ? (
                <span className="text-sm text-un1t-subtle">No shift</span>
              ) : d.shifts.map((s) => (
                <ShiftButton key={s.id} shift={s} isPast={d.isPast} date={d.iso} onShiftClick={onShiftClick} className="px-3 py-1.5 text-sm">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-bold tabular-nums">{shiftTime(s)}</span>
                    {s.status === 'swapped' && <Tag tone="plum">Swapped</Tag>}
                  </span>
                  <span className="block break-words">
                    {[s.shift_templates?.name || 'Shift', showLocation && s.locations?.name, hoursLabel(s)].filter(Boolean).join(', ')}
                  </span>
                  {/* BLOCKEDIT.1: the manager's note for the coaches on this shift. */}
                  {!d.isPast && briefingOf(s) && (
                    <span data-testid="shift-briefing-line" className="mt-1 block whitespace-pre-line">
                      <span className="font-semibold">Briefing: </span>{briefingOf(s)}
                    </span>
                  )}
                </ShiftButton>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── Upcoming: the coming weeks as a grid ────────────────────────────────────

function CalCell({ day: d, onShiftClick }) {
  const extra = d.shifts.length > 2 ? d.shifts.length - 2 : 0
  const number = d.dayNum === 1 ? day(d.iso, { day: 'numeric', month: 'short' }) : d.dayNum
  return (
    <div className={clsx('flex min-h-[80px] min-w-0 flex-col gap-1 px-1 pb-1.5 pt-1', d.isToday && 'bg-un1t-selected')}>
      <span
        className={clsx(
          'flex h-[26px] min-w-[26px] items-center justify-center self-start whitespace-nowrap rounded-full px-1 text-sm font-semibold tabular-nums',
          d.isToday ? 'bg-un1t-accent text-white' : d.isPast || !d.inMonth ? 'text-un1t-subtle' : 'text-un1t-text',
        )}
      >
        {number}
        {d.isToday && <span className="sr-only"> (today)</span>}
      </span>
      {d.shifts.slice(0, 2).map((s) => (
        <ShiftButton key={s.id} shift={s} isPast={d.isPast} date={d.iso} onShiftClick={onShiftClick} className="min-h-[44px] px-2 py-1 text-xs">
          <span className="block font-bold tabular-nums">{(effectiveShiftStart(s) || '').slice(0, 5)}</span>
          <span className="block truncate">{s.shift_templates?.name || 'Shift'}</span>
        </ShiftButton>
      ))}
      {extra > 0 && <span className="pl-2 text-xs text-un1t-subtle">+{extra} more</span>}
    </div>
  )
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function MonthGrid({ weeks, onShiftClick }) {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[700px] divide-y divide-un1t-border border-b border-un1t-border">
        <div className="grid grid-cols-7">
          {WEEKDAY_LABELS.map((label) => (
            <div key={label} className="px-2 pb-2 text-sm text-un1t-subtle">{label}</div>
          ))}
        </div>
        {weeks.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7">
            {week.map((d) => <CalCell key={d.iso} day={d} onShiftClick={onShiftClick} />)}
          </div>
        ))}
      </div>
    </div>
  )
}

const MODES = [['week', 'Week'], ['month', 'Upcoming']]

function ModeToggle({ mode, onChange }) {
  return (
    <div role="group" aria-label="Roster view" className="flex rounded-lg bg-un1t-control p-[3px] green:rounded-[12px]">
      {MODES.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={mode === key}
          onClick={() => onChange(key)}
          className={clsx(
            'min-h-[44px] rounded-md px-3.5 text-sm font-semibold transition-colors md:min-h-[36px] green:rounded-[10px]',
            FOCUS,
            mode === key ? 'bg-un1t-bg text-un1t-text shadow-sm' : 'text-un1t-subtle hover:text-un1t-text',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// ── Main export ──────────────────────────────────────────────────────────────

export default function MonthRoster({ weeks, monthLabel, monthSummary, weekPanels, todayIso, showLocation, employmentType }) {
  const [picked, setPicked] = useState(null)
  // null while the server draws the page: the width is not known yet, so both
  // views are drawn and the stylesheet shows the right one.
  const phone = useSyncExternalStore(watchPhone, () => Boolean(window.matchMedia?.(PHONE).matches), () => null)
  const mode = picked || (phone == null ? null : phone ? 'week' : 'month')
  const today = todayIso || formatDate(new Date())
  const router = useRouter()

  // Shift action menu state
  const [activeShift, setActiveShift]     = useState(null)   // { shift, date }
  const [timeOffOpen, setTimeOffOpen]     = useState(false)
  const [timeOffSuccess, setTimeOffSuccess] = useState(false)

  const handleShiftClick = useCallback((shift, date) => {
    setActiveShift({ shift, date })
  }, [])

  function handleShiftDone() {
    // Refresh the server-rendered page data after a mutation
    router.refresh()
  }

  function handleShiftClose() {
    setActiveShift(null)
  }

  function handleTimeOffSuccess() {
    setTimeOffOpen(false)
    setTimeOffSuccess(true)
    router.refresh()
    // Auto-dismiss success notice after 5s
    setTimeout(() => setTimeOffSuccess(false), 5000)
  }

  return (
    <section>
      {/* On a phone the time off button goes under the roster, full width. */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-un1t-text green:text-lg">My roster</h2>
          {mode === 'month' && (
            <p className="text-sm text-un1t-subtle">{[monthLabel, monthSummary].filter(Boolean).join(', ')}</p>
          )}
          {mode === 'week' && <p className="text-sm text-un1t-subtle max-md:hidden">This week and next week</p>}
        </div>
        <ModeToggle mode={mode} onChange={setPicked} />
        {canRequestTimeOff(employmentType) ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => { setTimeOffSuccess(false); setTimeOffOpen(true) }}
            className="max-md:order-2 max-md:min-h-[44px] max-md:w-full"
          >
            Request time off
          </Button>
        ) : (
          // AVAIL.3: contractors have no leave types; "unavailable" is My availability.
          <Link href="/schedule/availability" className={buttonClasses({ variant: 'secondary', className: 'max-md:order-2 max-md:min-h-[44px] max-md:w-full' })}>
            My availability
          </Link>
        )}

        <div className="w-full space-y-4 max-md:order-1">
          {timeOffSuccess && (
            <Notice tone="mint" role="status">Time-off request submitted. Your manager will review it.</Notice>
          )}
          {mode !== 'week' && (
            <div className={mode == null ? 'max-md:hidden' : undefined}>
              <MonthGrid weeks={weeks} onShiftClick={handleShiftClick} />
            </div>
          )}
          {mode !== 'month' && (
            <div className={clsx('grid gap-x-8 gap-y-6 md:grid-cols-2', mode == null && 'md:hidden')}>
              {(weekPanels || []).map((panel) => (
                <WeekPanel
                  key={panel.title}
                  title={panel.title}
                  startIso={panel.startIso}
                  endIso={panel.endIso}
                  shifts={panel.shifts}
                  showLocation={showLocation}
                  todayIso={today}
                  onShiftClick={handleShiftClick}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {activeShift && (
        <ShiftActionMenu
          shift={activeShift.shift}
          shiftDate={activeShift.date}
          onClose={handleShiftClose}
          onDone={handleShiftDone}
        />
      )}

      <RequestTimeOffModal
        open={timeOffOpen}
        onClose={() => setTimeOffOpen(false)}
        onSuccess={handleTimeOffSuccess}
        employmentType={employmentType}
      />
    </section>
  )
}
