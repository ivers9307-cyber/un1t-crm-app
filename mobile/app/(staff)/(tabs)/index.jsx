// mobile/app/(staff)/(tabs)/index.jsx
//
// HOME-LOC.8 — Home is the PHYSICAL surface: "your work life, here and now".
//   at_studio        → that studio's name + control tiles + today's roster
//   offsite/unknown  → your next-7-days shifts across ALL your studios
//                      (one /api/schedule/shifts call, no location_id →
//                      the route fans out to every assignment) + a demoted
//                      "Studio controls" manual entry
//   loading          → spinner
//
// The offsite layout needs NO location permission — a denied user gets a
// fully useful Home, and the on-site flip simply never fires for them.
// activeLocation is never the SOURCE of content here and is NEVER written; it
// is read only as a gate — the all-features-off nudge (per-location), and
// HOME-LOC.12's tile safety filter, which withholds the tiles whose screens
// still bind to it.
// Dashboards live on the Dashboard tab since HOME-LOC.7.

import { useState, useCallback, useRef, useEffect } from 'react'
import { View, ScrollView, ActivityIndicator, Pressable, RefreshControl, useWindowDimensions } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, useFocusEffect } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { hasAnyMobileFeature } from '../../../lib/permissions'
import { usePhysicalLocation } from '../../../lib/use-physical-location'
import { pickerLocations } from '../../../lib/control-location'
import { promptLocationPick } from '../../../lib/pick-location-alert'
import { shiftWindow, shiftTimeLabel, groupShiftsByDay, safeHomeTiles, nextShift, homeTopDetail } from '../../../lib/home-logic'
import { getMyShifts, getTeamShifts } from '../../../lib/schedule-api'
import { readShiftsCache, writeShiftsCache } from '../../../lib/physical-cache'
import { isoDate } from '../../../lib/dates'
import { pickLocationColor } from 'shared/location-colors'
import { groupTeamShiftsByCoach, coachSpanLabel } from 'shared/team-today'
import * as SecureStore from 'expo-secure-store'
import { handoverStudio } from '../../../lib/handover'
import { shouldShowLocationNudge, hasOnSiteFeatures } from '../../../lib/location-nudge'
import { useLocationRule } from '../../../lib/location-context'
import { CLOCK_IN } from '../../../lib/location-wall'
import EnableLocationCard from '../../../components/EnableLocationCard'
import HandoverCard from '../../../components/schedule/HandoverCard'
import StaffTopBlock from '../../../components/StaffTopBlock'
import NotificationBell from '../../../components/NotificationBell'
import ChoiceCard from '../../../components/ChoiceCard'
import LocationPill from '../../../components/LocationPill'
import { colors } from '../../../lib/colors'
import { chipClasses } from '../../../lib/ui-styles'

const NUDGE_DISMISSED_KEY = 'home_location_nudge_dismissed_v1'

// GET /api/schedule/shifts returns `location_id` and does NOT embed
// `locations` (src/lib/roster-read.js's API_SHIFT_SELECT embeds
// shift_blocks + profiles only) — so the studio chip resolves its NAME from
// the caller's own assignment list rather than from the row. The `?.locations`
// read stays first so the chip keeps working if this route ever grows the
// embed the personal dashboard already has (that one is NOT this route: it is
// shared/dashboard-data.js's own direct select, which joins
// `locations:location_id ( id, name )` onto the block).
function shiftLocationId(shift) {
  return shift?.locations?.id || shift?.location_id || null
}
function shiftLocationName(shift, locations) {
  if (shift?.locations?.name) return shift.locations.name
  const id = shift?.location_id
  if (!id) return null
  return (locations || []).find((l) => l.id === id)?.name || null
}

