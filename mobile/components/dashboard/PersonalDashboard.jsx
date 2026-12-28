// "Today" — personal dashboard rendered on the Home tab for everyone
// (gated by permissions.dashboard_personal, default: all roles).
//
// Hero is a roster view of YOUR shifts:
//   Month mode (default) — agenda grouped by week, days-off hidden,
//     today highlighted, with Week and Upcoming tabs at the top.
//   Week mode — the original two-week (This week / Next week) panels.

import {
  View, ActivityIndicator, Pressable, Alert, Platform,
} from 'react-native'
import { Text } from '../ui/Text'
import Avatar from '../ui/Avatar'
import Button from '../ui/Button'
import ListRow from '../ui/ListRow'
import Notice from '../ui/Notice'
import SectionTitle from '../ui/SectionTitle'
import Tabs from '../ui/Tabs'
import Tag from '../ui/Tag'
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
  KpiCard, KpiRow, SectionHeader, ListCard, RequestRow,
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
import { dateOnlyLabel, studioDateLabel } from '../../lib/studio-zone'
import { colors } from '../../lib/colors'
import { chipClasses } from '../../lib/ui-styles'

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
      label: d.toLocaleDateString(undefined, { weekday: 'short' }),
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

// One day of the roster: the weekday and date on the left, what is on beside
// it. Today sits on a pale green ground.
function DayRow({ weekday, day, isLast, children }) {
  return (
    <View
      className={`flex-row py-2.5 ${
        day.isToday ? 'bg-un1t-selected rounded-xl -mx-2 px-2' : !isLast ? 'border-b border-un1t-border' : ''
      }`}
    >
      <View className="w-14">
        <Text className={`text-[13px] font-medium ${day.isToday ? 'text-un1t-accent-hover' : 'text-un1t-subtle'}`}>
          {weekday}
        </Text>
        <Text className={`text-section font-semibold ${day.isPast ? 'text-un1t-subtle' : 'text-un1t-text'}`}>
          {day.dayNum}
        </Text>
      </View>
      <View className="flex-1 justify-center">{children}</View>
    </View>
  )
}

// One shift inside a day, tappable for its actions.
function ShiftLine({ shift: s, day, first, showLocation, onShiftPress }) {
  // Per-location accent — same palette as web (shared/location-colors.js) so
  // the tag looks consistent across devices.
  const locationTag = showLocation && s.locations?.name ? pickLocationColor(s.locations.id || s.location_id) : null
  const adjusted = s.start_time_override || s.end_time_override
  return (
    <Pressable
      onPress={onShiftPress ? () => onShiftPress(s, day) : undefined}
      accessibilityRole="button"
      className={`min-h-[44px] flex-row items-center gap-3 ${first ? '' : 'mt-2'} active:opacity-60`}
    >
      <View className="flex-1">
        <Text className={`text-row font-medium ${day.isPast ? 'text-un1t-subtle' : 'text-un1t-text'}`} numberOfLines={2}>
          {s.shift_templates?.name || 'Shift'}
        </Text>
        <Text className="text-[15px] text-un1t-subtle">
          {shiftTime(s)} · {shiftDurationHours(s)}h
        </Text>
        {adjusted || s.status === 'swapped' || hasOpenSwap(s) || locationTag ? (
          <View className="flex-row flex-wrap gap-1.5 mt-1">
            {/* ROSTER-FIX.3 (D3) — a coach can no longer adjust their own
                hours, so they must still be able to SEE that a manager
                adjusted them. */}
            {adjusted ? <Tag tone="plum">Adjusted</Tag> : null}
            {s.status === 'swapped' ? <Tag>Swapped</Tag> : null}
            {hasOpenSwap(s) ? <Tag tone="apricot">{SWAP_PENDING_LABEL}</Tag> : null}
            {locationTag ? (
              <View className={`self-start ${chipClasses(locationTag.bg)}`}>
                <Text className="text-[13px] font-medium text-un1t-text">{s.locations.name}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      {onShiftPress && !day.isPast && s.status !== 'swapped' ? (
        <Ionicons name="ellipsis-horizontal" size={18} color={colors.subtle} />
      ) : null}
    </Pressable>
  )
}

// Reusable week-panel renderer. Same shape used for "This week" and
// "Next week"; they stack vertically on mobile because the screen is
// too narrow for side-by-side, and visually segment by the title row.
// `showLocation` controls whether each shift row renders a small
// location tag; only shown for staff assigned to 2+ locations so
// single-location users don't see redundant chrome.
function WeekPanel({ title, startIso, endIso, shifts, showLocation, onShiftPress }) {
  const tz = useStudioZone()
  const days = buildWeek(startIso, shifts || [], tz)
  return (
    <View className="mb-5">
      <SectionTitle
        className="mb-1"
        right={<Text className="text-[15px] text-un1t-subtle">{rangeLabelFor(startIso, endIso)}</Text>}
      >
        {title}
      </SectionTitle>
      {days.map((day, idx) => (
        <DayRow key={day.iso} weekday={day.label} day={day} isLast={idx === days.length - 1}>
          {day.shifts.length === 0 ? (
            <Text className="text-[15px] text-un1t-subtle">Off</Text>
          ) : (
            day.shifts.map((s, i) => (
              <ShiftLine key={s.id} shift={s} day={day} first={i === 0} showLocation={showLocation} onShiftPress={onShiftPress} />
            ))
          )}
        </DayRow>
      ))}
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
      <Text className="text-[15px] text-un1t-subtle py-2 mb-3">No shifts in the next 7 weeks</Text>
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
          <View key={wIdx} className="mb-5">
            <SectionTitle
              className="mb-1"
              right={!isThisWeek ? (
                <Text className="text-[15px] text-un1t-subtle">
                  {shiftCount} shift{shiftCount === 1 ? '' : 's'}
                </Text>
              ) : null}
            >
              {weekHeader}
            </SectionTitle>

            {/* Day rows — only days that have shifts */}
            {shiftDays.map((day, dIdx) => (
              <DayRow key={day.iso} weekday={WEEKDAY_SHORT[day.weekday]} day={day} isLast={dIdx === shiftDays.length - 1}>
                {day.shifts.map((s, sIdx) => (
                  <ShiftLine key={s.id || sIdx} shift={s} day={day} first={sIdx === 0} showLocation={showLocation} onShiftPress={onShiftPress} />
                ))}
              </DayRow>
            ))}
          </View>
        )
      })}
    </View>
  )
}

