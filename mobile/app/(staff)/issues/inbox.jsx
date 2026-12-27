// W1 — issue triage: the handler inbox. Owner/master only (gated by the
// issue_triage mobile permission + isHandler server-side). Lists issues
// at the active studio; tap to claim / resolve / close. Open work shows
// first; Resolved / Closed are history tabs.
import { useState, useCallback } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Notice from '../../../components/ui/Notice'
import Tabs from '../../../components/ui/Tabs'
import Tag from '../../../components/ui/Tag'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listInboxIssues, ISSUE_STATUS_LABELS, ISSUE_STATUS_TONE } from '../../../lib/issues-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const TABS = [
  { key: 'open', label: 'Open', status: undefined },        // server default = open + in_progress
  { key: 'resolved', label: 'Resolved', status: 'resolved' },
  { key: 'closed', label: 'Closed', status: 'closed' },
]

function fmtWhen(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function IssueInbox() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canTriage = canMobile(profile, 'issue_triage', activeLocation)

  const [tab, setTab] = useState('open')
  const [issues, setIssues] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    const status = TABS.find(t => t.key === tab)?.status
    const res = await listInboxIssues({ status })
    if (res.success === false) { setError(res.error || 'Failed to load issues'); setIssues([]); return }
    setIssues(Array.isArray(res.data) ? res.data : [])
  }, [tab])

  useFocusEffect(useCallback(() => {
    if (!canTriage) { setLoading(false); return }
    load().finally(() => setLoading(false))
  }, [canTriage, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'Issue inbox',
          headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
        }}
      />

      {!canTriage ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">
            The issue inbox is owner/master only.
          </Text>
        </View>
      ) : (
        <>
          <View className="px-4 pb-3">
            <Tabs tabs={TABS} value={tab} onChange={(key) => { setTab(key); setLoading(true) }} />
          </View>

          <ScrollView
            contentContainerClassName="px-4 pb-10"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

            {loading ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
            ) : issues.length === 0 ? (
              <View className="py-16 items-center px-6">
                <Ionicons name="checkmark-done-circle-outline" size={42} color={colors.accent} />
                <Text className="text-base font-semibold text-un1t-text mt-3">
                  {tab === 'open' ? 'Nothing to triage' : 'None here'}
                </Text>
                <Text className="text-[15px] text-un1t-subtle text-center mt-1">
                  {tab === 'open' ? 'Reported issues at this studio will show up here.' : 'Pull down to refresh.'}
                </Text>
              </View>
            ) : (
              issues.map(it => (
                <Pressable
                  key={it.id}
                  onPress={() => router.push(`/issues/inbox/${it.id}`)}
                  accessibilityRole="button"
                  className="bg-un1t-surface rounded-2xl p-4 mb-3 active:bg-un1t-control"
                >
                  <View className="flex-row items-center justify-between mb-1.5">
                    <Tag tone={ISSUE_STATUS_TONE[it.status] || ISSUE_STATUS_TONE.open}>{ISSUE_STATUS_LABELS[it.status] || it.status}</Tag>
                    <View className="flex-row items-center">
                      {Array.isArray(it.issue_attachments) && it.issue_attachments.length > 0 && (
                        <View className="flex-row items-center mr-2" accessible accessibilityLabel={`${it.issue_attachments.length} photo${it.issue_attachments.length === 1 ? '' : 's'}`}>
                          <Ionicons name="image-outline" size={16} color={colors.subtle} />
                          <Text className="text-[13px] text-un1t-subtle ml-1">{it.issue_attachments.length}</Text>
                        </View>
                      )}
                      <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
                    </View>
                  </View>
                  <Text className="text-base text-un1t-text" numberOfLines={2}>{it.description}</Text>
                  <Text className="text-[13px] text-un1t-subtle mt-1.5">
                    {it.submitter?.full_name ? `${it.submitter.full_name} · ` : ''}{fmtWhen(it.created_at)}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}
