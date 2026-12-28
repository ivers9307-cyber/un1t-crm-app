// Schedule tab — week strip + shifts list + floating Request Time Off.
//
// Architecture:
//   - useEffect loads the week's shifts whenever `weekAnchor` (the first
//     day of the visible week) or activeLocation changes.
//   - The week strip lets the user pick which day's shifts to view.
//   - Pull-to-refresh re-fetches.
//   - "Request Time Off" pushes the modal route.
//   - Long-pressing a shift row offers "Request Swap" (a swap modal).
//
// Performance: shifts are cheap (<= ~14 per week per user). No
// virtualisation needed — the FlatList is overkill for this size.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl,
  ActivityIndicator, Alert, Modal, KeyboardAvoidingView,
  Platform, Image,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import {
  weekStart, addDays, daysOfWeek, isoDate, parseIsoDate, DAY_LABELS,
  shortDate, timeRange, hoursBetween, studioTodayIso,
} from '../../../lib/dates'
import { zoneOfLocationRow } from '../../../lib/studio-zone'
import {
  getMyShifts, getTeamShifts, getMyTimeOff, createSwapRequest, adjustShiftAssignment,
  cancelTimeOffRequest,
} from '../../../lib/schedule-api'
import {
  applyWeekResult, TRANSPORT_ERROR, weekKey, lastGoodFor, isStaleResponse,
} from '../../../lib/schedule-refresh'
import { canMobile } from '../../../lib/permissions'
import { clashAnywayText } from 'shared/studio-travel'
import { useIsTablet } from '../../../lib/use-is-tablet'
import { effShiftStart, effShiftEnd, blockStart as blockDefaultStart, blockEnd as blockDefaultEnd, teamRosterForDay, initials } from '../../../lib/schedule-team'
import { canAdjustShiftTimes, canCancelTimeOff, MANAGER_ROLES, scheduleViewFromParam } from '../../../lib/schedule-manage'
import { myLeaveCancelOutcome } from '../../../lib/my-leave'
import { hasOpenSwap, swapShiftWhen, swapPostedCopy, canOfferSwap, SWAP_PENDING_LABEL, SWAP_ALREADY_OPEN_MESSAGE } from '../../../lib/swap-cards'
import { createInFlightGuard } from '../../../lib/swap-flow'
import LeaveFloatingButtons from '../../../components/LeaveFloatingButtons'
import ManageMode from '../../../components/schedule/ManageMode'
import CalendarSubscribeRow from '../../../components/schedule/CalendarSubscribeRow'
import MyAvailabilityRow from '../../../components/schedule/MyAvailabilityRow'
// LEAVE.2 — one label per leave type (unpaid/other used to read "Time off").
import { timeOffLeaveLabel } from 'shared/time-off'
import { briefingOf } from 'shared/shift-briefing'
import ArrivalLine from '../../../components/schedule/ArrivalLine'
import { arrivalHelpFor, ARRIVAL_WORDS } from '../../../lib/shift-arrival'
import { colors } from '../../../lib/colors'

// ROSTER-FIX.3 — MANAGER_ROLES comes from lib/schedule-manage, the module that
// already owns canAdjustShiftTimes. It was duplicated here (a HOTFIX for
// shared/permissions.js not exporting the name), and two copies of a role list
// that gates an edit the route will 403 is one copy too many.
const isManagerRole = (role) => MANAGER_ROLES.includes(role)

function WeekStrip({ anchor, selected, onSelect, byDate }) {
  const days = daysOfWeek(anchor)
  return (
    <View className="flex-row justify-between px-1">
      {days.map((d, i) => {
        const iso = isoDate(d)
        const isSel = iso === isoDate(selected)
        const count = (byDate[iso] || []).length
        return (
          <Pressable
            key={iso}
            onPress={() => onSelect(d)}
            className={`flex-1 mx-0.5 items-center py-2 rounded-xl ${isSel ? 'bg-un1t-accent' : 'bg-un1t-surface border border-un1t-border'}`}
          >
            <Text className={`text-[13px] font-medium ${isSel ? 'text-un1t-bg' : 'text-un1t-subtle'}`}>
              {DAY_LABELS[i]}
            </Text>
            <Text className={`text-lg font-semibold ${isSel ? 'text-un1t-bg' : 'text-un1t-text'}`}>
              {d.getDate()}
            </Text>
            {count > 0 && (
              <View className={`mt-0.5 w-1.5 h-1.5 rounded-full ${isSel ? 'bg-un1t-bg' : 'bg-un1t-accent'}`} />
            )}
          </Pressable>
        )
      })}
    </View>
  )
}

// STUDIO-IPAD.2 — compact shift card used by the iPad WeekGridView.
// Same shift, same actions, just squeezed into a column-width card
// instead of a full-width row. The iPhone ShiftRow below stays
// untouched so phone users see no change.
// effShiftStart / effShiftEnd now live in ../../lib/schedule-team (imported
// above) — single definition shared with the Team sort helper.

