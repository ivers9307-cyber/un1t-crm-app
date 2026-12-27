// "Today" — personal dashboard rendered on the Home tab for everyone
// (gated by permissions.dashboard_personal, default: all roles).
//
// Hero is a roster view of YOUR shifts:
//   Month mode (default) — agenda grouped by week, days-off hidden,
//     today highlighted, with a Week|Month segmented toggle at the top.
//   Week mode — the original two-week (This week / Next week) panels.

import {
  View, ActivityIndicator, Pressable, Alert, Platform,
} from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import { useAuth } from '../../lib/auth-context'
import { fetchPersonalDashboard } from '../../lib/dashboard-api'
// ROSTER-FIX.7h — "today" on a roster is the STUDIO's day. See dates.js.
import { studioTodayIso } from '../../lib/dates'
import { useStudioZone } from '../../lib/use-studio-zone'
import { pickLocationColor } from 'shared/location-colors'
import { buildMonthMatrix, shiftDurationHours, effectiveShiftStart, effectiveShiftEnd } from 'shared/roster-month'
import { groupTeamShiftsByCoach, coachSpanLabel } from 'shared/team-today'
import {
  KpiCard, KpiRow, SectionHeader, ListCard,
} from './cards'
import {
  createSwapRequest,
  cancelSwapRequest, cancelTimeOffRequest,
  getSwapsForMe, getOpenSwaps, getTeamShifts, respondToSwap,
  getLocationStaff, getBlockCandidates,
  getOffersForMe, claimShiftOffer,
} from '../../lib/schedule-api'
// REPLACE.1b — "Shifts up for grabs": the card's lines and the claim alert.
import { offerCardLines, offerClaimAlert } from '../../lib/offer-cards'
import { myLeaveCancelOutcome } from '../../lib/my-leave'
import { leaveRequestEntry } from '../../lib/leave-form'
// CT-P3b — reuse the schedule Manage-mode colleague picker for targeted swaps.
import CoachPickerSheet from '../schedule/CoachPickerSheet'
// CANDIDATES.1 — colleagues ranked free-first for the shift being covered.
import { NO_CANDIDATES, candidatesStarted, candidatesSettled, candidatesFor } from '../../lib/candidates-view'
// D4 UINITS.1 — the staff read settles the way Manage mode's does.
import { staffLoadOutcome } from '../../lib/schedule-manage'
// COVERLOOP.2 — the confirm step, and every swap-card decision (pure, tested).
import SwapConfirmSheet from '../schedule/SwapConfirmSheet'
import {
  swapShiftWhen, postedSwapShift, swapConfirmCopy, swapPostedCopy, swapReasonForPost,
  hasOpenSwap, annotateOpenSwaps,
  SWAP_PENDING_LABEL, SWAP_PICKER_TITLE, SWAP_PICKER_EMPTY, SWAP_ALREADY_OPEN_MESSAGE,
} from '../../lib/swap-cards'
import { swapClaimNotice } from '../../lib/swap-conflicts'
import { createSwapFlow, createInFlightGuard } from '../../lib/swap-flow'
// CHECKLIST.2 — top-of-Today card showing the coach's checklist
// when they're on shift today. Self-contained: renders nothing
// when there's no instance to surface.
import TodayChecklistCard from './TodayChecklistCard'
// EQUIP-MAINT.2 — equipment due-for-inspection card. Self-contained,
// same posture as TodayChecklistCard: renders nothing when there's
// nothing due, the viewer lacks equipment_inspect, or the location
// hasn't got inspections switched on.
import DueInspectionsCard from './DueInspectionsCard'
// MOBILE-TODAY-FEED — the "Needs attention" triage card (mirror of
// the web Today feed). Self-contained: renders nothing when the
// viewer has no queue permissions or nothing is pending.
import NeedsAttentionCard from './NeedsAttentionCard'
import { colors } from '../../lib/colors'

// MOBILESCHED.2 — override → the block's own time → template, the same
// resolution shiftDurationHours uses beside it. Was override → template, so a
// block edited away from its template showed the template's hours.
function shiftTime(shift) {
  const start = (effectiveShiftStart(shift) || '').slice(0, 5)
  const end = (effectiveShiftEnd(shift) || '').slice(0, 5)
  return `${start} – ${end}`
}

function isoDate(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function buildWeek(weekStartIso, shifts, tz) {
  const start = new Date(weekStartIso + 'T00:00:00')
  // ROSTER-FIX.7h — the highlighted day is the studio's, not the handset's.
  // isoDate(new Date()) asked the device, so a phone left on a US timezone put
  // the "today" ring on the wrong column of the Home hero. TZ.14: the active
  // studio's zone, no longer a hard-coded Dublin.
  const todayIso = studioTodayIso(tz)
  const days = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const iso = isoDate(d)
    const daysShifts = shifts.filter(s => s.shift_date === iso)
    days.push({
      date: d,
      iso,
      label: d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase(),
      dayNum: d.getDate(),
      monthLabel: d.toLocaleDateString(undefined, { month: 'short' }),
      isToday: iso === todayIso,
      isPast: iso < todayIso,
      shifts: daysShifts,
    })
  }
  return days
}

function rangeLabelFor(startIso, endIso) {
  const s = new Date(startIso + 'T00:00:00')
  const e = new Date(endIso + 'T00:00:00')
  const fmt = d => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  return `${fmt(s)} – ${fmt(e)}`
}

