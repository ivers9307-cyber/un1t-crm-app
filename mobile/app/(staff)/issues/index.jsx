// REPORT-ISSUE.1 — list of the signed-in user's own issue reports,
// newest first. Status pill on each row + a + button to submit a
// new one. Empty state CTAs to the submit form.

import { useState, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator, RefreshControl,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { listMyIssues, ISSUE_STATUS_LABELS, ISSUE_STATUS_TONE } from '../../../lib/issues-api'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { studioDateLabel } from '../../../lib/studio-zone'
import { colors } from '../../../lib/colors'

function timeAgo(iso, zone) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  const min = Math.floor(ms / 60_000)
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d ago`
  return studioDateLabel(iso, zone)
}

export default function IssuesListScreen() {
  const zone = useStudioZone()
  const router = useRouter()
  const [issues, setIssues] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    const r = await listMyIssues()
    if (r.success === false) {
      setError(r.error || 'Could not load reports')
      setIssues([])
      return
    }
    setError(null)
    setIssues(r.data || [])
  }, [])

  useFocusEffect(useCallback(() => {
    let alive = true
    load().catch(() => {})
    return () => { alive = false; void alive }
  }, [load]))

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  if (issues === null) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <ScrollView
        contentContainerClassName="px-4 pb-28"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

        {issues.length === 0 ? (
          <View className="items-center py-16 px-6">
            <Ionicons name="alert-circle-outline" size={42} color={colors.subtle} />
            <Text className="text-base font-semibold text-un1t-text mt-3 mb-1">No reports yet</Text>
            <Text className="text-[15px] text-un1t-subtle text-center mb-6">
              Spotted something broken, dirty, or unsafe in the studio? Let the team know with a quick photo.
            </Text>
            <Button label="Report a problem" onPress={() => router.push('/issues/new')} icon={<Ionicons name="add" size={20} color={colors.bg} />} />
          </View>
        ) : (
          <View className="gap-3">
            {issues.map((i) => (
              <Pressable
                key={i.id}
                onPress={() => router.push(`/issues/${i.id}`)}
                accessibilityRole="button"
                className="bg-un1t-surface rounded-2xl p-4 active:bg-un1t-control"
              >
                <View className="flex-row items-start justify-between gap-3 mb-1">
                  <Tag tone={ISSUE_STATUS_TONE[i.status] || ISSUE_STATUS_TONE.open}>{ISSUE_STATUS_LABELS[i.status] || i.status}</Tag>
                  <Text className="text-[13px] text-un1t-subtle">{timeAgo(i.created_at, zone)}</Text>
                </View>
                <Text className="text-base text-un1t-text mt-1" numberOfLines={3}>
                  {i.description}
                </Text>
                <View className="flex-row flex-wrap items-center mt-2 gap-x-3 gap-y-1">
                  {i.locations?.name && (
                    <View className="shrink flex-row items-center">
                      <Ionicons name="location-outline" size={16} color={colors.subtle} />
                      <Text className="shrink text-[13px] text-un1t-subtle ml-1">{i.locations.name}</Text>
                    </View>
                  )}
                  {Array.isArray(i.issue_attachments) && i.issue_attachments.length > 0 && (
                    <View className="flex-row items-center">
                      <Ionicons name="image-outline" size={16} color={colors.subtle} />
                      <Text className="text-[13px] text-un1t-subtle ml-1">
                        {i.issue_attachments.length} photo{i.issue_attachments.length === 1 ? '' : 's'}
                      </Text>
                    </View>
                  )}
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      {/* FAB */}
      {issues.length > 0 && (
        <Pressable
          onPress={() => router.push('/issues/new')}
          accessibilityRole="button"
          accessibilityLabel="Report a problem"
          className="absolute bottom-6 right-6 bg-un1t-accent active:opacity-80 w-14 h-14 rounded-full items-center justify-center shadow-lg"
        >
          <Ionicons name="add" size={26} color={colors.bg} />
        </Pressable>
      )}
    </View>
  )
}