function ShiftCard({ shift, onPress, onLongPress, teamMode, selfId, nowMs, arrivalStale }) {
  const tpl = shift.shift_templates
  const effStart = effShiftStart(shift)
  const effEnd = effShiftEnd(shift)
  const adjusted = !!(shift.start_time_override || shift.end_time_override)
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={400}
      className="bg-un1t-surface border border-un1t-border rounded-xl p-2.5 mb-2 active:opacity-70"
    >
      {teamMode && (
        <Text className="text-sm font-semibold text-un1t-text" numberOfLines={1}>
          {shift.profiles?.full_name?.split(' ')[0] || 'Unknown'}
          {shift.profile_id === selfId ? ' (You)' : ''}
        </Text>
      )}
      <Text
        className={teamMode
          ? 'text-[13px] text-un1t-subtle mt-0.5'
          : 'text-sm font-semibold text-un1t-text'}
        numberOfLines={1}
      >
        {tpl?.name || 'Shift'}
      </Text>
      <Text className="text-[13px] text-un1t-subtle mt-0.5">
        {timeRange(effStart, effEnd)}
      </Text>
      {/* ARRIVALSHOW.1 — own shifts only (Me grid); the Team grid never shows arrivals. */}
      {!teamMode && <ArrivalLine shift={shift} nowMs={nowMs} stale={arrivalStale} compact />}
      <View className="flex-row flex-wrap gap-1 mt-1.5">
        {adjusted && (
          <View className="px-1.5 py-0.5 rounded-full bg-tone-apricot">
            <Text className="text-[13px] text-tone-apricot-ink font-bold">Adj</Text>
          </View>
        )}
        {shift.published === false && (
          <View className="px-1.5 py-0.5 rounded-full bg-tone-apricot">
            <Text className="text-[13px] text-tone-apricot-ink font-medium">Draft</Text>
          </View>
        )}
        {shift.status === 'swapped' && (
          <View className="px-1.5 py-0.5 rounded-full bg-un1t-selected">
            <Text className="text-[13px] text-un1t-accent-hover font-medium">Swap</Text>
          </View>
        )}
        {hasOpenSwap(shift) && (
          <View className="px-1.5 py-0.5 rounded-full bg-tone-apricot">
            <Text className="text-[13px] text-tone-apricot-ink font-medium">{SWAP_PENDING_LABEL}</Text>
          </View>
        )}
      </View>
    </Pressable>
  )
}

// STUDIO-IPAD.2 — 7-column week grid for iPad. Replaces the phone's
// WeekStrip + single-day list with a glanceable whole-week view so
// the coach doesn't have to tap through each day. Each column owns
// its own day's shifts + any active leave marker; today's column is
// highlighted.
//
// Per-column shift cards reuse the same onPress / onLongPress
// handlers as the phone's ShiftRow, so adjust + swap flows work
// identically.
function WeekGridView({ anchor, shiftsByDate, timeOff, todayIso, canAdjust, openAdjust, requestSwap, teamMode, selfId, nowMs, arrivalStale }) {
  const days = daysOfWeek(anchor)
  return (
    <View className="flex-row gap-2">
      {days.map((d, i) => {
        const iso = isoDate(d)
        const dayShifts = (shiftsByDate[iso] || []).slice().sort((a, b) =>
          (effShiftStart(a) || '').localeCompare(effShiftStart(b) || ''))
        const dayLeave = timeOff.filter(t =>
          t.start_date <= iso && t.end_date >= iso &&
          (t.status === 'approved' || t.status === 'pending'))
        const isToday = iso === todayIso
        return (
          <View key={iso} className="flex-1 min-w-0">
            <View className={`items-center py-2 mb-2 rounded-xl ${isToday ? 'bg-un1t-accent' : 'bg-un1t-surface border border-un1t-border'}`}>
              <Text className={`text-[13px] font-medium ${isToday ? 'text-un1t-bg' : 'text-un1t-subtle'}`}>
                {DAY_LABELS[i]}
              </Text>
              <Text className={`text-lg font-semibold ${isToday ? 'text-un1t-bg' : 'text-un1t-text'}`}>
                {d.getDate()}
              </Text>
            </View>
            {dayLeave.map(t => (
              <View key={t.id} className="bg-tone-apricot border border-tone-apricot rounded-xl p-2 mb-2">
                <Text className="text-[13px] font-semibold text-tone-apricot-ink" numberOfLines={1}>
                  {timeOffLeaveLabel(t.type)}
                </Text>
                {t.status === 'pending' && (
                  <Text className="text-[13px] text-tone-apricot-ink mt-0.5">{t.expired ? 'Expired' : 'Pending'}</Text>
                )}
              </View>
            ))}
            {dayShifts.length === 0 && dayLeave.length === 0 ? (
              <Text className="text-[13px] text-un1t-muted italic text-center py-3">—</Text>
            ) : null}
            {dayShifts.map(s => (
              <ShiftCard
                key={s.id}
                shift={s}
                teamMode={teamMode}
                selfId={selfId}
                nowMs={nowMs}
                arrivalStale={arrivalStale}
                onPress={teamMode ? undefined : (canAdjust(s) ? () => openAdjust(s) : undefined)}
                onLongPress={teamMode ? undefined : () => requestSwap(s)}
              />
            ))}
          </View>
        )
      })}
    </View>
  )
}