// Reusable week-panel renderer. Same shape used for "This week" and
// "Next week"; they stack vertically on mobile because the screen is
// too narrow for side-by-side, and visually segment by the title row.
// `showLocation` controls whether each shift row renders a small
// location chip; only shown for staff assigned to 2+ locations so
// single-location users don't see redundant chrome.
function WeekPanel({ title, startIso, endIso, shifts, showLocation, onShiftPress }) {
  const tz = useStudioZone()
  const days = buildWeek(startIso, shifts || [], tz)
  return (
    <View className="bg-un1t-surface border border-un1t-border rounded-2xl mb-3 overflow-hidden">
      <View className="px-4 pt-3 pb-2 flex-row items-baseline justify-between">
        <Text className="text-[13px] font-semibold text-un1t-subtle">
          {title}
        </Text>
        <Text className="text-[13px] text-un1t-muted">{rangeLabelFor(startIso, endIso)}</Text>
      </View>
      {days.map((day, idx) => {
        const isLast = idx === days.length - 1
        return (
          <View
            key={day.iso}
            className={`flex-row px-4 py-2.5 ${!isLast ? 'border-b border-un1t-border' : ''} ${
              day.isToday ? 'bg-un1t-border/30' : ''
            }`}
          >
            <View className="w-14">
              <Text className={`text-[13px] font-semibold ${
                day.isToday ? 'text-un1t-text'
                : day.isPast ? 'text-un1t-muted'
                : 'text-un1t-subtle'
              }`}>
                {day.label}
              </Text>
              <Text className={`text-base font-semibold ${
                day.isPast ? 'text-un1t-muted' : 'text-un1t-text'
              }`}>
                {day.dayNum}
              </Text>
            </View>
            <View className="flex-1">
              {day.shifts.length === 0 ? (
                <Text className={`text-sm ${day.isPast ? 'text-un1t-muted' : 'text-un1t-subtle'} pt-1`}>
                  Off
                </Text>
              ) : (
                day.shifts.map((s, i) => (
                  <Pressable
                    key={s.id}
                    onPress={onShiftPress ? () => onShiftPress(s, day) : undefined}
                    className={`${i > 0 ? 'mt-1' : ''} active:opacity-60`}
                  >
                    <View className="flex-row items-center">
                      <Text className={`flex-1 text-sm font-medium ${day.isPast ? 'text-un1t-subtle' : 'text-un1t-text'}`} numberOfLines={1}>
                        {s.shift_templates?.name || 'Shift'}
                      </Text>
                      {onShiftPress && !day.isPast && s.status !== 'swapped' && (
                        <Ionicons name="ellipsis-horizontal" size={14} color={colors.subtle} style={{ marginLeft: 4 }} />
                      )}
                    </View>
                    {(s.start_time_override || s.end_time_override || s.status === 'swapped' || hasOpenSwap(s)) ? (
                      <View className="flex-row flex-wrap gap-1 my-0.5">
                        {/* ROSTER-FIX.3 (D3) — a coach can no longer adjust their own
                            hours, so they must still be able to SEE that a manager
                            adjusted them. */}
                        {(s.start_time_override || s.end_time_override) && (
                          <View className="px-1.5 py-0.5 rounded bg-tone-apricot">
                            <Text className="text-[13px] text-tone-apricot-ink font-semibold">Adjusted</Text>
                          </View>
                        )}
                        {s.status === 'swapped' && (
                          <View className="px-1.5 py-0.5 rounded bg-un1t-selected">
                            <Text className="text-[13px] text-un1t-accent-hover font-semibold">Swapped</Text>
                          </View>
                        )}
                        {hasOpenSwap(s) && (
                          <View className="px-1.5 py-0.5 rounded bg-tone-apricot">
                            <Text className="text-[13px] text-tone-apricot-ink font-semibold">{SWAP_PENDING_LABEL}</Text>
                          </View>
                        )}
                      </View>
                    ) : null}
                    <View className="flex-row items-center flex-wrap">
                      <Text className={`text-[13px] ${day.isPast ? 'text-un1t-muted' : 'text-un1t-subtle'}`}>
                        {shiftTime(s)} · {shiftDurationHours(s)}h
                      </Text>
                      {showLocation && s.locations?.name && (() => {
                        // Per-location accent — same palette as web
                        // (shared/location-colors.js) so the chip looks
                        // consistent across devices.
                        const c = pickLocationColor(s.locations.id || s.location_id)
                        return (
                          <View className={`ml-1.5 px-1.5 py-0.5 rounded ${c.bg} ${day.isPast ? 'opacity-60' : ''}`}>
                            <Text className={`text-[13px] ${c.text}`}>
                              {s.locations.name}
                            </Text>
                          </View>
                        )
                      })()}
                    </View>
                  </Pressable>
                ))
              )}
            </View>
          </View>
        )
      })}
    </View>
  )
}

// Short weekday labels for the agenda (Mon-start)
const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// Week header range label: "22–28 Jun"
function weekRangeLabel(days) {
  // days[0] is Mon, days[6] is Sun — all inMonth days or padded
  // We find the first and last inMonth day in the row to label the range.
  const inMonth = days.filter(d => d.inMonth)
  if (inMonth.length === 0) return null
  const first = inMonth[0]
  const last = inMonth[inMonth.length - 1]
  const fmtDay = iso => {
    const d = new Date(iso + 'T00:00:00Z')
    return d.getUTCDate()
  }
  const fmtMon = iso => {
    const d = new Date(iso + 'T00:00:00Z')
    return d.toLocaleDateString('en-IE', { month: 'short', timeZone: 'UTC' })
  }
  const startDay = fmtDay(first.iso)
  const endDay = fmtDay(last.iso)
  const endMon = fmtMon(last.iso)
  return `${startDay}–${endDay} ${endMon}`
}

// Is this week the one containing today?
function weekContainsToday(days) {
  return days.some(d => d.isToday)
}

