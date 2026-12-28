// Dashboard tab — a row of tabs hosting up to three dashboards (was the Home tab until HOME-LOC.7):
//   - "Today"     → personal view (everyone w/ dashboard_personal)
//   - "Studio"    → operational view (head_coach+ w/ dashboard_studio)
//   - "Business"  → owner view (owner w/ dashboard_business)
//
// Only segments the user has permission to see are rendered. Default
// landing segment is the most-aggregated one available — owners land
// on Business, managers on Studio, staff on Today. The selection
// persists across renders within a session via useState.
//
// Pull-to-refresh re-fetches whichever dashboard is currently shown.

import { useState, useMemo, useCallback } from 'react'
import {
  View, ScrollView, RefreshControl,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Tabs from '../../../components/ui/Tabs'
import { useAuth } from '../../../lib/auth-context'
import { canDashboard } from '../../../lib/permissions'
import { resolveLandingPreference } from 'shared/permissions'
import PersonalDashboard from '../../../components/dashboard/PersonalDashboard'
import StudioDashboard from '../../../components/dashboard/StudioDashboard'
import BusinessDashboard from '../../../components/dashboard/BusinessDashboard'
import { colors } from '../../../lib/colors'

// Dashboard segments. The `perm` keys live at the TOP LEVEL of
// profile.permissions (not under .mobile) so a single admin toggle
// in StaffForm controls both the web /dashboard/<id> page AND the
// matching mobile segment.
const SEGMENTS = [
  { id: 'personal', label: 'Today',    perm: 'dashboard_personal', Component: PersonalDashboard },
  { id: 'studio',   label: 'Studio',   perm: 'dashboard_studio',   Component: StudioDashboard },
  { id: 'business', label: 'Business', perm: 'dashboard_business', Component: BusinessDashboard },
]

// Who is looking, and where. Small: the tab header already draws the title.
function Greeting({ firstName, profile, activeLocation }) {
  return (
    <View className="mb-3">
      <Text className="text-base font-semibold text-un1t-text">Hi {firstName}</Text>
      <Text className="text-[15px] text-un1t-subtle">
        {activeLocation
          ? [activeLocation.name, roleLabel(profile.role)].filter(Boolean).join(' · ')
          : roleLabel(profile.role)}
      </Text>
    </View>
  )
}

export default function Dashboard() {
  const { profile, activeLocation } = useAuth()
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)

  // Filter segments to those the user has permission for at the
  // active location. Location-level feature gate (migration 032)
  // is honoured by canDashboard's third arg.
  const available = useMemo(
    () => SEGMENTS.filter(s => canDashboard(profile, s.perm, activeLocation)),
    [profile, activeLocation]
  )

  // Initial-segment resolution (in priority order):
  //   1. The user's saved landing preference
  //      (profile.permissions.landing_preference, set in /account on
  //      web — flows here via /api/mobile/me) IF that segment is
  //      available at the active location.
  //   2. Smart default — last available segment, so owners land on
  //      Business, managers on Studio, staff on Today.
  // Once the user taps a different segment in this session, their
  // tap wins until logout / reload.
  const preferredId = useMemo(() => {
    const pref = resolveLandingPreference(profile)
    if (pref === 'auto') return null
    const match = available.find(s => s.id === pref)
    return match ? match.id : null
  }, [profile, available])
  const [selected, setSelected] = useState(null)
  const effectiveSelected = selected || preferredId || available[available.length - 1]?.id

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    setRefreshKey(k => k + 1) // bump to force child dashboards to re-fetch
    // Give the child time to fetch before stopping the spinner.
    setTimeout(() => setRefreshing(false), 800)
  }, [])

  if (!profile) return null

  const firstName = profile.full_name?.split(' ')[0] || 'there'

  // The all-mobile-features-off onboarding nudge lives on HOME since
  // HOME-LOC.8 — a user in that state has no dashboard permission either,
  // so this tab is hidden for them and the nudge had to move to a surface
  // they can actually reach.

  // No dashboard permissions at all — fall through to a tiny stub
  // pointing them at the bottom-tab features they can use.
  if (available.length === 0) {
    return (
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-6">
        <Greeting firstName={firstName} profile={profile} activeLocation={activeLocation} />
        <Text className="text-[15px] text-un1t-subtle mt-3">
          Use the tabs below to navigate.
        </Text>
      </ScrollView>
    )
  }

  const currentSegment = available.find(s => s.id === effectiveSelected) || available[0]
  const Body = currentSegment.Component

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-10"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      <Greeting firstName={firstName} profile={profile} activeLocation={activeLocation} />

      {/* The dashboards' tabs — only render if user has more than one
          dashboard. With a single segment, the title above is enough. */}
      {available.length > 1 ? (
        <View className="-mx-2 mb-3">
          <Tabs
            tabs={available.map((s) => ({ key: s.id, label: s.label }))}
            value={currentSegment.id}
            onChange={setSelected}
          />
        </View>
      ) : null}

      <Body refreshKey={refreshKey} />
    </ScrollView>
  )
}

function roleLabel(role) {
  switch (role) {
    case 'owner':      return 'Owner'
    case 'manager':    return 'Manager'
    case 'head_coach': return 'Head Coach'
    case 'staff':      return 'Staff'
    default:           return ''
  }
}