// Team mode — one rostered colleague's shift for the selected day.
// Read-only (no adjust / swap). Avatar with initials fallback, name with a
// "You" chip for the signed-in user, shift name + time, role chip.
function TeamShiftRow({ shift }) {
  const tpl = shift.shift_templates
  const p = shift.profiles || {}
  const effStart = effShiftStart(shift)
  const effEnd = effShiftEnd(shift)
  const hours = hoursBetween(effStart, effEnd)
  const role = (p.role || '').replace(/_/g, ' ')
  return (
    <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-2 flex-row items-center">
      <View className="w-10 h-10 rounded-full bg-un1t-border items-center justify-center mr-3 overflow-hidden">
        {p.avatar_url
          ? <Image source={{ uri: p.avatar_url }} style={{ width: 40, height: 40 }} />
          : <Text className="text-sm font-semibold text-un1t-text">{initials(p.full_name)}</Text>}
      </View>
      <View className="flex-1">
        <View className="flex-row items-center">
          <Text className="text-base font-semibold text-un1t-text" numberOfLines={1}>
            {p.full_name || 'Unknown'}
          </Text>
          {shift.isSelf && (
            <View className="ml-2 px-2 py-0.5 rounded-full bg-un1t-accent">
              <Text className="text-[13px] font-bold text-un1t-bg">You</Text>
            </View>
          )}
        </View>
        <View className="flex-row items-center mt-0.5">
          <Ionicons name="time-outline" size={13} color={colors.subtle} />
          <Text className="text-sm text-un1t-subtle ml-1" numberOfLines={1}>
            {tpl?.name ? `${tpl.name} · ` : ''}{timeRange(effStart, effEnd)} · {hours}h
          </Text>
        </View>
      </View>
      {role ? (
        <View className="ml-2 px-2 py-0.5 rounded-full bg-un1t-border">
          <Text className="text-[13px] font-medium capitalize text-un1t-subtle">{role}</Text>
        </View>
      ) : null}
    </View>
  )
}

