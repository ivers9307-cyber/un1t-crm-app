// Hyrox planner — the active block's sessions, grouped by week. Tap a session to
// review, approve, regenerate, or push it to the studio TV. Mirrors the web
// /admin/hyrox grid; reads direct from Supabase (RLS-scoped) via loadHyrox.
import { useState, useCallback } from 'react'
import { View, FlatList, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, useFocusEffect, Stack } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { dateOnlyLabel } from '../../../lib/studio-zone'
import { loadHyrox } from '../../../lib/hyrox-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const STATUS = {
  draft: { text: 'Draft', tone: 'apricot' },
  approved: { text: 'Approved', tone: 'mint' },
  published: { text: 'Published', tone: 'mint' },
}

export default function HyroxList() {
  const router = useRouter()
  const { profile, activeLocation } = useAuth()
  const allowed = canMobile(profile, 'hyrox', activeLocation)
  const [state, setState] = useState({ block: null, sessions: null })
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!allowed || !activeLocation?.id) { setState({ block: null, sessions: [] }); return }
    setError(null)
    const res = await loadHyrox(activeLocation.id)
    if (res.success) setState(res.data)
    else { setError(res.error || 'Failed to load'); setState({ block: null, sessions: [] }) }
  }, [allowed, activeLocation?.id])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  const headerOptions = { headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }

  if (!allowed) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-8">
        <Stack.Screen options={{ ...headerOptions, title: 'Hyrox Training Club' }} />
        <Ionicons name="lock-closed-outline" size={30} color={colors.subtle} />
        <Text className="text-[15px] text-un1t-subtle mt-3 text-center">You don't have access to Hyrox planning.</Text>
      </View>
    )
  }

  if (state.sessions == null) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen options={{ ...headerOptions, title: 'Hyrox Training Club' }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  if (error) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ ...headerOptions, title: 'Hyrox Training Club' }} />
        <Notice tone="rose" title="Couldn't load Hyrox" onAction={load} actionLabel="Try again">{error}</Notice>
      </View>
    )
  }

  if (!state.block) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-8">
        <Stack.Screen options={{ ...headerOptions, title: 'Hyrox Training Club' }} />
        <Ionicons name="barbell-outline" size={32} color={colors.subtle} />
        <Text className="text-[15px] text-un1t-subtle mt-3 text-center">No active Hyrox block for this studio.</Text>
        <Text className="text-[15px] text-un1t-subtle mt-1 text-center">Generate one from the web planner to start.</Text>
      </View>
    )
  }

  const { block, sessions } = state
  // Flatten to week-headered rows.
  const items = []
  const weeks = Array.from({ length: block.weeks || 0 }, (_, i) => i + 1)
  for (const w of weeks) {
    const wkSessions = sessions.filter((s) => s.week_no === w)
    if (!wkSessions.length) continue
    items.push({ kind: 'header', key: `h-${w}`, label: `Week ${w}` })
    wkSessions.forEach((s, i) => items.push({ kind: 'row', key: s.id, row: s, first: i === 0 }))
  }

  return (
    <>
      <Stack.Screen options={{ ...headerOptions, title: 'Hyrox Training Club' }} />
      <FlatList
        className="flex-1 bg-un1t-bg"
        contentContainerClassName="px-4 pb-10"
        data={items}
        keyExtractor={(i) => i.key}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        ListHeaderComponent={
          <View className="mb-1">
            <Text className="text-base font-semibold text-un1t-text">{block.title || 'Active block'}</Text>
            <Text className="text-[15px] text-un1t-subtle mt-0.5">{block.weeks} weeks · {block.sessions_per_week}/week · starts {dateOnlyLabel(block.starts_on)}</Text>
          </View>
        }
        renderItem={({ item }) => {
          if (item.kind === 'header') {
            return <SectionTitle className="mt-5 mb-1">{item.label}</SectionTitle>
          }
          const s = item.row
          const badge = STATUS[s.status] || { text: s.status, tone: 'neutral' }
          return (
            <ListRow
              first={item.first}
              onPress={() => router.push(`/hyrox/${s.id}`)}
              title={s.focus || 'No focus set'}
              detail={`Session ${s.slot}${s.is_benchmark ? ' · benchmark' : ''}`}
              tags={<Tag tone={badge.tone}>{badge.text}</Tag>}
            />
          )
        }}
      />
    </>
  )
}
