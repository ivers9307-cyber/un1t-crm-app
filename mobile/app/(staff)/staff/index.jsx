// STAFF-C1 — mobile staff directory (read). Admin-gated (master/owner/
// manager). Lists staff sharing a location with the caller via the SDK;
// a row opens the detail (view + edit role/details). Compact two-line
// rows: name + role on the first line, studios muted below.
import { useState, useCallback } from 'react'
import { View, ScrollView, RefreshControl, ActivityIndicator, Pressable } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { Stack, useRouter, useFocusEffect } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { sdk } from '../../../lib/sdk'
import { formatRole } from '../../../lib/staff-format'
import { canMobile } from '../../../lib/permissions'
import { Avatar, ListRow, Notice } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

function locationsLabel(staff) {
  const names = (staff.profile_locations || [])
    .map(pl => pl.locations?.name)
    .filter(Boolean)
  return names.length ? names.join(', ') : 'No studio'
}

export default function StaffDirectory() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  // Surface visibility — gated by the staff_management mobile permission
  // (STAFF-C3 parity inversion), defaulting to master/owner/manager.
  const isAdmin = canMobile(profile, 'staff_management', activeLocation)
  // Create is owner-at-active / master only (matches POST /api/staff) —
  // narrower than the directory-view gate, so a manager sees the list but
  // not the "Add" action.
  const canCreate = !!profile && (profile.isMaster || profile.role === 'owner')

  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    const res = await sdk.staff.list()
    if (!res.success) { setError(res.error || 'Failed to load staff'); setRows([]); return }
    setRows(res.data || [])
  }, [])

  // Load on mount AND silently refetch on every focus, so a member just
  // created (or edited) shows up when returning to the list. The spinner
  // only appears on the first load while `loading` is still true; on
  // re-focus `loading` is already false, so the current rows stay on
  // screen until the fresh data lands (the fresh-on-focus convention).
  useFocusEffect(
    useCallback(() => {
      if (!isAdmin) { setLoading(false); return }
      load().finally(() => setLoading(false))
    }, [isAdmin, load])
  )

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'Staff',
          headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
          headerRight: () => (isAdmin && canCreate
            ? <Pressable onPress={() => router.push('/staff/new')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add staff" className="min-h-[44px] min-w-[44px] items-end justify-center"><Text className="text-base font-semibold text-un1t-accent">Add</Text></Pressable>
            : null),
        }}
      />

      {!isAdmin ? (
        <View className="items-center px-6 py-16">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="mt-1 text-center text-[15px] text-un1t-subtle">Staff management is owner/manager only.</Text>
        </View>
      ) : loading ? (
        <View className="py-16 items-center"><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <ScrollView
          contentContainerClassName="pb-10"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} tintColor={colors.accent} />}
        >
          {error && (
            <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>
          )}
          {rows.length === 0 ? (
            <Text className="px-4 py-8 text-center text-[15px] text-un1t-subtle">No staff at your studios yet.</Text>
          ) : (
            rows.map((staff) => (
              <ListRow
                key={staff.id}
                onPress={() => router.push(`/staff/${staff.id}`)}
                className="px-4"
                left={<Avatar name={staff.full_name} />}
                title={<Text className="text-base font-semibold text-un1t-text" numberOfLines={1}>{staff.full_name}</Text>}
                detail={(
                  <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={2}>
                    {formatRole(staff.role)} · {locationsLabel(staff)}
                  </Text>
                )}
              />
            ))
          )}
          <Text className="mt-4 px-4 text-center text-[13px] text-un1t-subtle">
            Tap a staff member to view their details, edit roles, or send a password reset.
          </Text>
        </ScrollView>
      )}
    </View>
  )
}
