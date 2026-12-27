// Policies list — every active policy with Opened / Not-opened
// status (POLICIES-VIEWS.1 — passive view tracking). Open to all
// authenticated staff (RLS). Reached from the More tab. Refresh on
// focus so an open from the viewer reflects on bounce-back.

import { useState, useEffect, useCallback } from 'react'
import { View, FlatList, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, useFocusEffect, Stack } from 'expo-router'
import { listPolicies } from '../../../lib/policies-api'
import { ListRow, Notice, Tag } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import TabletConstrained from '../../../components/TabletConstrained'
import { dateOnlyLabel } from '../../../lib/studio-zone'
import { colors } from '../../../lib/colors'

// TZ.14 — effective_date is a Postgres `date`, not an instant: formatted in
// UTC (dateOnlyLabel), never a studio zone, which would show the previous day
// in any zone behind UTC. Same text as before in Dublin.
const fmtDate = dateOnlyLabel

export default function PoliciesList() {
  const router = useRouter()
  const [rows, setRows] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    const res = await listPolicies()
    if (res.success) {
      setRows(res.data || [])
    } else {
      setError(res.error || 'Failed to load')
      setRows([])
    }
  }, [])

  useFocusEffect(useCallback(() => { load() }, [load]))
  useEffect(() => { load() }, [load])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const headerOptions = {
    headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
  }

  if (rows == null) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen options={{ ...headerOptions, title: 'Policies' }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  if (error) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ ...headerOptions, title: 'Policies' }} />
        <Notice tone="rose" title="Couldn't load policies" onAction={load} actionLabel="Try again">{error}</Notice>
      </View>
    )
  }

  if (rows.length === 0) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-8">
        <Stack.Screen options={{ ...headerOptions, title: 'Policies' }} />
        <Ionicons name="book-outline" size={32} color={colors.subtle} />
        <Text className="mt-3 text-center text-[15px] text-un1t-subtle">
          No policies published yet.
        </Text>
      </View>
    )
  }

  const outstanding = rows.filter((p) => p.current_version && !p.viewed_at).length

  return (
    <>
      <Stack.Screen options={{ ...headerOptions, title: 'Policies' }} />
      <TabletConstrained className="flex-1 bg-un1t-bg">
      <FlatList
        className="flex-1"
        contentContainerClassName="pb-10"
        data={rows}
        keyExtractor={(p) => p.id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
        ListHeaderComponent={
          outstanding > 0 ? (
            <Notice tone="apricot" className="mx-4 mb-3">
              {`You have ${outstanding} ${outstanding === 1 ? 'policy' : 'policies'} you haven't opened yet.`}
            </Notice>
          ) : null
        }
        renderItem={({ item: p }) => {
          const opened = !!p.viewed_at
          const ver = p.current_version
          return (
            <ListRow
              onPress={() => router.push(`/policies/${p.slug}`)}
              className="px-4"
              title={p.title}
              detail={(
                <>
                  {p.description && (
                    <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={2}>
                      {p.description}
                    </Text>
                  )}
                  {ver && (
                    <Text className="mt-0.5 text-[13px] text-un1t-subtle">
                      v{ver.version_number} · Effective {fmtDate(ver.effective_date)}
                    </Text>
                  )}
                </>
              )}
              tags={<Tag tone={opened ? 'mint' : 'apricot'}>{opened ? 'Opened' : 'New'}</Tag>}
            />
          )
        }}
      />
      </TabletConstrained>
    </>
  )
}