export default function Home() {
  const { profile, activeLocation, locations, error: authError, refresh: refreshAuth } = useAuth()
  const router = useRouter()
  // Destructured, and the id extracted, rather than written inline in the
  // dep arrays below: exhaustive-deps runs at ERROR here and demands the
  // whole hook result as one dependency the moment a method is CALLED off
  // it (refresh()), which would re-arm every effect on each render.
  const {
    status: physStatus,
    foregroundPermission,
    hasRegions,
    location: physLocation,
    lastVerdict,
    refresh: refreshPhysical,
  } = usePhysicalLocation()
  const physLocationId = physLocation?.id || null

  const { config: locationRule } = useLocationRule()
  const [myShifts, setMyShifts] = useState(null)   // null = loading
  const [shiftsError, setShiftsError] = useState(null)
  // On-site: today's team at the detected studio, KEYED to the location it
  // was fetched for (the sonos listLocationRef class). Without the key,
  // walking Stillorgan → Hatch paints Stillorgan's coaches under the header
  // "Today at Hatch Street" for the whole of the next fetch.
  const [roster, setRoster] = useState({ locationId: null, rows: [] })
  const [refreshing, setRefreshing] = useState(false)
  const [stood, setStood] = useState(null) // the last answer to "which studio are you in", kept while it is asked again
  const [handoverTurn, setHandoverTurn] = useState(0) // a pull to refresh reads the handover notes again
  // LOC-NUDGE.1 — the enable-location card's inputs that live outside the
  // hook: the sticky per-device dismissal and the kiosk carve-out (a shared
  // studio iPad can't meaningfully grant location — same rule as
  // LocationGate). null = not read yet, which shouldShowLocationNudge's
  // truthiness treats as "don't show" until both reads land.
  const [nudgeDismissed, setNudgeDismissed] = useState(null)
  const [isKiosk, setIsKiosk] = useState(null)
  // Keep the last painted list through a transport blip (api() tags its
  // self-minted envelopes transport:true — the sonos screen's convention).
  // Holds the profile id it was painted FOR, not a bare boolean: under
  // View-as the identity changes without a remount, and a bare flag would
  // let a blip on the new identity's first fetch keep the PREVIOUS user's
  // shifts on screen.
  const paintedRef = useRef(null)
  // Screen liveness for loads that aren't owned by a focus effect (the
  // pull-to-refresh below) — a resolve landing after a blur must not paint.
  const focusedRef = useRef(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const v = await SecureStore.getItemAsync(NUDGE_DISMISSED_KEY)
        if (alive) setNudgeDismissed(v === '1')
      } catch { if (alive) setNudgeDismissed(false) }
      try {
        const { getPairing } = await import('../../../lib/studio-device')
        const paired = await getPairing()
        if (alive) setIsKiosk(!!paired)
      } catch { if (alive) setIsKiosk(false) }
    })()
    return () => { alive = false }
  }, [])

  const dismissNudge = useCallback(() => {
    setNudgeDismissed(true)
    // Best-effort persistence — a failed write only means the card returns
    // next launch, which is the safe direction for a nudge.
    SecureStore.setItemAsync(NUDGE_DISMISSED_KEY, '1').catch(() => {})
  }, [])

  useEffect(() => {
    if (physStatus !== 'loading') setStood({ profileId: profile?.id, locationId: physStatus === 'at_studio' ? physLocationId : null })
  }, [physStatus, physLocationId, profile?.id])

  // Identity swap (View-as, or a sign-in on a shared studio device) — drop
  // the previous user's shifts rather than showing them while the new
  // user's load is in flight. The roster is location-keyed, not
  // profile-keyed: it is the same list of coaches whoever is looking.
  useEffect(() => {
    setMyShifts(null)
    setShiftsError(null)
    paintedRef.current = null
  }, [profile?.id])

  // HOME-FAST.1 — paint the LAST list from disk while the fetch runs: the
  // same stale-while-revalidate posture this screen already has within a
  // session, extended across launches. Declared AFTER the identity reset
  // above so it runs after it on a profile change, and it only ever fills an
  // EMPTY slot — a landed fetch, or another identity's reset, always wins
  // over disk. The cache is keyed by profile id AND re-checks it on read
  // (physical-cache.js), so a shared studio device cannot paint the previous
  // staffer's roster for the new one.
  useEffect(() => {
    const pid = profile?.id
    if (!pid) return
    let alive = true
    readShiftsCache(pid).then((rows) => {
      if (!alive || !rows) return
      setMyShifts((prev) => (prev === null ? rows : prev))
      // Painted FOR this identity, so a transport blip on the in-flight
      // fetch keeps it on screen instead of replacing it with an error —
      // the same judgement the fetch path makes about its own list.
      paintedRef.current = pid
    })
    return () => { alive = false }
  }, [profile?.id])

  const loadShifts = useCallback(async (isActive) => {
    if (!profile?.id) return
    try {
      const { startDate, endDate } = shiftWindow()
      // No locationId → the route fans out to all my locations.
      const res = await getMyShifts({ profileId: profile.id, startDate, endDate })
      if (!isActive()) return
      if (!res.success) {
        // Keep the painted list through a blip only when it belongs to the
        // identity being refetched.
        if (!(res.transport && paintedRef.current === profile.id)) {
          setShiftsError(res.error || 'Could not load your shifts')
        }
        return
      }
      setShiftsError(null)
      setMyShifts(res.data || [])
      paintedRef.current = profile.id
      // Fire-and-forget: slims the rows and swallows its own failures (a
      // week of shifts can exceed SecureStore's ~2 KB value limit, which
      // costs the next launch its head start and nothing else).
      writeShiftsCache(profile.id, res.data || [])
    } catch (e) {
      // MOBILE-SESSION.1 — api() now guards authHeaders() (a failed token
      // refresh answers a transport envelope instead of throwing), so this
      // catch is defence in depth against a defect in the handler itself.
      if (isActive()) setShiftsError(e?.message || 'Could not load your shifts')
    }
  }, [profile?.id])

  const loadRoster = useCallback(async (isActive, locationId) => {
    if (!locationId) {
      if (isActive()) setRoster({ locationId: null, rows: [] })
      return
    }
    const today = isoDate(new Date())
    try {
      const res = await getTeamShifts({ locationId, startDate: today, endDate: today })
      // Stamped with the location it was fetched FOR, so the render can
      // refuse to show it under a different studio's name.
      if (isActive()) setRoster({ locationId, rows: res.success ? (res.data || []) : [] })
    } catch {
      if (isActive()) setRoster({ locationId, rows: [] }) // a garnish — never an error state
    }
  }, [])

  useFocusEffect(useCallback(() => {
    let active = true
    focusedRef.current = true
    loadShifts(() => active)
    return () => { active = false; focusedRef.current = false }
  }, [loadShifts]))

  // Roster follows the DETECTED location (re-runs when detection lands).
  useFocusEffect(useCallback(() => {
    let active = true
    if (physStatus === 'at_studio') loadRoster(() => active, physLocationId)
    return () => { active = false }
  }, [physStatus, physLocationId, loadRoster]))

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    setHandoverTurn((n) => n + 1)
    // Real liveness, not `() => true`: a pull-to-refresh the user walks away
    // from must not repaint the screen they left. The spinner is stopped
    // unconditionally, though — a stuck spinner is worse than a late one.
    const isActive = () => focusedRef.current
    // Detection is part of "refresh": the whole point of the gesture on this
    // screen is usually "I've just walked in" / "I've just left".
    await Promise.all([
      refreshPhysical(),
      loadShifts(isActive),
      physStatus === 'at_studio' ? loadRoster(isActive, physLocationId) : Promise.resolve(),
    ])
    setRefreshing(false)
  }, [loadShifts, loadRoster, refreshPhysical, physStatus, physLocationId])

  // PHONEHOME.1 — this returned null: a failed profile read left a blank
  // white screen with no way out. Say so and offer a retry; while the first
  // read is still running, a spinner.
  if (!profile) {
    if (authError) {
      return (
        <View className="flex-1 bg-un1t-bg">
          <StaffTopBlock title="Home" />
          <View className="flex-1 items-center justify-center p-6">
            <Ionicons name="cloud-offline-outline" size={28} color={colors.subtle} />
            <Text className="mt-3 text-section font-semibold text-un1t-text">Couldn’t load your profile</Text>
            <Text className="mt-1 text-center text-[15px] text-un1t-subtle">Check your connection and try again.</Text>
            <Button
              label="Try again"
              onPress={() => { refreshAuth().catch(() => {}) }}
              accessibilityLabel="Try loading your profile again"
              className="mt-4"
            />
          </View>
        </View>
      )
    }
    return (
      <View className="flex-1 bg-un1t-bg">
        <StaffTopBlock title="Home" />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
        </View>
      </View>
    )
  }
  const firstName = profile.full_name?.split(' ')[0] || 'there'

  // Moved here from the old Home (HOME-LOC.8): the all-features-off
  // onboarding nudge. It lives on Home, not the Dashboard tab, precisely
  // because a user with no mobile features has no dashboard permission
  // either and would never reach that tab.
  //
  // Gated on EVERY location the user holds, not just activeLocation
  // (HOME-LOC.8b). Features are per-location, and Home's own content is
  // cross-location — a coach with Schedule at Hatch whose activeLocation is
  // Stillorgan (features off there) would otherwise hit a wall telling them
  // to ask an admin, on a screen that has their Hatch shifts to show them.
  // Strictly a WIDENING of the old gate: with no locations at all the check
  // falls back to the location-less form the old Home ran (activeLocation
  // was null in exactly that case), so nobody who previously escaped the
  // nudge now hits it.
  const featureLocations = [activeLocation, ...(locations || [])].filter(Boolean)
  const anyLocationHasFeatures = featureLocations.length > 0
    ? featureLocations.some((l) => hasAnyMobileFeature(profile, l))
    : hasAnyMobileFeature(profile, null)
  if (!anyLocationHasFeatures) {
    return (
      <View className="flex-1 bg-un1t-bg">
        <StaffTopBlock title={`Hi ${firstName}`} right={<NotificationBell />} />
        <ScrollView className="flex-1" contentContainerClassName="p-4">
          <Notice title="Mobile features off">
            An admin hasn&apos;t enabled any mobile features for your account yet. Ask the gym
            manager to turn on Schedule, Pipeline, or WhatsApp from your profile in the web app.
          </Notice>
        </ScrollView>
      </View>
    )
  }

  const controlsPickable = pickerLocations(profile, locations, 'device_control')

  function openManualControls() {
    if (controlsPickable.length === 0) return
    if (controlsPickable.length === 1) {
      router.push({ pathname: '/controls', params: { loc: controlsPickable[0].id } })
      return
    }
    // No currentId: nothing is "in force" from here — this row is the
    // remote entry, so every studio is an equally cold pick.
    promptLocationPick({
      pickable: controlsPickable,
      onPick: (id) => router.push({ pathname: '/controls', params: { loc: id } }),
    })
  }

  // ONBOARD.7 — somebody who said no to location is not asked again here.
  const byHand = locationRule?.by_hand === true
  const onSite = physStatus === 'at_studio'
  // Location permission is the one thing between this user and the on-site
  // Home — and only then. Both async reads must have landed (non-null) so a
  // slow SecureStore can only delay the card, never flash it.
  const showNudge = !byHand && shouldShowLocationNudge({
    physStatus,
    foregroundPermission,
    dismissed: nudgeDismissed !== false,
    onSiteFeatures: hasOnSiteFeatures(profile, locations),
    isKiosk: isKiosk !== false,
    hasRegions,
  })
  const todayIso = isoDate(new Date())
  // HOME-LOC.12 — safeHomeTiles, not homeTiles: the tiles are for the DETECTED
  // studio, which is routinely not activeLocation, and timer/TV read
  // activeLocation rather than the ?loc= override the other four honour. Tapping
  // Class timer at a studio that isn't your activeLocation would silently start
  // a timer at the OTHER gym — the same reason the /controls launcher filters to
  // loc-aware tiles (HOME-LOC.9b). Follow-up: make timer/TV loc-aware.
  const tiles = onSite ? safeHomeTiles(profile, physLocation, activeLocation?.id) : []
  // HOME-FAST.1 — the OPTIMISTIC paint for the detection window. `lastVerdict`
  // is the last CONFIRMED at_studio answer (persisted across launches, already
  // 30-minute-gated by the hook), resolved here against the assignments this
  // profile can actually see — so a verdict left on a shared studio device by
  // someone else can only paint a studio the current user is assigned to, and
  // the tiles are gated by THEIR permissions like every other tile list.
  // Rendered ONLY while physStatus === 'loading', and never as 'detected':
  // the pill stays grey ("detecting…"), which is the honest claim.
  const optimisticLocation = physStatus === 'loading' && lastVerdict?.locationId
    ? (locations || []).find((l) => l?.id === lastVerdict.locationId) || null
    : null
  const optimisticTiles = optimisticLocation
    ? safeHomeTiles(profile, optimisticLocation, activeLocation?.id)
    : []
  const groups = groupShiftsByDay(myShifts || [], todayIso)
  // PHONEHOME.1 — on site, Home showed the studio but never the coach's own
  // next shift, although it loads them. One card, tappable to that day.
  const upcoming = myShifts ? nextShift(myShifts) : null
  // HANDOVER.1 — whose handover notes Home shows: the studio you are in, else the one you work at today.
  const handoverAt = stood && stood.profileId === profile?.id ? handoverStudio(myShifts, stood.locationId) : null
  const openDay = (iso) => router.push({ pathname: '/(tabs)/schedule', params: { date: iso } })
  // ONE ROW PER COACH, via the same shared grouper the personal dashboard's
  // "On with you today" strip uses — a coach working three blocks today is
  // one person, and rendering them three times here while the Dashboard tab
  // renders them once is the drift this module exists to prevent. Includes
  // ME: the point is who is in, and "who's on" reads wrong without myself.
  // Only paint a roster that was fetched for the studio now on screen.
  const rosterToday = roster.locationId && roster.locationId === physLocationId
    ? groupTeamShiftsByCoach(roster.rows)
    : []
  const showChips = (locations || []).length > 1

  const topDetail = homeTopDetail({
    physStatus,
    studioName: onSite ? physLocation?.name : optimisticLocation?.name,
  })

  return (
    <View className="flex-1 bg-un1t-bg">
    <StaffTopBlock
      title={`Hi ${firstName}`}
      right={<NotificationBell />}
      detail={onSite ? (
        // The studio you are standing in. Information only, no picker:
        // commanding another studio is the offsite "Studio controls" route.
        <View className="mt-1 flex-row items-center gap-1.5">
          <Ionicons name="location-outline" size={16} color={colors.menuText} />
          <Text className="flex-1 text-row text-un1t-menu-text">{topDetail}</Text>
        </View>
      ) : topDetail}
    >
      {onSite && upcoming ? (
        <Pressable
          onPress={() => openDay(upcoming.shift.shift_date)}
          accessibilityRole="button"
          accessibilityLabel={`Your ${upcoming.inProgress ? 'current' : 'next'} shift, ${upcoming.dayLabel} ${upcoming.time}. Opens the day in Schedule`}
          className="mt-4 flex-row items-center gap-3 rounded-2xl bg-white px-4 py-3 active:bg-un1t-surface"
        >
          <View className="flex-1">
            <Text className="text-[15px] text-un1t-subtle">{upcoming.inProgress ? 'On now' : 'Your next shift'}</Text>
            <Text className="text-section font-semibold text-un1t-text">{upcoming.dayLabel}, {upcoming.time}</Text>
            <Text className="text-[15px] text-un1t-subtle">{upcoming.shift.shift_templates?.name || 'Shift'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
        </Pressable>
      ) : null}
    </StaffTopBlock>
    <ScrollView
      className="flex-1"
      contentContainerClassName="px-4 pt-4 pb-24"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      {byHand ? (
        <ListRow
          first
          title="Clock in by hand"
          detail="When you get to the studio"
          left={<Ionicons name="time-outline" size={22} color={colors.accent} />}
          onPress={() => router.push(CLOCK_IN)}
        />
      ) : null}
      {handoverAt ? (
        <HandoverCard
          key={`${profile.id}:${handoverAt}`}
          profileId={profile.id}
          locationId={handoverAt}
          studioName={showChips ? (locations || []).find((l) => l.id === handoverAt)?.name : null}
          shifts={myShifts}
          turn={handoverTurn}
        />
      ) : null}
      {physStatus === 'loading' ? (
        optimisticLocation ? (
          <>
            {/* DETECTING, with something to work with. The studio we were
                last confirmed to be standing in, painted while the real
                resolution runs, so a reopen at the studio is usable in the
                first frame instead of after auth → regions → GPS have
                serialised behind a spinner.

                Tapping a tile mid-detection is safe BY CONSTRUCTION, which is
                why these are bare router.push(t.href) rather than anything
                gated: each destination re-resolves the physical location for
                itself and wears its own pill (grey while it detects, green
                only once it has), and the server rejects a command carrying a
                location id the caller has no access to. The worst case is a
                screen that corrects itself a beat later, in front of the user
                — the same window every control screen already has.

                When the real verdict lands the normal states take over. If it
                comes back offsite, the tiles VANISH: the persisted verdict was
                simply wrong, and the offsite layout is the right answer. */}
            <LocationPill location={optimisticLocation} source="manual" detecting />
            {optimisticTiles.length > 0 && (
              <ControlTiles tiles={optimisticTiles} onOpen={(t) => router.push(t.href)} />
            )}
            {/* Inline, not full-screen: the point is that the screen is
                already usable while this spins. The top block says what
                it is waiting for. */}
            <View className="items-center py-4">
              <ActivityIndicator color={colors.accent} size="small" accessibilityLabel="Checking where you are" />
            </View>
          </>
        ) : (
          <View className="py-10 items-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
        )
      ) : onSite ? (
        <>
          {/* ON-SITE — the top block names the studio and holds the next shift. */}
          {tiles.length > 0 ? (
            <ControlTiles tiles={tiles} onOpen={(t) => router.push(t.href)} />
          ) : (
            <Text className="text-[15px] text-un1t-subtle">No studio controls are enabled for you here.</Text>
          )}

          {rosterToday.length > 0 && (
            <>
              <SectionTitle className="mt-6 mb-1">Today at {physLocation.name}</SectionTitle>
              {rosterToday.map((c, i) => (
                <ListRow
                  key={c.profileId}
                  first={i === 0}
                  title={c.name}
                  right={<Text className="text-[15px] text-un1t-subtle">{coachSpanLabel(c)}</Text>}
                />
              ))}
            </>
          )}
        </>
      ) : (
        <>
          {/* OFFSITE / UNKNOWN — when you're next in, and where. */}
          {showNudge && (
            <EnableLocationCard
              mode={foregroundPermission}
              onChanged={refreshPhysical}
              onDismiss={dismissNudge}
            />
          )}
          {/* The banner sits ABOVE the list rather than replacing it: once a
              good list has been painted, a later failure means "this may be
              stale", not "you have no shifts". Only a failure with nothing
              painted yet (myShifts === null) owns the whole space. */}
          {shiftsError ? (
            <Notice tone="rose" className="mb-2">{shiftsError}</Notice>
          ) : null}

          {myShifts === null ? (
            shiftsError ? null : (
              <View className="py-6 items-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading your shifts" /></View>
            )
          ) : groups.length === 0 ? (
            <Text className="py-3 text-[15px] text-un1t-subtle">No shifts this week.</Text>
          ) : (
            groups.map((g) => (
              <View key={g.iso} className="mb-3">
                <Text className="pb-2 pt-1 text-[15px] font-semibold text-un1t-text" accessibilityRole="header">{g.label}</Text>
                {g.shifts.map((s, i) => {
                  const name = showChips ? shiftLocationName(s, locations) : null
                  const c = name ? pickLocationColor(shiftLocationId(s)) : null
                  return (
                    <ListRow
                      key={s.id || i}
                      title={<Text className="text-row font-semibold text-un1t-text">{s.shift_templates?.name || 'Shift'}</Text>}
                      detail={shiftTimeLabel(s) || null}
                      onPress={() => openDay(g.iso)}
                      accessibilityLabel={`${s.shift_templates?.name || 'Shift'}, ${g.label} ${shiftTimeLabel(s)}. Opens the day in Schedule`}
                      right={c ? (
                        <View className={chipClasses(c.bg)} style={{ maxWidth: '45%' }}>
                          <Text className="text-[13px] font-medium text-un1t-text">{name}</Text>
                        </View>
                      ) : null}
                    />
                  )
                })}
              </View>
            ))
          )}

          {controlsPickable.length > 0 && (
            <Pressable
              onPress={openManualControls}
              accessibilityRole="button"
              accessibilityLabel="Studio controls, remote"
              className="mt-2 min-h-[56px] flex-row items-center gap-3 rounded-2xl bg-un1t-surface px-4 py-3 active:bg-un1t-control-hover"
            >
              <Ionicons name="business-outline" size={22} color={colors.accent} />
              <Text className="flex-1 text-row font-semibold text-un1t-text">Studio controls</Text>
              <Text className="text-[15px] text-un1t-subtle">Remote</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Pressable>
          )}
        </>
      )}
    </ScrollView>
    </View>
  )
}

// The studio's controls, two to a line; one to a line at large text sizes, where
// two would break a name in the middle of a word.
function ControlTiles({ tiles, onOpen }) {
  const { fontScale } = useWindowDimensions()
  const width = fontScale > 1.15 ? '100%' : '48.5%'
  return (
    <>
      <SectionTitle className="mb-2">Studio controls</SectionTitle>
      <View className="flex-row flex-wrap justify-between gap-y-2.5">
        {tiles.map((t) => (
          <View key={t.key} style={{ width }}>
            <ChoiceCard compact icon={t.icon} title={t.title} subtitle={t.subtitle} onPress={() => onOpen(t)} />
          </View>
        ))}
      </View>
    </>
  )
}