// Agenda-style month view: groups weeks, skips days with no shifts,
// shows a week header and per-day rows for days that have shifts.
function MonthAgenda({ matrix, showLocation, onShiftPress }) {
  // Build week groups that have at least one shift day
  const weekGroups = matrix
    .map(days => {
      const shiftDays = days.filter(d => d.inMonth && d.shifts.length > 0)
      return { days, shiftDays }
    })
    .filter(({ shiftDays }) => shiftDays.length > 0)

  if (weekGroups.length === 0) {
    return (
      <View className="bg-un1t-surface border border-un1t-border rounded-2xl mb-3 px-4 py-5">
        <Text className="text-sm text-un1t-subtle text-center">No shifts in the next 7 weeks</Text>
      </View>
    )
  }

  return (
    <View className="mb-1">
      {weekGroups.map(({ days, shiftDays }, wIdx) => {
        const isThisWeek = weekContainsToday(days)
        const rangeLabel = weekRangeLabel(days)
        const weekHeader = isThisWeek
          ? 'This week'
          : (rangeLabel || 'This week')
        const shiftCount = shiftDays.reduce((t, d) => t + d.shifts.length, 0)

        return (
          <View key={wIdx} className="bg-un1t-surface border border-un1t-border rounded-2xl mb-3 overflow-hidden">
            {/* Week header */}
            <View className="px-4 pt-3 pb-2 flex-row items-baseline justify-between">
              <Text className="text-[13px] font-semibold text-un1t-subtle">
                {weekHeader}
              </Text>
              {!isThisWeek && (
                <Text className="text-[13px] text-un1t-muted">
                  {shiftCount} shift{shiftCount === 1 ? '' : 's'}
                </Text>
              )}
            </View>

            {/* Day rows — only days that have shifts */}
            {shiftDays.map((day, dIdx) => {
              const isLast = dIdx === shiftDays.length - 1
              const weekdayLabel = WEEKDAY_SHORT[day.weekday].toUpperCase()
              return (
                <View
                  key={day.iso}
                  className={`flex-row px-4 py-2.5 ${!isLast ? 'border-b border-un1t-border' : ''} ${
                    day.isToday ? 'bg-un1t-border/30' : ''
                  }`}
                >
                  {/* Left: weekday short + date number */}
                  <View className="w-14">
                    <Text className={`text-[13px] font-semibold ${
                      day.isToday ? 'text-un1t-text'
                      : day.isPast ? 'text-un1t-muted'
                      : 'text-un1t-subtle'
                    }`}>
                      {weekdayLabel}
                    </Text>
                    <Text className={`text-base font-semibold ${
                      day.isPast ? 'text-un1t-muted' : 'text-un1t-text'
                    }`}>
                      {day.dayNum}
                    </Text>
                  </View>

                  {/* Right: shifts — each tappable for actions */}
                  <View className="flex-1">
                    {day.shifts.map((s, sIdx) => (
                      <Pressable
                        key={s.id || sIdx}
                        onPress={onShiftPress ? () => onShiftPress(s, day) : undefined}
                        className={`${sIdx > 0 ? 'mt-1' : ''} active:opacity-60`}
                      >
                        <View className="flex-row items-center">
                          <Text className={`flex-1 text-sm font-medium ${day.isPast ? 'text-un1t-subtle' : 'text-un1t-text'}`} numberOfLines={1}>
                            {s.shift_templates?.name || 'Shift'}
                          </Text>
                          {onShiftPress && !day.isPast && s.status !== 'swapped' && (
                            <Ionicons name="ellipsis-horizontal" size={14} color={colors.subtle} style={{ marginLeft: 4 }} />
                          )}
                        </View>
                        {(s.start_time_override || s.end_time_override || s.status === 'swapped' || hasOpenSwap(s)) ? (
                          <View className="flex-row flex-wrap gap-1 my-0.5">
                            {/* ROSTER-FIX.3 (D3) — manager-set hours stay visible to the coach. */}
                            {(s.start_time_override || s.end_time_override) && (
                              <View className="px-1.5 py-0.5 rounded bg-tone-apricot">
                                <Text className="text-[13px] text-tone-apricot-ink font-semibold">Adjusted</Text>
                              </View>
                            )}
                            {s.status === 'swapped' && (
                              <View className="px-1.5 py-0.5 rounded bg-un1t-selected">
                                <Text className="text-[13px] text-un1t-accent-hover font-semibold">Swapped</Text>
                              </View>
                            )}
                            {hasOpenSwap(s) && (
                              <View className="px-1.5 py-0.5 rounded bg-tone-apricot">
                                <Text className="text-[13px] text-tone-apricot-ink font-semibold">{SWAP_PENDING_LABEL}</Text>
                              </View>
                            )}
                          </View>
                        ) : null}
                        <View className="flex-row items-center flex-wrap">
                          <Text className={`text-[13px] ${day.isPast ? 'text-un1t-muted' : 'text-un1t-subtle'}`}>
                            {shiftTime(s)} · {shiftDurationHours(s)}h
                          </Text>
                          {showLocation && s.locations?.name && (() => {
                            const c = pickLocationColor(s.locations.id || s.location_id)
                            return (
                              <View className={`ml-1.5 px-1.5 py-0.5 rounded ${c.bg} ${day.isPast ? 'opacity-60' : ''}`}>
                                <Text className={`text-[13px] ${c.text}`}>
                                  {s.locations.name}
                                </Text>
                              </View>
                            )
                          })()}
                        </View>
                      </Pressable>
                    ))}
                  </View>
                </View>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}

// Week | Upcoming segmented toggle. Internal value stays 'week'/'month'; the
// 'month' label reads "Upcoming" because that view now shows a rolling 7-week
// window (this week + next 6), not a calendar month.
const ROSTER_OPTS = [{ value: 'week', label: 'Week' }, { value: 'month', label: 'Upcoming' }]

function RosterToggle({ value, onChange }) {
  return (
    <View className="flex-row bg-un1t-surface border border-un1t-border rounded-lg p-0.5 self-start mb-3">
      {ROSTER_OPTS.map(opt => {
        const active = value === opt.value
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            className={`px-3 py-1 rounded-md ${active ? 'bg-un1t-surface shadow-sm' : ''}`}
          >
            <Text className={`text-[13px] font-semibold ${active ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
              {opt.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export default function PersonalDashboard({ refreshKey }) {
  const { profile, activeLocation, locations } = useAuth()
  // TZ.14 — "today" on the active studio's calendar (the server's day, TZ.8a).
  const tz = useStudioZone()
  // AVAIL.3 — the Today shortcut: "Request time off", or My availability for a contractor.
  const requestEntry = leaveRequestEntry(profile?.employment_type)
  const router = useRouter()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // 'month' is the default; 'week' shows the classic two-week panels.
  const [rosterView, setRosterView] = useState('month')
  // Show per-shift location chip only when the user is assigned to
  // 2+ locations — otherwise it's redundant.
  const showLocation = (locations || []).length > 1

  // CT-P3b — actionable swap surfaces fed by the service-role route (names
  // ride along). offered = targeted-at/claimed-by me; openPool = claimable
  // pool; onToday = other coaches on shift today. Fetched separately from the
  // shared dashboard data (which can't embed profiles on mobile).
  const [offered, setOffered] = useState([])
  const [openPool, setOpenPool] = useState([])
  const [upForGrabs, setUpForGrabs] = useState([]) // REPLACE.1b — offered shifts I could take
  const [onToday, setOnToday] = useState([])
  const [swapBusy, setSwapBusy] = useState(null) // `${id}:${verb}` while mutating
  // Targeted-swap colleague picker state (reuses CoachPickerSheet).
  const [swapPickerShift, setSwapPickerShift] = useState(null)
  const [swapStaff, setSwapStaff] = useState(null) // null = not loaded
  const [swapStaffLoading, setSwapStaffLoading] = useState(false)
  // D4 UINITS.1 — why the staff read failed (null = it did not). The sheet
  // shows it only when the picker has nothing else to show: no ranked
  // answer and no row (candidatePickerView). It used to be an Alert that
  // fired even when the ranked colleagues had arrived.
  const [swapStaffError, setSwapStaffError] = useState(null)
  // CANDIDATES.1 — the ranked colleagues for the shift the picker is open on
  // (the server gives a coach free/working only).
  const [swapCandidates, setSwapCandidates] = useState(NO_CANDIDATES)
  const swapCandidatesSeq = useRef(0)
  // COVERLOOP.2 — the request waiting on the confirm sheet: { shift, coach },
  // coach null = an open post. Nothing is POSTed until the sheet confirms.
  const [swapConfirm, setSwapConfirm] = useState(null)
  const [swapSending, setSwapSending] = useState(false)
  // A new value per open REQUEST (from the flow helper): the sheet's React key.
  const [swapConfirmKey, setSwapConfirmKey] = useState(0)
  // The picker -> confirm-sheet flow: the pick parked while the picker Modal
  // animates out (iOS only) and its fallback timer. Held in a ref so onDismiss
  // and the timer read live values, never a render closure. Its callbacks are
  // a state SETTER only, which is stable. See lib/swap-flow.js (tested there).
  const swapFlowRef = useRef(null)
  if (swapFlowRef.current === null) {
    swapFlowRef.current = createSwapFlow({
      platform: Platform.OS,
      onOpenConfirm: (request, openKey) => { setSwapConfirmKey(openKey); setSwapConfirm(request) },
      onReset: () => setSwapConfirm(null),
    })
  }
  // Unmount: the fallback timer must never fire into a gone screen.
  useEffect(() => {
    const flow = swapFlowRef.current
    return () => flow.dispose()
  }, [])
  // The in-flight latch for submitSwap. `swapSending` (state) only drives the
  // spinner: read from a render closure it is stale for a second tap that
  // lands before the re-render, which POSTed twice and 409'd the second.
  const swapPostGuard = useRef(null)
  if (swapPostGuard.current === null) swapPostGuard.current = createInFlightGuard()

  const load = useCallback(async () => {
    if (!profile) return
    setError(null)
    try {
      const res = await fetchPersonalDashboard(profile.id, activeLocation?.id)
      if (res.success) {
        setData(res.data)
      } else {
        setError(res.error || 'Failed to load')
      }
    } catch (e) {
      setError(e?.message || 'Network error')
    }
  }, [profile, activeLocation])

  // Swap lists (offered + open pool). Best-effort — failures leave the lists
  // empty rather than blocking the roster.
  const loadSwaps = useCallback(async () => {
    const locationId = activeLocation?.id
    if (!locationId) { setOffered([]); setOpenPool([]); setUpForGrabs([]); return }
    try {
      const [forMe, open, offers] = await Promise.all([
        getSwapsForMe({ locationId }),
        getOpenSwaps({ locationId }),
        getOffersForMe({ locationId }),
      ])
      setOffered(forMe.success ? (forMe.data || []) : [])
      setOpenPool(open.success ? (open.data || []) : [])
      setUpForGrabs(offers.success ? (offers.data || []) : [])
    } catch {
      setOffered([]); setOpenPool([]); setUpForGrabs([])
    }
  }, [activeLocation])

  // "On with you today" — other coaches working today (exclude self).
  const loadOnToday = useCallback(async () => {
    const locationId = activeLocation?.id
    if (!locationId || !profile) { setOnToday([]); return }
    // ROSTER-FIX.7h — the studio's day: shift_date is studio wall-clock, so a
    // device-day query asked "On with you today" about the wrong date and could
    // show an empty rota to a coach who had colleagues in.
    const today = studioTodayIso(tz)
    try {
      const res = await getTeamShifts({ locationId, startDate: today, endDate: today })
      const others = (res.success ? (res.data || []) : [])
        .filter((s) => s.profile_id && s.profile_id !== profile.id)
      setOnToday(others)
    } catch {
      setOnToday([])
    }
  }, [activeLocation, profile, tz])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load, refreshKey])

  useEffect(() => { loadSwaps(); loadOnToday() }, [loadSwaps, loadOnToday, refreshKey])

  // Re-fetch when the Home tab regains focus so the roster + KPIs reflect
  // changes made elsewhere (or a "View as user" switch) without a manual
  // pull-to-refresh. Silent — keeps the current data on screen until the
  // new data lands.
  useFocusEffect(useCallback(() => {
    load(); loadSwaps(); loadOnToday()
  }, [load, loadSwaps, loadOnToday]))

  if (loading) {
    return (
      <View className="py-8 items-center">
        <ActivityIndicator />
      </View>
    )
  }
  if (error) {
    return (
      <View className="bg-tone-rose border border-tone-rose rounded-2xl p-5">
        <View className="flex-row items-start">
          <Ionicons name="alert-circle" size={18} color={colors.danger} />
          <View className="flex-1 ml-2">
            <Text className="text-sm font-semibold text-tone-rose-ink">Couldn't load Today</Text>
            <Text className="text-[13px] text-tone-rose-ink mt-1">{error}</Text>
          </View>
        </View>
        <Pressable
          onPress={() => { setLoading(true); load().finally(() => setLoading(false)) }}
          className="mt-3 bg-un1t-danger active:opacity-80 px-3 py-2 rounded-md self-start"
        >
          <Text className="text-[13px] font-semibold text-white">Try again</Text>
        </Pressable>
      </View>
    )
  }
  if (!data) {
    // Loaded with no error but no data — defensive empty state.
    return (
      <View className="py-8 items-center">
        <Text className="text-sm text-un1t-subtle">No data</Text>
      </View>
    )
  }

  const {
    weekShifts, weekStartIso, weekEndIso,
    nextWeekShifts, nextWeekStartIso, nextWeekEndIso,
    shiftsThisWeek, hoursThisWeek,
    monthShifts, monthStartIso, monthEndIso,
    myPostedSwaps, myPendingTimeOff, unreadInbox,
  } = data

  // Shift-tap action sheet — fires an Alert with options for the tapped shift.
  // Guards: past shifts and swapped shifts get no actions.
  function handleShiftPress(shift, day) {
    if (day.isPast || shift.status === 'swapped') return
    if (!shift.id) {
      Alert.alert('No actions', 'This shift has no assignment ID and cannot be acted on.')
      return
    }
    // COVERLOOP.2 — one open swap per shift (mig 599). Say so instead of
    // offering a second post that the route would answer with a 409.
    if (hasOpenSwap(shift)) {
      Alert.alert(shift.shift_templates?.name || 'Shift', SWAP_ALREADY_OPEN_MESSAGE)
      return
    }
    const shiftLabel = shift.shift_templates?.name || 'Shift'
    const options = []

    // COVERLOOP.2 — both paths go through the confirm sheet, which collects the
    // optional reason. Nothing is sent from this menu any more.
    options.push({
      text: 'Post for swap',
      onPress: () => swapFlowRef.current.dispatch('post', { picked: { shift, coach: null } }),
    })

    // CT-P3b — targeted swap: offer this shift to one chosen colleague.
    options.push({
      text: 'Ask a coach to cover…',
      onPress: () => openSwapPicker(shift),
    })

    // ROSTER-FIX.3 (D3) — no "Adjust time" here. This is the coach's own
    // Today surface, and the paid window is a manager's to set: a coach who
    // worked different hours tells their manager, who adjusts it.

    options.push({ text: 'Cancel', style: 'cancel' })

    // ROSTER-FIX.3 (D3) — say it, don't just withhold the affordance. Same
    // sentence as the Schedule tab's shift-list footer, verbatim, so the two
    // coach-facing surfaces agree on who owns the paid window.
    Alert.alert(
      shiftLabel,
      `${shiftTime(shift)} · ${shiftDurationHours(shift)}h\n\nYour hours are set by your manager — if you worked different hours, tell them.`,
      options,
    )
  }

  // CT-P3b — drive an offered/open swap through the lifecycle, then refetch.
  //   accept / claim → 'awaiting_approval'   decline → 'rejected'
  //   withdraw       → 'pending'
  async function mutateSwap(id, status, verb) {
    if (swapBusy) return
    setSwapBusy(`${id}:${verb}`)
    try {
      const res = await respondToSwap(id, status, null, activeLocation?.id)
      if (res.success) {
        // COVERLOOP.2 — a claim / accept is saved even when the coach is on
        // approved leave or already on an overlapping shift; the response says
        // so in `warnings`. Web shows them; this used to drop them.
        const notice = swapClaimNotice(res)
        await loadSwaps()
        load()
        if (notice) Alert.alert(notice.title, notice.message)
      } else {
        Alert.alert(`Couldn't ${verb}`, res.error || 'Unknown error')
      }
    } finally {
      setSwapBusy(null)
    }
  }

  // REPLACE.1b — claim a shift a manager offered to the team. First to claim
  // gets it; the server's words say who won (offer-cards.js offerClaimAlert).
  // Same in-flight latch as the swap buttons, so one tap at a time.
  async function claimOfferPress(offer) {
    if (swapBusy) return
    setSwapBusy(`${offer.id}:claim-offer`)
    try {
      const res = await claimShiftOffer(offer.id, { locationId: activeLocation?.id })
      const out = offerClaimAlert(res)
      await loadSwaps()
      if (res.success) load()
      Alert.alert(out.title, out.message)
    } finally {
      setSwapBusy(null)
    }
  }

  // COVERLOOP.2 — every move of the picker -> confirm-sheet flow goes through
  // swapFlowRef (lib/swap-flow.js: pure decision + timer, tested). iOS will
  // not present the confirm sheet while the picker is still animating out, so
  // there a pick is parked until the picker's onDismiss OR a 700 ms fallback
  // timer, whichever is first (exactly once); Android opens at once.
  // Open the colleague picker for a targeted swap. Reuses CoachPickerSheet by
  // synthesising a block-like object: shift_assignments carries the current
  // user so the picker excludes them; shift_templates feeds the sheet title.
  async function loadSwapCandidates(shift) {
    const blockId = shift?.block_id
    const requestId = ++swapCandidatesSeq.current
    if (!blockId) { setSwapCandidates(NO_CANDIDATES); return } // an older row: the A–Z list
    setSwapCandidates(candidatesStarted(blockId, requestId))
    let res
    try {
      res = await getBlockCandidates(blockId, { locationId: shift.location_id || activeLocation?.id })
    } catch (e) {
      res = { success: false, error: e?.message }
    }
    setSwapCandidates((prev) => candidatesSettled(prev, { blockId, requestId, res }))
  }

  async function openSwapPicker(shift) {
    // A fresh start: drop anything an earlier run left behind (a sheet state
    // with no sheet, a parked pick whose dismiss never came).
    swapFlowRef.current.dispatch('start')
    setSwapPickerShift(shift)
    loadSwapCandidates(shift) // not awaited: the staff list below is the fallback
    if (swapStaff === null && !swapStaffLoading) await loadSwapStaff()
  }

  // D4 UINITS.1 — a failed first read keeps the pool null (the next open, or
  // the sheet's Try again, retries) and hands the sheet a reason; see
  // staffLoadOutcome (lib/schedule-manage.js) and candidatePickerView.
  async function loadSwapStaff() {
    setSwapStaffLoading(true)
    let res
    try {
      res = await getLocationStaff({ locationId: activeLocation?.id })
    } catch (e) {
      res = { success: false, error: e?.message }
    }
    setSwapStaffLoading(false)
    const out = staffLoadOutcome({ res, current: swapStaff })
    setSwapStaff(out.staff)
    setSwapStaffError(out.error)
  }

  // COVERLOOP.2 — picking a colleague used to POST on that one tap. It now
  // opens the confirm sheet; submitSwap is the only place a swap is created.
  function pickSwapCoach(coach) {
    const shift = swapPickerShift
    setSwapPickerShift(null)
    swapFlowRef.current.dispatch('pick', { picked: { shift, coach }, pickerVisible: true })
  }

  function cancelSwapPicker() {
    setSwapPickerShift(null)
    swapFlowRef.current.dispatch('cancel')
  }

  // iOS only: the picker's Modal has finished dismissing, so a present is
  // allowed now. Consumes the parked pick and disarms the fallback timer; a
  // no-op when nothing is parked (the picker was cancelled, or the timer won).
  function onSwapPickerDismissed() {
    swapFlowRef.current.dispatch('dismissed')
  }

  async function submitSwap(reasonText) {
    const pending = swapConfirm
    if (!pending) return
    // run(): the latch is taken synchronously (a second tap is a no-op) and is
    // ALWAYS released, the same helper the Schedule tab's post uses.
    await swapPostGuard.current.run(async () => {
      setSwapSending(true)
      try {
        const res = await createSwapRequest({
          requesterShiftId: pending.shift.id,
          targetId: pending.coach?.id,
          reason: swapReasonForPost(reasonText),
          locationId: activeLocation?.id,
        })
        if (res.success) {
          swapFlowRef.current.dispatch('cancel') // closes the sheet, disarms any timer
          const done = swapPostedCopy(pending.coach)
          Alert.alert(done.title, done.message)
          load(); loadSwaps()
        } else {
          Alert.alert(pending.coach ? "Couldn't send request" : "Couldn't post", res.error || 'Unknown error')
        }
      } finally {
        setSwapSending(false)
      }
    })
  }

  // Block-like shape for CoachPickerSheet (targeted swap). Excludes self via
  // shift_assignments; title comes from the shift's template.
  const swapPickerBlock = swapPickerShift
    ? {
        shift_templates: swapPickerShift.shift_templates,
        shift_assignments: profile ? [{ profile_id: profile.id }] : [],
      }
    : null

  // Build the month matrix once (pure — fast enough to compute on render)
  // ROSTER-FIX.7i — the third device-day site in this file, and the one 7h
  // missed. This hand-rolled formatter asked the HANDSET for today, and
  // buildMonthMatrix turns it into both `isToday` and `isPast` — so a phone
  // left on a US timezone rang the wrong cell of the month roster AND shaded
  // the wrong days as gone. shift_date is studio wall-clock like everywhere
  // else, so it goes through studioTodayIso() with the hero ring and the
  // "On with you today" query.
  const todayIso = studioTodayIso(tz)
  // COVERLOOP.2 — join my posted swaps onto the roster rows so a shift with an
  // open swap carries open_swap_status (the chip, and the no-second-post guard).
  const monthMatrix = (monthShifts && monthStartIso && monthEndIso)
    ? buildMonthMatrix(monthStartIso, monthEndIso, annotateOpenSwaps(monthShifts, myPostedSwaps), todayIso)
    : []

  // Group today's team shifts by coach — one row per person (not per shift).
  const onTodayCoaches = groupTeamShiftsByCoach(onToday)

  return (
    <View>
      {/* CHECKLIST.2 — coach's checklist for today, when applicable.
          Self-renders null when the coach isn't on shift today or
          has no matching template, so this is invisible for most
          users on most days. Sits at the top so it's the first
          thing on shift — closer / opener items shouldn't have to
          scroll past a roster. */}
      <TodayChecklistCard />

      {/* EQUIP-MAINT.2 — equipment due for inspection, right under
          the checklist card. Self-renders null when nothing is due,
          the location is dormant, or the viewer lacks
          equipment_inspect. */}
      <DueInspectionsCard />

      {/* MOBILE-TODAY-FEED — what needs the viewer across the gym,
          right under their own shift card. Coaches without queue
          permissions never see it. */}
      <NeedsAttentionCard />

      {/* Request time off — top-of-page shortcut, directly under Needs
          attention, so a coach can request leave without scrolling past the
          roster or hopping to the Schedule tab. AVAIL.3: for a contractor it
          opens My availability (they have no leave types). */}
      <Pressable
        onPress={() => router.push(requestEntry.target)}
        accessibilityRole="button"
        accessibilityLabel={requestEntry.a11y}
        className="flex-row items-center bg-un1t-surface border border-un1t-border rounded-2xl px-4 py-3.5 mb-3 active:opacity-70"
      >
        <Ionicons name={requestEntry.rowIcon} size={18} color={colors.subtle} />
        <Text className="text-sm font-medium text-un1t-text ml-2.5">{requestEntry.label}</Text>
        <View className="flex-1" />
        <Ionicons name="chevron-forward" size={16} color={colors.subtle} />
      </Pressable>

      {/* Roster — Week|Month toggle (Month default).
          Month: agenda grouped by week, days-off hidden, today highlighted.
          Week: the classic This week / Next week panels stacked vertically. */}
      <RosterToggle value={rosterView} onChange={setRosterView} />

      {rosterView === 'month' ? (
        <MonthAgenda matrix={monthMatrix} showLocation={showLocation} onShiftPress={handleShiftPress} />
      ) : (
        <>
          <WeekPanel
            title="This week"
            startIso={weekStartIso}
            endIso={weekEndIso}
            shifts={annotateOpenSwaps(weekShifts, myPostedSwaps)}
            showLocation={showLocation}
            onShiftPress={handleShiftPress}
          />
          <WeekPanel
            title="Next week"
            startIso={nextWeekStartIso}
            endIso={nextWeekEndIso}
            shifts={annotateOpenSwaps(nextWeekShifts, myPostedSwaps)}
            showLocation={showLocation}
            onShiftPress={handleShiftPress}
          />
        </>
      )}

      {/* CT-P3b — Swaps offered to you. Pending → Accept / Decline; once
          claimed (awaiting_approval) → Awaiting-manager chip + Withdraw.
          Name + shift ride along from the service-role route. */}
      {offered.length > 0 && (
        <>
          <SectionHeader title="Swaps offered to you" count={offered.length} />
          <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden mb-3">
            {offered.map((s, i) => {
              const isLast = i === offered.length - 1
              const name = s.requester?.full_name || 'A colleague'
              const tpl = s.requester_shift?.shift_templates?.name || 'a shift'
              const when = swapShiftWhen(s.requester_shift)
              const awaiting = s.status === 'awaiting_approval'
              return (
                <View
                  key={s.id}
                  className={`flex-row items-center px-4 py-3 ${!isLast ? 'border-b border-un1t-border' : ''}`}
                >
                  <View className="w-8 h-8 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                    <Ionicons name="swap-horizontal" size={16} color={colors.text} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-un1t-text" numberOfLines={1}>
                      {`${name} wants you to take ${tpl}`}
                    </Text>
                    {when ? (
                      <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>{when}</Text>
                    ) : null}
                    {s.reason ? (
                      <Text className="text-[13px] text-un1t-subtle italic" numberOfLines={2}>{`Reason: ${s.reason}`}</Text>
                    ) : null}
                    {awaiting ? (
                      <View className="self-start mt-1 px-2 py-0.5 rounded-full bg-tone-apricot">
                        <Text className="text-[13px] font-semibold text-tone-apricot-ink">Awaiting manager</Text>
                      </View>
                    ) : null}
                  </View>
                  {awaiting ? (
                    <View className="flex-row items-center ml-2">
                      <Pressable
                        disabled={!!swapBusy}
                        onPress={() => mutateSwap(s.id, 'pending', 'withdraw')}
                        className="px-2.5 py-1 rounded-lg bg-un1t-border/60 active:opacity-70"
                      >
                        <Text className="text-[13px] font-semibold text-un1t-text">
                          {swapBusy === `${s.id}:withdraw` ? '…' : 'Withdraw'}
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View className="flex-row items-center">
                      <Pressable
                        disabled={!!swapBusy}
                        onPress={() => mutateSwap(s.id, 'awaiting_approval', 'accept')}
                        className="px-2.5 py-1 rounded-lg bg-un1t-accent active:opacity-70 mr-2"
                      >
                        <Text className="text-[13px] font-semibold text-un1t-bg">
                          {swapBusy === `${s.id}:accept` ? '…' : 'Accept'}
                        </Text>
                      </Pressable>
                      <Pressable
                        disabled={!!swapBusy}
                        onPress={() => mutateSwap(s.id, 'rejected', 'decline')}
                        className="px-2.5 py-1 rounded-lg bg-tone-rose active:opacity-70"
                      >
                        <Text className="text-[13px] font-semibold text-tone-rose-ink">
                          {swapBusy === `${s.id}:decline` ? '…' : 'Decline'}
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              )
            })}
          </View>
        </>
      )}

      {/* REPLACE.1b — Shifts a manager offered to the team that I could take.
          When, what, where only; Claim is first come, first served. */}
      {upForGrabs.length > 0 && (
        <>
          <SectionHeader title="Shifts up for grabs" count={upForGrabs.length} />
          <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden mb-3">
            {upForGrabs.map((o, i) => {
              const { title, when } = offerCardLines(o)
              return (
                <View key={o.id} className={`flex-row items-center px-4 py-3 ${i < upForGrabs.length - 1 ? 'border-b border-un1t-border' : ''}`}>
                  <View className="w-8 h-8 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                    <Ionicons name="megaphone-outline" size={16} color={colors.text} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-un1t-text" numberOfLines={1}>{title}</Text>
                    {when ? <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>{when}</Text> : null}
                  </View>
                  <Pressable
                    disabled={!!swapBusy}
                    onPress={() => claimOfferPress(o)}
                    accessibilityRole="button"
                    accessibilityLabel={`Claim ${title}, ${when}`}
                    className="px-2.5 py-1 rounded-lg bg-un1t-accent active:opacity-70"
                  >
                    <Text className="text-[13px] font-semibold text-un1t-bg">{swapBusy === `${o.id}:claim-offer` ? '…' : 'Claim'}</Text>
                  </Pressable>
                </View>
              )
            })}
          </View>
        </>
      )}

      {/* CT-P3b — Open swaps you can take (the unclaimed pool). Claim → the
          swap becomes awaiting_approval, pending manager finalisation. */}
      {openPool.length > 0 && (
        <>
          <SectionHeader title="Open swaps you can take" count={openPool.length} />
          <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden mb-3">
            {openPool.map((s, i) => {
              const isLast = i === openPool.length - 1
              const name = s.requester?.full_name || 'A colleague'
              const tpl = s.requester_shift?.shift_templates?.name || 'Shift'
              const when = swapShiftWhen(s.requester_shift)
              return (
                <View
                  key={s.id}
                  className={`flex-row items-center px-4 py-3 ${!isLast ? 'border-b border-un1t-border' : ''}`}
                >
                  <View className="w-8 h-8 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                    <Ionicons name="file-tray-outline" size={16} color={colors.text} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-un1t-text" numberOfLines={1}>
                      {`${name} · ${tpl}`}
                    </Text>
                    {when ? (
                      <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>{when}</Text>
                    ) : null}
                  </View>
                  <Pressable
                    disabled={!!swapBusy}
                    onPress={() => mutateSwap(s.id, 'awaiting_approval', 'claim')}
                    className="px-2.5 py-1 rounded-lg bg-un1t-accent active:opacity-70"
                  >
                    <Text className="text-[13px] font-semibold text-un1t-bg">
                      {swapBusy === `${s.id}:claim` ? '…' : 'Claim'}
                    </Text>
                  </Pressable>
                </View>
              )
            })}
          </View>
        </>
      )}

      {/* ON-TODAY — On with you today (read-only). Grouped by coach: one row
          per person with their earliest–latest span + shift count, so a coach
          with several blocks shows once and the count reflects people on today,
          not shift rows. Names come from the service-role shifts route. */}
      {onTodayCoaches.length > 0 && (
        <>
          <SectionHeader title="On with you today" count={onTodayCoaches.length} />
          <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden mb-3">
            {onTodayCoaches.map((c, i) => {
              const isLast = i === onTodayCoaches.length - 1
              const span = coachSpanLabel(c)
              return (
                <View
                  key={c.profileId}
                  className={`flex-row items-center px-4 py-3 ${!isLast ? 'border-b border-un1t-border' : ''}`}
                >
                  <View className="w-8 h-8 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                    <Ionicons name="people-outline" size={16} color={colors.text} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-un1t-text" numberOfLines={1}>{c.name}</Text>
                    {span ? (
                      <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>{span}</Text>
                    ) : null}
                  </View>
                  <View className="ml-2 px-2 py-0.5 rounded-full bg-un1t-border/60">
                    <Text className="text-[13px] font-semibold text-un1t-subtle">
                      {c.count} shift{c.count === 1 ? '' : 's'}
                    </Text>
                  </View>
                </View>
              )
            })}
          </View>
        </>
      )}

      {/* Top KPIs */}
      <KpiRow>
        <KpiCard label="This week" value={`${hoursThisWeek}h`} sublabel={`${shiftsThisWeek} shift${shiftsThisWeek === 1 ? '' : 's'}`} />
        <KpiCard
          label="Inbox"
          value={unreadInbox}
          sublabel={unreadInbox === 1 ? 'unread message' : 'unread messages'}
          accent={unreadInbox > 0 ? 'text-un1t-text' : 'text-un1t-muted'}
          onPress={unreadInbox > 0 ? () => router.push('/(tabs)/whatsapp') : undefined}
        />
      </KpiRow>

      {/* My requests — live section. Two sub-sections:
          1. Swaps I posted (myPostedSwaps) — cancellable; shows real status
             (pending OR awaiting_approval once someone has taken it).
          2. My pending time-off (myPendingTimeOff) — cancellable.
          Swaps offered TO me moved to the "Swaps offered to you" surface above
          (CT-P3b — that list is route-fed so it carries the requester name). */}
      <SectionHeader
        title="My requests"
        count={(myPostedSwaps?.length || 0) + (myPendingTimeOff?.length || 0)}
      />

      {/* Empty state when both request lists are empty */}
      {(myPostedSwaps || []).length === 0 &&
        (myPendingTimeOff || []).length === 0 && (
        <ListCard empty emptyText="No pending requests." />
      )}

      {/* Swaps I posted — each row has a Cancel button */}
      {(myPostedSwaps || []).length > 0 && (
        <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden mb-3">
          {(myPostedSwaps || []).map((s, i) => {
            const shiftName = s.requester_shift?.shift_blocks?.shift_templates?.name
            const when = swapShiftWhen(postedSwapShift(s))
            const subtitle = shiftName && when
              ? `${shiftName} · ${when}`
              : `Posted ${new Date(s.created_at).toLocaleDateString()}`
            const isLast = i === (myPostedSwaps || []).length - 1
            // CT-P3b — reflect the real status. awaiting_approval = a coach has
            // taken it and it's with a manager; pending = still open.
            const awaiting = s.status === 'awaiting_approval'
            return (
              <View
                key={s.id}
                className={`flex-row items-center px-4 py-3 ${!isLast ? 'border-b border-un1t-border' : ''}`}
              >
                <View className="w-8 h-8 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                  <Ionicons name="swap-horizontal" size={16} color={colors.text} />
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-medium text-un1t-text" numberOfLines={1}>Swap posted</Text>
                  <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>{subtitle}</Text>
                </View>
                <View className={`ml-2 px-2 py-0.5 rounded-full mr-2 ${awaiting ? 'bg-tone-apricot' : 'bg-un1t-border/60'}`}>
                  <Text className={`text-[13px] font-semibold ${awaiting ? 'text-tone-apricot-ink' : 'text-un1t-subtle'}`}>
                    {awaiting ? 'Awaiting manager' : 'Pending'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    Alert.alert('Cancel swap?', 'This will remove the swap request.', [
                      { text: 'Back', style: 'cancel' },
                      {
                        text: 'Cancel swap',
                        style: 'destructive',
                        onPress: async () => {
                          const res = await cancelSwapRequest(s.id, activeLocation?.id)
                          if (res.success) { load(); loadSwaps() }
                          else Alert.alert("Couldn't cancel", res.error || 'Unknown error')
                        },
                      },
                    ])
                  }}
                  className="px-2.5 py-1 rounded-lg bg-tone-rose active:opacity-70"
                >
                  <Text className="text-[13px] font-semibold text-tone-rose-ink">Cancel</Text>
                </Pressable>
              </View>
            )
          })}
        </View>
      )}

      {/* My pending time-off — each row has a Cancel button */}
      {(myPendingTimeOff || []).length > 0 && (
        <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden mb-3">
          {(myPendingTimeOff || []).map((t, i) => {
            const isLast = i === (myPendingTimeOff || []).length - 1
            return (
              <View
                key={t.id}
                className={`flex-row items-center px-4 py-3 ${!isLast ? 'border-b border-un1t-border' : ''}`}
              >
                <View className="w-8 h-8 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                  <Ionicons name="calendar-outline" size={16} color={colors.text} />
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-medium text-un1t-text" numberOfLines={1}>
                    {t.type} · awaiting decision
                  </Text>
                  <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>
                    {t.start_date === t.end_date ? t.start_date : `${t.start_date} – ${t.end_date}`}
                  </Text>
                </View>
                <View className="ml-2 px-2 py-0.5 rounded-full bg-un1t-border/60 mr-2">
                  <Text className="text-[13px] font-semibold text-un1t-subtle">Pending</Text>
                </View>
                <Pressable
                  onPress={() => {
                    Alert.alert('Cancel time off?', 'This will withdraw your time-off request.', [
                      { text: 'Back', style: 'cancel' },
                      {
                        text: 'Cancel request',
                        style: 'destructive',
                        onPress: async () => {
                          const res = await cancelTimeOffRequest(t.id, activeLocation?.id)
                          // LEAVECANCEL.1 — a success is not always a cancel: a
                          // manager's cancel landing on just-approved leave only
                          // ASKS an owner, and the row then leaves this pending
                          // list, which would read as "cancelled". Same words as
                          // My leave and the Schedule tab.
                          const outcome = myLeaveCancelOutcome(res)
                          if (outcome) Alert.alert(outcome.title, outcome.message)
                          if (res.success) load()
                        },
                      },
                    ])
                  }}
                  className="px-2.5 py-1 rounded-lg bg-tone-rose active:opacity-70"
                >
                  <Text className="text-[13px] font-semibold text-tone-rose-ink">Cancel</Text>
                </Pressable>
              </View>
            )
          })}
        </View>
      )}

      {/* CT-P3b — targeted-swap colleague picker (reused from Manage mode).
          The synthesised block excludes the current user and titles the sheet
          with the shift template. */}
      <CoachPickerSheet
        visible={!!swapPickerShift}
        block={swapPickerBlock}
        locationId={activeLocation?.id}
        staff={swapStaff}
        loading={swapStaffLoading}
        error={swapStaff === null ? swapStaffError : null}
        onRetry={loadSwapStaff}
        {...candidatesFor(swapCandidates, swapPickerShift?.block_id)}
        onPick={pickSwapCoach}
        onClose={cancelSwapPicker}
        onDismiss={onSwapPickerDismissed}
        title={SWAP_PICKER_TITLE}
        emptyText={SWAP_PICKER_EMPTY}
      />

      {/* COVERLOOP.2 — nothing is POSTed until this confirms. */}
      {/* key: every open request remounts the sheet, so a present iOS refused
          can be retried; the sheet keeps no state between opens by design. */}
      <SwapConfirmSheet
        key={swapConfirmKey}
        visible={!!swapConfirm}
        copy={swapConfirm ? swapConfirmCopy(swapConfirm) : null}
        sending={swapSending}
        onConfirm={submitSwap}
        onClose={() => { if (!swapSending) swapFlowRef.current.dispatch('cancel') }}
      />
    </View>
  )
}
