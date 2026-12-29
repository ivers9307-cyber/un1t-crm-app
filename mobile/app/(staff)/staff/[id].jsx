// STAFF-C1 — mobile staff detail (read-only). Loads one staff member
// via the SDK and shows their profile + per-studio assignments. No edit
// controls (C2). Admin-gated like the list.
import { useState, useEffect, useCallback } from 'react'
import { Alert, View, ScrollView, RefreshControl, ActivityIndicator, Pressable } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { sdk } from '../../../lib/sdk'
import { formatRole, formatEmploymentType } from '../../../lib/staff-format'
import { Button, Notice, SectionTitle } from '../../../components/ui'
import { canMobile } from '../../../lib/permissions'
import { canArchiveAt } from '../../../lib/staff-archive'
import ArchiveStaffModal from '../../../components/ArchiveStaffModal'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

function Row({ label, value }) {
  return (
    <View className="flex-row justify-between gap-3 border-b border-un1t-border py-3">
      <Text className="text-[15px] text-un1t-subtle">{label}</Text>
      <Text className="flex-1 text-right text-[15px] font-medium text-un1t-text">{value ?? '—'}</Text>
    </View>
  )
}

const OWNER_ROLES = ['master', 'owner']

export default function StaffDetail() {
  const params = useLocalSearchParams()
  // useLocalSearchParams returns string | string[] — a deep-link or push
  // payload with a repeated param yields an array. Normalise to the first
  // value so sdk.staff.get never receives an array (→ /api/staff/a,b → 404).
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  // Surface visibility — gated by the staff_management mobile permission
  // (STAFF-C3). Edit capability (canEdit) stays owner/master.
  const isAdmin = canMobile(profile, 'staff_management', activeLocation)
  const canEdit = !!profile && OWNER_ROLES.includes(profile.role)

  const [staff, setStaff] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [resetting, setResetting] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [leaving, setLeaving] = useState(null) // STAFFARCH.1 — the studio they are being archived from

  const load = useCallback(async () => {
    setError(null)
    const res = await sdk.staff.get(id)
    if (!res.success) { setError(res.error || 'Failed to load'); setStaff(null); return }
    setStaff(res.data)
  }, [id])

  useEffect(() => {
    if (!isAdmin) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [isAdmin, load])

  const assignments = staff?.profile_locations || []

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: staff?.full_name || 'Staff', headerLeft: () => <BackHeaderLeft label="Staff" fallbackHref="/staff" />, headerRight: () => (canEdit && staff ? <Pressable onPress={() => router.push(`/staff/edit/${id}`)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Edit staff" className="min-h-[44px] min-w-[44px] items-end justify-center"><Text className="text-row font-semibold text-un1t-accent">Edit</Text></Pressable> : null) }} />

      {!isAdmin ? (
        <View className="items-center px-6 py-16">
          <Text className="text-row font-semibold text-un1t-text">Not available</Text>
        </View>
      ) : loading ? (
        <View className="py-16 items-center"><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <ScrollView
          contentContainerClassName="px-4 pb-10"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} tintColor={colors.accent} />}
        >
          {error && (
            <Notice tone="rose" className="mb-3">{error}</Notice>
          )}
          {staff && (
            <>
              <View>
                <Row label="Email" value={staff.email} />
                <Row label="Role" value={formatRole(staff.role)} />
                <Row label="Status" value={staff.active ? 'Active' : 'Inactive'} />
                <Row label="Employment" value={formatEmploymentType(staff.employment_type)} />
              </View>

              <SectionTitle>Studio assignments</SectionTitle>
              <View>
                {assignments.length === 0
                  ? <Text className="py-2 text-[15px] text-un1t-subtle">No studio assignments.</Text>
                  : assignments.map((pl, i) => (
                      <View key={pl.location_id || i} className={`flex-row items-center gap-3 py-3 ${i > 0 ? 'border-t border-un1t-border' : ''}`}>
                        <View className="flex-1">
                          <Text className="text-row font-medium text-un1t-text">{pl.locations?.name || pl.location_id}</Text>
                          <Text className="mt-0.5 text-[15px] text-un1t-subtle">{formatRole(pl.role)}{pl.is_default ? ' · default' : ''}</Text>
                        </View>
                        {canArchiveAt(profile, staff, pl) && (
                          <Button
                            variant="quietDanger"
                            size="sm"
                            label="Archive"
                            accessibilityLabel={`Archive from ${pl.locations?.name || 'this studio'}`}
                            onPress={() => setLeaving({ id: pl.location_id, name: pl.locations?.name || 'this studio' })}
                          />
                        )}
                      </View>
                    ))}
              </View>

              {canEdit && (
                <View className="mt-4">
                  <Button
                    variant="secondary"
                    label="Edit roles and access"
                    onPress={() => router.push(`/staff/roles/${id}`)}
                  />
                </View>
              )}

              {canEdit && (
                <View className="mt-3">
                  <Button
                    variant="secondary"
                    label="Edit permissions"
                    onPress={() => router.push(`/staff/permissions/${id}`)}
                  />
                </View>
              )}

              {isAdmin && staff?.email && (
                <View className="mt-4">
                  <Button
                    variant="secondary"
                    label={resetSent ? 'Reset email sent' : 'Send password reset'}
                    disabled={resetSent || resetting}
                    loading={resetting}
                    onPress={async () => {
                      if (resetting || resetSent) return
                      setResetting(true)
                      setError(null)
                      const res = await sdk.staff.sendPasswordReset(id)
                      setResetting(false)
                      if (!res.success) setError(res.error || 'Could not send reset')
                      else setResetSent(true)
                    }}
                  />
                </View>
              )}
            </>
          )}
        </ScrollView>
      )}
      {leaving && staff && (
        <ArchiveStaffModal
          staff={staff}
          studio={leaving}
          onClose={() => setLeaving(null)}
          onDone={(message) => {
            setLeaving(null)
            Alert.alert('Archived', message)
            // They may have no studio left to show here: back to the list, which reloads.
            if (router.canGoBack()) router.back()
            else router.replace('/staff')
          }}
        />
      )}
    </View>
  )
}
