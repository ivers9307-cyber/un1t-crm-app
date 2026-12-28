// EQUIP-MAINT.2 — the due list: what needs inspecting right now at
// the active studio, plus what's currently out of service. Tapping a
// due row opens the run (pushes /maintenance/[id], carrying the
// asset's name + type along as params since the create-or-resume
// response is just the draft row — no embedded equipment/type name).
//
// Gated on equipment_inspect (the mobile permission — universal
// default, same key the server routes enforce).

import { useState, useCallback } from 'react'
import {
  View, ScrollView, ActivityIndicator, RefreshControl,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { getDueEquipment } from '../../../lib/maintenance-api'
import { dateOnlyLabel } from '../../../lib/studio-zone'
import { colors } from '../../../lib/colors'

function DueRow({ item, today, onPress, first }) {
  const overdue = item.next_due_on < today
  return (
    <ListRow
      first={first}
      onPress={onPress}
      title={item.name}
      detail={`${item.equipment_types?.name || 'Unknown type'}${item.zone ? ` · ${item.zone}` : ''}`}
      tags={(
        <Tag tone={overdue ? 'apricot' : 'mint'}>
          {overdue ? `Overdue since ${dateOnlyLabel(item.next_due_on)}` : `Due ${dateOnlyLabel(item.next_due_on)}`}
        </Tag>
      )}
    />
  )
}

function OutOfServiceRow({ item, first }) {
  return (
    <ListRow
      first={first}
      title={item.name}
      detail={item.equipment_types?.name || 'Unknown type'}
      tags={<Tag tone="rose">Out of service</Tag>}
    />
  )
}

export default function MaintenanceDueScreen() {
  const router = useRouter()
  const { profile, activeLocation } = useAuth()
  const canView = canMobile(profile, 'equipment_inspect', activeLocation)

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    if (!canView) { setLoading(false); return }
    try {
      const r = await getDueEquipment()
      if (r.success === false) {
        setError(r.error || 'Could not load the due list')
        setData(null)
      } else {
        setError(null)
        setData(r.data)
      }
    } catch (err) {
      // Without this catch a network failure never reaches
      // setLoading(false) and the screen spins forever.
      setError(err.message || 'Could not load the due list')
      setData(null)
    }
    setLoading(false)
  }, [canView])

  useFocusEffect(useCallback(() => {
    let alive = true
    setLoading(true)
    load().catch(() => {})
    return () => { alive = false; void alive }
  }, [load]))

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  if (!canView) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-6">
        <Text className="text-base font-semibold text-un1t-text">Not available</Text>
        <Text className="text-[15px] text-un1t-subtle text-center mt-1">
          Equipment inspections aren&apos;t enabled for your account.
        </Text>
      </View>
    )
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }

  const due = data?.due || []
  const outOfService = data?.outOfService || []

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-12"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

      {!data?.enabled ? (
        <View className="items-center py-16 px-6">
          <Ionicons name="settings-outline" size={42} color={colors.subtle} />
          <Text className="text-base font-semibold text-un1t-text mt-3 mb-1">Not set up yet</Text>
          <Text className="text-[15px] text-un1t-subtle text-center">
            An admin needs to add equipment types and register assets on the web before inspections show up here.
          </Text>
        </View>
      ) : (
        <>
          <SectionTitle className="mb-1">Due for inspection</SectionTitle>
          {due.length === 0 ? (
            <View className="items-center py-10 px-6 mb-2">
              <Ionicons name="checkmark-circle-outline" size={36} color={colors.subtle} />
              <Text className="text-base font-semibold text-un1t-text mt-3 mb-1">Nothing due</Text>
              <Text className="text-[15px] text-un1t-subtle text-center">
                Every in-service asset here is inspected and up to date.
              </Text>
            </View>
          ) : (
            due.map((item, i) => (
              <DueRow
                key={item.id}
                first={i === 0}
                item={item}
                today={data.today}
                onPress={() => router.push({
                  pathname: '/maintenance/[id]',
                  params: { id: item.id, name: item.name, type: item.equipment_types?.name || '' },
                })}
              />
            ))
          )}

          {outOfService.length > 0 && (
            <>
              <SectionTitle className="mt-6 mb-1">Out of service</SectionTitle>
              {outOfService.map((item, i) => (
                <OutOfServiceRow key={item.id} first={i === 0} item={item} />
              ))}
            </>
          )}
        </>
      )}
    </ScrollView>
  )
}