function ShiftRow({ shift, onPress, onLongPress, onSwap, nowMs, arrivalStale }) {
  const tpl = shift.shift_templates
  // Override-aware effective times. mig 099/100 mirror trigger
  // pushes assignment-level overrides into the legacy shifts row,
  // so this works for the partial-shift case automatically.
  const effStart = effShiftStart(shift)
  const effEnd = effShiftEnd(shift)
  const hours = hoursBetween(effStart, effEnd)
  const adjusted = !!(shift.start_time_override || shift.end_time_override)
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={400}
      className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-2 active:opacity-70"
    >
      <View className="flex-row items-center justify-between mb-1">
        <Text className="flex-1 mr-2 text-base font-semibold text-un1t-text">
          {tpl?.name || 'Shift'}
        </Text>
        <View className="flex-row flex-wrap justify-end shrink gap-1.5">
          {adjusted && (
            <View className="px-2 py-0.5 rounded-full bg-tone-apricot">
              <Text className="text-[13px] text-tone-apricot-ink font-bold">Adjusted</Text>
            </View>
          )}
          {shift.published === false && (
            <View className="px-2 py-0.5 rounded-full bg-tone-apricot">
              <Text className="text-[13px] text-tone-apricot-ink font-medium">Draft</Text>
            </View>
          )}
          {shift.status === 'swapped' && (
            <View className="px-2 py-0.5 rounded-full bg-un1t-selected">
              <Text className="text-[13px] text-un1t-accent-hover font-medium">Swapped</Text>
            </View>
          )}
          {hasOpenSwap(shift) && (
            <View className="px-2 py-0.5 rounded-full bg-tone-apricot">
              <Text className="text-[13px] text-tone-apricot-ink font-medium">{SWAP_PENDING_LABEL}</Text>
            </View>
          )}
        </View>
      </View>
      <View className="flex-row items-center">
        <Ionicons name="time-outline" size={14} color={colors.subtle} />
        <Text className="text-sm text-un1t-subtle ml-1 flex-1">
          {timeRange(effStart, effEnd)} · {hours}h
        </Text>
        {/* PHONEHOME.1 (audit 3.9) — swap was a long-press only. */}
        {onSwap && canOfferSwap(shift, nowMs) ? (
          <Pressable
            onPress={onSwap}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Request a swap for ${tpl?.name || 'this shift'}`}
            className="flex-row items-center px-2.5 py-1 rounded-full border border-un1t-border active:opacity-70"
          >
            <Ionicons name="swap-horizontal-outline" size={13} color={colors.text} />
            <Text className="text-[13px] font-medium text-un1t-text ml-1">Swap</Text>
          </Pressable>
        ) : null}
      </View>
      {/* ARRIVALSHOW.1 — what the app recorded as your arrival (arrived_at,
          never the Adjusted paid time below). */}
      <ArrivalLine shift={shift} nowMs={nowMs} stale={arrivalStale} />
      {adjusted && (
        // MOBILESCHED.2 — the /shifts row carries the block's time as
        // block_start_time (no top-level start_time), so this read the
        // template's hours and labelled them the block default.
        <Text className="text-[13px] text-un1t-subtle mt-0.5 italic">
          Block default {timeRange(blockDefaultStart(shift), blockDefaultEnd(shift))}
          {shift.partial_reason ? ` · ${shift.partial_reason}` : ''}
        </Text>
      )}
      {shift.notes && (
        <Text className="text-[13px] text-un1t-subtle mt-1.5">{shift.notes}</Text>
      )}
      {/* BLOCKEDIT.1 — the manager's note for the coaches on this shift
          (GET /api/schedule/shifts carries it on every row). */}
      {briefingOf(shift) ? (
        <View className="flex-row items-start mt-1.5">
          <Ionicons name="document-text-outline" size={13} color={colors.subtle} />
          <Text className="text-[13px] text-un1t-text ml-1 flex-1" numberOfLines={3}>{briefingOf(shift)}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}

export default function Schedule() {
  const { activeLocation, profile } = useAuth()
  const router = useRouter()
  const isTablet = useIsTablet()
  // NOTIF.4 — optional `?date=YYYY-MM-DD` deep-link param (set by
  // lib/notification-nav.js for schedule_published / schedule_updated /
  // shift_adjusted pushes) preselects the affected week + day instead of
  // landing on the current week. Absent/malformed values are ignored
  // (parseIsoDate returns null → today). Normalised to a string so the
  // sync effect below can key on a stable primitive.
  const params = useLocalSearchParams()
  const dateParam = typeof params.date === 'string' ? params.date : ''
  // RUNWAY.1 — optional ?view=manage (roster_runway push / Studio chip).
  const viewParam = typeof params.view === 'string' ? params.view : ''
  const [anchor, setAnchor] = useState(() => weekStart(parseIsoDate(dateParam) || new Date()))
  const [selected, setSelected] = useState(() => parseIsoDate(dateParam) || new Date())
  const [shifts, setShifts] = useState([])
  const [timeOff, setTimeOff] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [view, setView] = useState(() => scheduleViewFromParam(viewParam, profile?.role) || 'me') // 'me' | 'team' | 'manage'
  const [manageRefreshKey, setManageRefreshKey] = useState(0)

  // A push tap can re-target an already-mounted tab (router.push just
  // updates the search params), so jump the visible week/day whenever the
  // param changes — the initialisers above only cover first mount.
  useEffect(() => {
    const d = parseIsoDate(dateParam)
    if (!d) return
    setAnchor(weekStart(d))
    setSelected(d)
  }, [dateParam])

  const start = useMemo(() => isoDate(anchor), [anchor])
  const end = useMemo(() => isoDate(addDays(anchor, 6)), [anchor])

  // ROSTER-FIX.7 — the last-good rows live in a ref as well as state so
  // fetchWeek can read them WITHOUT listing `shifts`/`timeOff` in its
  // dependency array (which would re-create the callback on every load and
  // spin the useEffect below forever).
  //
  // ROSTER-FIX.7g — and the ref is KEYED, because "last good" is only good for
  // the question it answered. A studio switch, a "View as user" profile swap, a
  // week page or a Me/Team flip all make the rows in hand somebody else's, so a
  // transport-level failure on the FIRST fetch in the new context must fall
  // back to nothing rather than replay another studio's roster (or another
  // user's week) under the new header. weekKey/lastGoodFor own that rule and
  // are tested in mobile/lib/schedule-refresh.test.js; the screen only obeys it.
  const lastGood = useRef({ key: null, shifts: [], timeOff: [] })
  const key = useMemo(
    () => weekKey({ locationId: activeLocation?.id, profileId: profile?.id, weekStartIso: start, view }),
    [activeLocation?.id, profile?.id, start, view]
  )
  // ROSTER-FIX.7g — in-flight sequencing. The load effect, the focus effect and
  // pull-to-refresh can all have a fetch in the air at once; without a stamp the
  // response that resolves LAST wins the screen even when it answers the older
  // question. See isStaleResponse.
  const reqId = useRef(0)
  const commit = useCallback((k, rows, off) => {
    lastGood.current = { key: k, shifts: rows, timeOff: off }
    setShifts(rows)
    setTimeOff(off)
  }, [])

  const fetchWeek = useCallback(async () => {
    if (!profile || !activeLocation) return
    const mine = ++reqId.current
    setError(null)
    if (view === 'manage') {
      // ManageMode self-fetches the roster. ROSTER-FIX.7 — clear the Me/Team
      // rows EXPLICITLY: the old bare `return` left the previous view's week
      // in state, so the week strip under Manage still dotted the days of a
      // roster nobody was looking at, and switching back painted a stale week
      // before the refetch landed.
      commit(key, [], [])
      return
    }
    if (view === 'team') {
      // Team: the whole location's roster for the week (no profile_id). No
      // time-off in Team mode — it shows who's working, not who's off.
      const shiftsRes = await getTeamShifts({
        locationId: activeLocation.id,
        startDate: start,
        endDate: end,
      })
      if (isStaleResponse(reqId.current, mine)) return
      const applied = applyWeekResult(lastGoodFor(lastGood.current, key), shiftsRes, { fallbackError: 'Failed to load roster' })
      commit(key, applied.shifts, [])
      setError(applied.error)
      return
    }
    const [shiftsRes, timeOffRes] = await Promise.all([
      getMyShifts({
        locationId: activeLocation.id,
        profileId: profile.id,
        startDate: start,
        endDate: end,
        withArrivals: true,
      }),
      getMyTimeOff({
        locationId: activeLocation.id,
        profileId: profile.id,
      }),
    ])
    if (isStaleResponse(reqId.current, mine)) return
    const appliedShifts = applyWeekResult(lastGoodFor(lastGood.current, key), shiftsRes, { fallbackError: 'Failed to load shifts' })
    // ROSTER-FIX.7 — a time-off failure used to be swallowed: the list simply
    // emptied and the coach read that as "no leave booked". It reports now,
    // and a transport blip keeps the leave rows the same way it keeps shifts.
    const appliedTimeOff = applyWeekResult(lastGoodFor(lastGood.current, key, 'timeOff'), timeOffRes, { fallbackError: 'Failed to load time off' })
    commit(key, appliedShifts.shifts, appliedTimeOff.shifts)
    setError(appliedShifts.error || appliedTimeOff.error)
  }, [profile, activeLocation, start, end, view, key, commit])

  useEffect(() => {
    setLoading(true)
    fetchWeek().finally(() => setLoading(false))
  }, [fetchWeek])

  // Re-fetch on tab focus so the week reflects changes made elsewhere (a
  // manager adjusting your shift on web, or a "View as user" switch) without
  // needing a manual pull-to-refresh. Silent — no loading spinner.
  useFocusEffect(useCallback(() => { fetchWeek() }, [fetchWeek]))

  // If the effective role loses manager rights while in Manage mode (e.g. a
  // master starts "View as user" on a staff member), drop back to Me so the
  // manager-only UI/calls never render for a non-manager identity.
  useEffect(() => {
    if (view === 'manage' && !isManagerRole(profile?.role)) setView('me')
  }, [profile?.role, view])

  // RUNWAY.1 — a push tap can re-target this mounted tab with ?view=manage.
  // scheduleViewFromParam returns null for a non-manager, so this can never
  // fight the effect above.
  useEffect(() => {
    const v = scheduleViewFromParam(viewParam, profile?.role)
    if (v) setView(v)
  }, [viewParam, profile?.role])

  async function onRefresh() {
    setRefreshing(true)
    await fetchWeek()
    setRefreshing(false)
  }

  // Index shifts by ISO date for quick day selection.
  const shiftsByDate = useMemo(() => {
    const idx = {}
    for (const s of shifts) {
      const d = s.shift_date
      if (!idx[d]) idx[d] = []
      idx[d].push(s)
    }
    return idx
  }, [shifts])

  const selectedIso = isoDate(selected)
  // ROSTER-FIX.1 — sort on the EFFECTIVE start. The API row has no top-level
  // start_time (see src/lib/roster-read.js#toApiShiftRow), so this compared
  // '' with '' and the day list came back in whatever order the API returned.
  const todays = (shiftsByDate[selectedIso] || []).slice().sort((a, b) =>
    (effShiftStart(a) || '').localeCompare(effShiftStart(b) || '')
  )

  // Team mode: everyone rostered on the selected day (sorted + self-marked).
  const teamToday = useMemo(
    () => (view === 'team' ? teamRosterForDay(shifts, selectedIso, profile?.id) : []),
    [view, shifts, selectedIso, profile?.id]
  )

  // Time-off rows that touch the selected day. Useful in-context cue
  // for staff: "your week off, no shifts because you requested leave".
  const todaysLeave = timeOff.filter(t =>
    t.start_date <= selectedIso && t.end_date >= selectedIso &&
    (t.status === 'approved' || t.status === 'pending')
  )

  // Adjust modal state — open via ShiftRow onPress.
  const [adjustingShift, setAdjustingShift] = useState(null)

  // ROSTER-FIX.3 (D3) — managers only. A coach used to be able to adjust
  // their own shift here; the paid window is a manager's to set, so the
  // affordance is gone for coaches and the route 403s them anyway.
  function canAdjust(shift) {
    return canAdjustShiftTimes(profile, shift)
  }

  // ROSTER-FIX.7 — a coach could raise a time-off request from here but never
  // withdraw one: the only route to a mistaken request was asking a manager to
  // reject it. `PUT /api/schedule/time-off/[id]` has always accepted a
  // self-cancel while the row is pending; canCancelTimeOff mirrors that gate.
  // ROSTER-FIX.7f — through cancelTimeOffRequest, not respondToTimeOff: the
  // wire call is the same PUT, but "respond" reads as a manager's decision on
  // someone else's request, and this is the coach withdrawing their own.
  function cancelLeaveRequest(row) {
    Alert.alert(
      'Cancel this request?',
      'Your request will be withdrawn. You can raise a new one at any time.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel request',
          style: 'destructive',
          onPress: async () => {
            const res = await cancelTimeOffRequest(row.id, activeLocation?.id)
            // LEAVECANCEL.1 — same words as My leave, and not only failures: a
            // manager's cancel landing on just-approved leave succeeds WITHOUT
            // cancelling (an owner was asked), and that has to be said.
            const outcome = myLeaveCancelOutcome(res)
            if (outcome) Alert.alert(outcome.title, outcome.message)
            // ROSTER-FIX.7h — refetch EITHER WAY, not only on success. The
            // common failure here is "no longer pending": a manager approved or
            // rejected the request while the card sat on screen, so the row the
            // coach just tried to withdraw is stale and the alert alone leaves
            // it there, inviting the same tap again. The refetch replaces it
            // with the decision that actually happened.
            fetchWeek()
          },
        },
      ]
    )
  }

  // COVERLOOP.2 — one post at a time: a second confirm while the first POST is
  // in flight earned a 409 straight after the success.
  const swapPostGuard = useRef(null)
  if (swapPostGuard.current === null) swapPostGuard.current = createInFlightGuard()

  function requestSwapForShift(shift) {
    // RETIRE-SHIFTS-MIRROR.5c — swaps now key off the shift_assignment id
    // (stitched into the GET /shifts row), not the legacy shifts.id.
    if (!shift.shift_assignment_id) {
      Alert.alert('Can’t post', 'This shift can’t be swapped.')
      return
    }
    // COVERLOOP.2 — open_swap_status comes from GET /api/schedule/shifts (own
    // rows only). One open swap per shift: say so rather than earn the 409.
    if (hasOpenSwap(shift)) {
      Alert.alert(shift.shift_templates?.name || 'Shift', SWAP_ALREADY_OPEN_MESSAGE)
      return
    }
    const when = swapShiftWhen(shift)
    Alert.alert(
      'Request swap?',
      `Post ${shift.shift_templates?.name || 'this shift'}${when ? ` on ${when}` : ''} for someone else to take?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Post for swap',
          // run() releases the latch whatever happens inside, including a
          // throw while the request is being built. locationId is only the
          // x-active-location override (the server takes the studio from the
          // shift), so no active location still posts and still answers.
          onPress: () => swapPostGuard.current.run(async () => {
            const res = await createSwapRequest({
              requesterShiftId: shift.shift_assignment_id,
              locationId: activeLocation?.id,
            })
            if (res.success) {
              // Same words as the Dashboard: coaches who can cover are told too.
              const done = swapPostedCopy(null)
              Alert.alert(done.title, done.message)
              fetchWeek()
            } else {
              Alert.alert('Couldn’t post', res.error || 'Unknown error')
            }
          }),
        },
      ]
    )
  }

  // ARRIVALSHOW.1 — "now" for the arrival lines, read at render. The tab
  // refetches (and so re-renders) on every focus, so no ticking timer.
  // Review 2 — rows kept through a failed refresh (the amber TRANSPORT_ERROR
  // bar) are stale: a stamp may have landed since, so they never claim absence.
  const nowMs = Date.now()
  const arrivalStale = error === TRANSPORT_ERROR
  const arrivalHelp = view === 'me' && !loading
    ? arrivalHelpFor(isTablet ? shifts : todays, nowMs, { stale: arrivalStale })
    : null

  return (
    <View className="flex-1 bg-un1t-bg">
      <ScrollView
        contentContainerClassName="px-4 pt-4 pb-32"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
      >
        {/* Me / Team [/ Manage] segmented control */}
        <View className="flex-row bg-un1t-surface border border-un1t-border rounded-xl p-1 mb-4">
          {(isManagerRole(profile?.role)
            ? [['me', 'Me'], ['team', 'Team'], ['manage', 'Manage']]
            : [['me', 'Me'], ['team', 'Team']]
          ).map(([val, label]) => {
            const active = view === val
            return (
              <Pressable
                key={val}
                onPress={() => setView(val)}
                className={`flex-1 items-center py-2 rounded-lg ${active ? 'bg-un1t-accent' : ''}`}
              >
                <Text className={`text-sm font-semibold ${active ? 'text-un1t-bg' : 'text-un1t-subtle'}`}>
                  {label}
                </Text>
              </Pressable>
            )
          })}
        </View>

        {/* Week header */}
        <View className="flex-row items-center justify-between mb-3">
          {/* PHONEHOME.1 — the arrows move the selected day with the week;
              they used to leave it behind, so the new week read "No shifts". */}
          <Pressable
            onPress={() => { setAnchor(addDays(anchor, -7)); setSelected(addDays(selected, -7)) }}
            accessibilityRole="button"
            accessibilityLabel="Previous week"
            className="p-2 -ml-2"
          >
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
          <Pressable
            onPress={() => {
              const today = new Date()
              setAnchor(weekStart(today))
              setSelected(today)
            }}
            className="px-3 py-1 rounded-full bg-un1t-surface border border-un1t-border"
          >
            <Text className="text-sm font-medium text-un1t-text">
              {shortDate(anchor)} – {shortDate(addDays(anchor, 6))}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => { setAnchor(addDays(anchor, 7)); setSelected(addDays(selected, 7)) }}
            accessibilityRole="button"
            accessibilityLabel="Next week"
            className="p-2 -mr-2"
          >
            <Ionicons name="chevron-forward" size={22} color={colors.text} />
          </Pressable>
        </View>

        {/* STUDIO-IPAD.2 — iPad shows the whole week as a 7-column grid
            so the coach doesn't have to tap through each day. iPhone
            keeps the WeekStrip + single-day list (it'd be unreadably
            cramped at 7 narrow columns on a 390pt iPhone screen). */}
        {!isTablet && (
          <WeekStrip anchor={anchor} selected={selected} onSelect={setSelected} byDate={shiftsByDate} />
        )}

        {!isTablet && (
          <Text className="text-[13px] text-un1t-subtle mt-6 mb-2 px-1">
            {selected.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
        )}

        {/* ROSTER-FIX.7 — the stale-week notice is amber, not red: the rows
            below it are real, just not freshly fetched. A red "failed" bar
            over a correct roster reads as "none of this is trustworthy". */}
        {error ? (
          <View className={error === TRANSPORT_ERROR
            ? 'bg-tone-apricot border border-tone-apricot rounded-xl p-3 mb-3'
            : 'bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3'}>
            <Text className={error === TRANSPORT_ERROR ? 'text-tone-apricot-ink text-sm' : 'text-un1t-danger text-sm'}>{error}</Text>
          </View>
        ) : null}

        {view === 'manage' ? (
          <ManageMode
            activeLocation={activeLocation}
            weekStart={start}
            weekEnd={end}
            selectedIso={selectedIso}
            selectedLabel={selected.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
            refreshKey={manageRefreshKey}
            onAdjust={setAdjustingShift}
          />
        ) : loading ? (
          <View className="py-12 items-center">
            <ActivityIndicator />
          </View>
        ) : isTablet ? (
          <View className="mt-2">
            <WeekGridView
              anchor={anchor}
              shiftsByDate={shiftsByDate}
              timeOff={view === 'team' ? [] : timeOff}
              todayIso={studioTodayIso(zoneOfLocationRow(activeLocation))}
              canAdjust={canAdjust}
              openAdjust={setAdjustingShift}
              requestSwap={requestSwapForShift}
              teamMode={view === 'team'}
              selfId={profile?.id}
              nowMs={nowMs}
              arrivalStale={arrivalStale}
            />
          </View>
        ) : view === 'team' ? (
          <>
            {teamToday.length === 0 ? (
              <View className="py-10 items-center">
                <Ionicons name="people-outline" size={28} color={colors.subtle} />
                <Text className="text-sm text-un1t-subtle mt-2">
                  No one’s rostered on {selected.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric' })}.
                </Text>
              </View>
            ) : (
              teamToday.map(s => <TeamShiftRow key={s.id} shift={s} />)
            )}
          </>
        ) : (
          <>
            {todaysLeave.map(t => (
              <View key={t.id} className="bg-tone-apricot border border-tone-apricot rounded-2xl p-4 mb-2">
                <Text className="text-sm font-semibold text-tone-apricot-ink">
                  {timeOffLeaveLabel(t.type)}
                  {t.expired ? ' · expired' : t.status === 'pending' ? ' · pending' : ''}
                </Text>
                {t.reason && <Text className="text-[13px] text-tone-apricot-ink mt-1">{t.reason}</Text>}
                {canCancelTimeOff(t, profile) && (
                  <Pressable
                    onPress={() => cancelLeaveRequest(t)}
                    hitSlop={8}
                    className="self-start mt-2.5 px-3 py-1.5 rounded-full bg-un1t-surface border border-tone-apricot active:opacity-70"
                  >
                    <Text className="text-[13px] font-semibold text-tone-apricot-ink">Cancel request</Text>
                  </Pressable>
                )}
              </View>
            ))}

            {todays.length === 0 && todaysLeave.length === 0 && (
              <View className="py-10 items-center">
                <Ionicons name="cafe-outline" size={28} color={colors.subtle} />
                <Text className="text-sm text-un1t-subtle mt-2">No shifts today.</Text>
              </View>
            )}

            {todays.map(s => (
              <ShiftRow
                key={s.id}
                shift={s}
                onPress={canAdjust(s) ? () => setAdjustingShift(s) : undefined}
                onLongPress={() => requestSwapForShift(s)}
                onSwap={() => requestSwapForShift(s)}
                nowMs={nowMs}
                arrivalStale={arrivalStale}
              />
            ))}
            {todays.length > 0 && (
              <Text className="text-[13px] text-un1t-muted text-center mt-1">
                {isManagerRole(profile?.role)
                  ? 'Tap to adjust times. Swap posts a shift for someone else to take.'
                  : 'Swap posts a shift for someone else to take. Your hours are set by your manager — if you worked different hours, tell them.'}
              </Text>
            )}
          </>
        )}

        {/* ARRIVALSHOW.1 — what the arrival lines are, once, when one shows. */}
        {arrivalHelp ? (
          <Text className="text-[13px] text-un1t-muted text-center mt-2 px-4">{ARRIVAL_WORDS.help}</Text>
        ) : null}

        {/* ICSFEED.1 — own published shifts in the coach's calendar app. Me view only, phone and iPad. */}
        {view === 'me' && <CalendarSubscribeRow />}
        {/* AVAIL.2 — when the coach can't work. Me view, phone and iPad, every role. */}
        {view === 'me' && <MyAvailabilityRow onPress={() => router.push('/schedule/availability')} />}
      </ScrollView>

      {/* Floating Request Time Off button — MOBILE-PERMS: gated on the
          `time_off` mobile toggle (distinct from `schedule`, which only
          shows the roster). Default on for every role, so this stays
          visible unless an admin turns time-off off for the user. */}
      {canMobile(profile, 'time_off', activeLocation) && (
        <LeaveFloatingButtons
          employmentType={profile?.employment_type}
          onRequest={(target) => router.push(target)}
          onMyLeave={() => router.push('/schedule/my-leave')}
        />
      )}
      {/* LEAVEPHONE.1 — "My leave" (the coach's own requests, with the
          manager's reply) sits beside it under the same gate; the pair lives
          in components/LeaveFloatingButtons so the two can never overlap. */}

      {/* Adjust modal — partial-shift override editor (mig 099/100). */}
      <AdjustSheet
        shift={adjustingShift}
        onClose={() => setAdjustingShift(null)}
        onSaved={() => { setAdjustingShift(null); fetchWeek(); setManageRefreshKey((k) => k + 1) }}
        locationId={activeLocation?.id}
      />
    </View>
  )
}

// AdjustSheet — modal time-override editor for a single shift.
// Uses the shift's shift_assignment_id (stitched in by the
// /api/schedule/shifts route) to PUT to the assignments endpoint.
// Server emits a push to the coach if a manager (not self) changed
// the override.
function AdjustSheet({ shift, onClose, onSaved, locationId }) {
  // ROSTER-FIX.1 — `block_start_time` is the block's OWN time; the template
  // default is only a fallback. Comparing an edit against the template meant a
  // block whose time a manager had moved silently saved `null` (= inherit the
  // template) instead of the coach's actual window.
  const blockStart = (blockDefaultStart(shift) || '').slice(0, 5)
  const blockEnd = (blockDefaultEnd(shift) || '').slice(0, 5)
  const initialStart = (shift?.start_time_override || '').slice(0, 5) || blockStart
  const initialEnd = (shift?.end_time_override || '').slice(0, 5) || blockEnd

  const [start, setStart] = useState(initialStart)
  const [end, setEnd] = useState(initialEnd)
  const [reason, setReason] = useState(shift?.partial_reason || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Reset fields whenever a new shift is opened.
  useEffect(() => {
    if (!shift) return
    setStart((shift.start_time_override || '').slice(0, 5) || (blockDefaultStart(shift) || '').slice(0, 5))
    setEnd((shift.end_time_override || '').slice(0, 5) || (blockDefaultEnd(shift) || '').slice(0, 5))
    setReason(shift.partial_reason || '')
    setError(null)
  }, [shift])

  if (!shift) return null
  const hasOverride = !!(shift.start_time_override || shift.end_time_override)

  async function save() {
    setError(null)
    if (start === end) {
      setError('Start and end cannot be identical.')
      return
    }
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) {
      setError('Use HH:MM format (24-hour).')
      return
    }
    await submit({
      // Pass null to inherit the block default — saves a roundtrip
      // on payroll mid-run if someone walked back from an override.
      startTime: start === blockStart ? null : start,
      endTime: end === blockEnd ? null : end,
      reason: reason.trim() || null,
    }, 'Save failed')
  }

  async function clearOverride() {
    setError(null)
    await submit({ startTime: null, endTime: null, reason: null }, 'Clear failed')
  }

  // CROSSGAP.1 — new hours that clash with another shift (here or at the
  // other studio) ask first, in the server's sentence, and resend on yes.
  async function submit(hours, failed, { confirmClashes = false } = {}) {
    setSaving(true)
    const r = await adjustShiftAssignment(shift.shift_assignment_id, { ...hours, locationId, confirmClashes })
    setSaving(false)
    if (!r.success && r.code === 'shift_clash' && !confirmClashes) {
      Alert.alert('Clashes with another shift', clashAnywayText([r.error], 'Save'), [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save anyway', onPress: () => submit(hours, failed, { confirmClashes: true }) },
      ])
      return
    }
    if (r.success) {
      if (r.warnings?.length) Alert.alert('Saved: note', r.warnings.join('\n'))
      onSaved?.()
    } else setError(r.error || failed)
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 justify-end bg-black/50"
      >
        <Pressable className="flex-1" onPress={onClose} />
        <View className="bg-un1t-bg border-t border-un1t-border rounded-t-3xl p-5">
          <View className="flex-row items-center justify-between mb-4">
            <Text className="text-lg font-bold text-un1t-text">Adjust shift times</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.subtle} />
            </Pressable>
          </View>

          <Text className="text-[13px] text-un1t-subtle mb-4">
            {shift.shift_templates?.name || 'Shift'} · {shift.shift_date}{'\n'}
            Block default: <Text className="font-mono text-un1t-text">{blockStart}–{blockEnd}</Text>.
            {' '}Leave equal to inherit.
          </Text>

          <View className="flex-row gap-3 mb-4">
            <View className="flex-1">
              <Text className="text-[13px] font-semibold text-un1t-subtle mb-1.5">Start (HH:MM)</Text>
              <TextInput
                value={start}
                onChangeText={setStart}
                placeholder={blockStart}
                placeholderTextColor={colors.subtle}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-3 text-base text-un1t-text font-mono"
              />
            </View>
            <View className="flex-1">
              <Text className="text-[13px] font-semibold text-un1t-subtle mb-1.5">End (HH:MM)</Text>
              <TextInput
                value={end}
                onChangeText={setEnd}
                placeholder={blockEnd}
                placeholderTextColor={colors.subtle}
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-3 text-base text-un1t-text font-mono"
              />
            </View>
          </View>

          <Text className="text-[13px] font-semibold text-un1t-subtle mb-1.5">Reason (optional)</Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="e.g. left early — sick, covered until 1pm for Mike"
            placeholderTextColor={colors.subtle}
            maxLength={200}
            className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-3 text-base text-un1t-text mb-4"
          />

          {error && (
            <View className="bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3 flex-row items-start">
              <Ionicons name="alert-circle" size={16} color={colors.danger} />
              <Text className="text-sm text-tone-rose-ink ml-2 flex-1">{error}</Text>
            </View>
          )}

          <Pressable
            onPress={save}
            disabled={saving}
            className="bg-un1t-accent active:opacity-80 disabled:opacity-50 px-4 py-3.5 rounded-xl items-center flex-row justify-center"
          >
            {saving
              ? <ActivityIndicator color={colors.bg} />
              : <Ionicons name="checkmark" size={18} color={colors.bg} />}
            <Text className="text-base font-semibold text-white ml-2">
              {saving ? 'Saving…' : 'Save adjustment'}
            </Text>
          </Pressable>

          {hasOverride && (
            <Pressable
              onPress={clearOverride}
              disabled={saving}
              className="mt-2 active:opacity-70 px-4 py-3 rounded-xl items-center"
            >
              <Text className="text-sm font-medium text-un1t-subtle">Clear override (use block default)</Text>
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
