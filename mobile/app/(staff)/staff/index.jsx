// STAFF-C1 — mobile staff directory (read). Admin-gated (master/owner/
// manager). Lists staff sharing a location with the caller via the SDK;
// a row opens the detail (view + edit role/details). Compact two-line
// rows: name + role on the first line, studios muted below.
import { useState, useCallback, useRef } from 'react'
import { Alert, View, ScrollView, RefreshControl, ActivityIndicator, Pressable } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { Stack, useRouter, useFocusEffect } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { sdk } from '../../../lib/sdk'
import { formatRole } from '../../../lib/staff-format'
import { canMobile } from '../../../lib/permissions'
import { Avatar, Button, ListRow, Notice, Tabs } from '../../../components/ui'
import { activeStaff, archivedLine, canSeeArchive, doorsAnswer } from '../../../lib/staff-archive'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const TABS = [{ key: 'active', label: 'Active' }, { key: 'archived', label: 'Archived' }]

function locationsLabel(staff) {
  const names = (staff.profile_locations || [])
    .map(pl => pl.locations?.name)
    .filter(Boolean)
  return names.length ? names.join(', ') : 'No studio'
}

export default function StaffDirectory() {
  const { profile, activeLocation, locations } = useAuth()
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

  // STAFFARCH.1 — people who have left a studio, on their own tab.
  const showArchive = canSeeArchive(profile)
  const [tab, setTab] = useState('active')
  const [studioId, setStudioId] = useState('all')
  const [archived, setArchived] = useState(null) // null = not loaded, never "nobody"
  const [archiveError, setArchiveError] = useState(null)
  const [restoring, setRestoring] = useState(null)
  const [closing, setClosing] = useState(null) // the row whose doors are being turned off
  const busy = useRef(false)

  const load = useCallback(async () => {
    setError(null)
    const [res, gone] = await Promise.all([sdk.staff.list(), showArchive ? sdk.staff.archived() : null])
    if (gone) {
      setArchiveError(gone.success ? null : gone.error || 'The archive could not be loaded.')
      if (gone.success) setArchived(gone.data || [])
    }
    if (!res.success) { setError(res.error || 'Failed to load staff'); setRows([]); return }
    setRows(res.data || [])
  }, [showArchive])

  const picked = studioId === 'all' ? null : studioId
  const active = activeStaff(rows, picked)
  const gone = (archived || []).filter((r) => !picked || r.location_id === picked)

  async function restore(row) {
    if (busy.current) return
    busy.current = true
    setRestoring(row.key)
    const res = await sdk.staff.restore(row.profile_id, row.location_id)
    busy.current = false
    setRestoring(null)
    if (res.success) Alert.alert('Restored', `${row.full_name} is back at ${row.location_name}. ${res.data?.doors_open ? 'Their doors were never turned off, so they are still on.' : 'Door access stays off until someone turns it on.'}`)
    else Alert.alert('Not restored', res.error || 'That did not work. Try again.')
    load()
  }
  // Archiving someone again changes nothing but their doors: it is the retry.
  async function closeDoors(row) {
    if (busy.current) return
    busy.current = true
    setClosing(row.key)
    const res = await sdk.staff.archive(row.profile_id, row.location_id)
    busy.current = false
    setClosing(null)
    Alert.alert(...doorsAnswer(row, res))
    load()
  }
  const askRestore = (row) => Alert.alert(
    `Restore ${row.full_name} at ${row.location_name}?`,
    `They can sign in again, with the role and permissions they had here. ${row.doors_open ? 'Their doors may still be on.' : 'Door access stays off.'} They are not put back on any shifts.`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Restore', onPress: () => restore(row) }],
  )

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
            ? <Pressable onPress={() => router.push('/staff/new')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add staff" className="min-h-[44px] min-w-[44px] items-end justify-center"><Text className="text-row font-semibold text-un1t-accent">Add</Text></Pressable>
            : null),
        }}
      />

      {!isAdmin ? (
        <View className="items-center px-6 py-16">
          <Text className="text-row font-semibold text-un1t-text">Not available</Text>
          <Text className="mt-1 text-center text-[15px] text-un1t-subtle">Staff management is owner/manager only.</Text>
        </View>
      ) : loading ? (
        <View className="py-16 items-center"><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <ScrollView
          contentContainerClassName="pb-10"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} tintColor={colors.accent} />}
        >
          <View className="gap-2 px-4 pb-2 pt-3">
            {showArchive && <Tabs tabs={TABS} value={tab} onChange={setTab} />}
            {(locations || []).length > 1 && (
              <Tabs tabs={[{ key: 'all', label: 'All studios' }, ...locations.map((l) => ({ key: l.id, label: l.name }))]} value={studioId} onChange={setStudioId} />
            )}
          </View>
          {tab === 'archived' ? (
            <>
              {archiveError && <Notice tone="rose" className="mx-4 mb-3">{archiveError}</Notice>}
              {archived && gone.length === 0 && (
                <Text className="px-4 py-8 text-center text-[15px] text-un1t-subtle">Nobody is archived here. When someone leaves, open them from the Active tab and archive them.</Text>
              )}
              {gone.map((row, i) => (
                <ListRow
                  key={row.key}
                  first={i === 0}
                  className="px-4"
                  left={<Avatar name={row.full_name} />}
                  title={<Text className="text-row font-semibold text-un1t-text" numberOfLines={1}>{row.full_name}</Text>}
                  detail={(
                    <>
                      <Text className="mt-0.5 text-[15px] text-un1t-subtle">{formatRole(row.role)} · {row.location_name || 'No studio'}</Text>
                      <Text className="mt-0.5 text-[15px] text-un1t-subtle">{archivedLine(row)}</Text>
                      {row.doors_open && <Text className="mt-0.5 text-[15px] font-semibold text-un1t-danger">Doors may still be on</Text>}
                    </>
                  )}
                  right={row.can_restore ? (
                    <View className="gap-2">
                      {row.doors_open && <Button size="sm" variant="secondary" label="Turn off doors" accessibilityLabel={`Turn off doors for ${row.full_name}`} loading={closing === row.key} disabled={!!restoring || !!closing} onPress={() => closeDoors(row)} />}
                      <Button size="sm" variant="secondary" label="Restore" accessibilityLabel={`Restore ${row.full_name}`} loading={restoring === row.key} disabled={!!restoring || !!closing} onPress={() => askRestore(row)} />
                    </View>
                  ) : null}
                />
              ))}
            </>
          ) : (
            <>
              {error && <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>}
              {!error && active.length === 0 ? (
                <Text className="px-4 py-8 text-center text-[15px] text-un1t-subtle">{picked ? 'No staff at this studio yet.' : 'No staff at your studios yet.'}</Text>
              ) : active.map((staff, i) => (
                <ListRow
                  key={staff.id}
                  first={i === 0}
                  onPress={() => router.push(`/staff/${staff.id}`)}
                  className="px-4"
                  left={<Avatar name={staff.full_name} />}
                  title={<Text className="text-row font-semibold text-un1t-text" numberOfLines={1}>{staff.full_name}</Text>}
                  detail={(
                    <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={2}>
                      {formatRole(staff.role)} · {locationsLabel(staff)}
                    </Text>
                  )}
                />
              ))}
              <Text className="mt-4 px-4 text-center text-[13px] text-un1t-subtle">
                Tap a staff member to view their details, edit roles, archive them, or send a password reset.
              </Text>
            </>
          )}
        </ScrollView>
      )}
    </View>
  )
}