// Week and Upcoming tabs. Internal value stays 'week'/'month'; the
// 'month' label reads "Upcoming" because that view now shows a rolling 7-week
// window (this week + next 6), not a calendar month.
const ROSTER_OPTS = [{ key: 'week', label: 'Week' }, { key: 'month', label: 'Upcoming' }]

function RosterToggle({ value, onChange }) {
  return (
    <View className="-mx-2 mt-3 mb-4">
      <Tabs tabs={ROSTER_OPTS} value={value} onChange={onChange} />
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
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }
  if (error) {
    return (
      <Notice
        tone="rose"
        title="Couldn't load Today"
        onAction={() => { setLoading(true); load().finally(() => setLoading(false)) }}
        actionLabel="Try again"
      >
        {error}
      </Notice>
    )
  }
  if (!data) {
    // Loaded with no error but no data — defensive empty state.
    return (
      <View className="py-8 items-center">
        <Text className="text-[15px] text-un1t-subtle">No data</Text>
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
      `${shiftTime(shift)} · ${shiftDurationHours(shift)}h\n\nYour hours are set by your manager. If you worked different hours, tell them.`,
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
        className="min-h-[56px] flex-row items-center gap-3 rounded-2xl bg-un1t-surface px-4 py-3 mt-4 active:bg-un1t-control-hover"
      >
        <Ionicons name={requestEntry.rowIcon} size={22} color={colors.accent} />
        <Text className="flex-1 text-row font-semibold text-un1t-text">{requestEntry.label}</Text>
        <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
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
          <View className="mb-3">
            {offered.map((s, i) => {
              const isLast = i === offered.length - 1
              const name = s.requester?.full_name || 'A colleague'
              const tpl = s.requester_shift?.shift_templates?.name || 'a shift'
              const when = swapShiftWhen(s.requester_shift)
              const awaiting = s.status === 'awaiting_approval'
              return (
                <RequestRow
                  key={s.id}
                  icon="swap-horizontal"
                  title={`${name} wants you to take ${tpl}`}
                  details={[when, s.reason ? `Reason: ${s.reason}` : null]}
                  isLast={isLast}
                  tags={awaiting ? <Tag tone="apricot">Awaiting manager</Tag> : null}
                  actions={awaiting ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      label="Withdraw"
                      onPress={() => mutateSwap(s.id, 'pending', 'withdraw')}
                      disabled={!!swapBusy}
                      loading={swapBusy === `${s.id}:withdraw`}
                    />
                  ) : (
                    <>
                      <Button
                        size="sm"
                        label="Accept"
                        onPress={() => mutateSwap(s.id, 'awaiting_approval', 'accept')}
                        disabled={!!swapBusy}
                        loading={swapBusy === `${s.id}:accept`}
                      />
                      <Button
                        variant="quietDanger"
                        size="sm"
                        label="Decline"
                        onPress={() => mutateSwap(s.id, 'rejected', 'decline')}
                        disabled={!!swapBusy}
                        loading={swapBusy === `${s.id}:decline`}
                      />
                    </>
                  )}
                />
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
          <View className="mb-3">
            {upForGrabs.map((o, i) => {
              const { title, when } = offerCardLines(o)
              return (
                <RequestRow
                  key={o.id}
                  icon="megaphone-outline"
                  title={title}
                  details={[when]}
                  isLast={i === upForGrabs.length - 1}
                  actions={(
                    <Button
                      size="sm"
                      label="Claim"
                      accessibilityLabel={`Claim ${title}, ${when}`}
                      onPress={() => claimOfferPress(o)}
                      disabled={!!swapBusy}
                      loading={swapBusy === `${o.id}:claim-offer`}
                    />
                  )}
                />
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
          <View className="mb-3">
            {openPool.map((s, i) => {
              const isLast = i === openPool.length - 1
              const name = s.requester?.full_name || 'A colleague'
              const tpl = s.requester_shift?.shift_templates?.name || 'Shift'
              const when = swapShiftWhen(s.requester_shift)
              return (
                <RequestRow
                  key={s.id}
                  icon="swap-horizontal"
                  title={`${name} · ${tpl}`}
                  details={[when]}
                  isLast={isLast}
                  actions={(
                    <Button
                      size="sm"
                      label="Claim"
                      onPress={() => mutateSwap(s.id, 'awaiting_approval', 'claim')}
                      disabled={!!swapBusy}
                      loading={swapBusy === `${s.id}:claim`}
                    />
                  )}
                />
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
          <View className="mb-3">
            {onTodayCoaches.map((c, i) => {
              const span = coachSpanLabel(c)
              return (
                <ListRow
                  key={c.profileId}
                  first={i === 0}
                  left={<Avatar name={c.name} size={40} />}
                  title={c.name}
                  detail={`${span ? `${span} · ` : ''}${c.count} shift${c.count === 1 ? '' : 's'}`}
                />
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
          accent={unreadInbox > 0 ? 'text-un1t-text' : 'text-un1t-subtle'}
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
        <View>
          {(myPostedSwaps || []).map((s, i) => {
            const shiftName = s.requester_shift?.shift_blocks?.shift_templates?.name
            const when = swapShiftWhen(postedSwapShift(s))
            const subtitle = shiftName && when
              ? `${shiftName} · ${when}`
              : `Posted ${studioDateLabel(s.created_at, tz)}`
            const isLast = i === (myPostedSwaps || []).length - 1 && !(myPendingTimeOff || []).length
            // CT-P3b — reflect the real status. awaiting_approval = a coach has
            // taken it and it's with a manager; pending = still open.
            const awaiting = s.status === 'awaiting_approval'
            return (
              <RequestRow
                key={s.id}
                icon="swap-horizontal"
                title="Swap posted"
                details={[subtitle]}
                isLast={isLast}
                tags={<Tag tone="apricot">{awaiting ? 'Awaiting manager' : 'Pending'}</Tag>}
                actions={(
                  <Button
                    variant="quietDanger"
                    size="sm"
                    label="Cancel"
                    accessibilityLabel={`Cancel swap, ${subtitle}`}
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
                  />
                )}
              />
            )
          })}
        </View>
      )}

      {/* My pending time-off — each row has a Cancel button */}
      {(myPendingTimeOff || []).length > 0 && (
        <View>
          {(myPendingTimeOff || []).map((t, i) => {
            const isLast = i === (myPendingTimeOff || []).length - 1
            return (
              <RequestRow
                key={t.id}
                icon="calendar-outline"
                title={`${t.type} · awaiting decision`}
                details={[t.start_date === t.end_date ? dateOnlyLabel(t.start_date) : `${dateOnlyLabel(t.start_date)} – ${dateOnlyLabel(t.end_date)}`]}
                isLast={isLast}
                tags={<Tag tone="apricot">Pending</Tag>}
                actions={(
                  <Button
                    variant="quietDanger"
                    size="sm"
                    label="Cancel"
                    accessibilityLabel={`Cancel ${t.type} request`}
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
                  />
                )}
              />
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
