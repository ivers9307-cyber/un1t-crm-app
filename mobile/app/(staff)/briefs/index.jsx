// MCPAGENT.4 — Briefs list: the stored briefs the person may read at the
// active studio, newest first (headlines only). Tap one for the brief.
// Gated in the UI by Contacts (canDashboard: the web key, one toggle for web
// and phone); GET /api/briefs re-checks it on the server and lists only the
// briefs whose list the person is on, unless they are an admin there.
import { useState, useCallback } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { BRIEF_PREPARED_BY } from 'shared/brief-view'
import { useAuth } from '../../../lib/auth-context'
import { canDashboard } from '../../../lib/permissions'
import { listBriefs, briefRowSubtitle } from '../../../lib/briefs-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

export default function BriefsList() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canDashboard(profile, 'contacts', activeLocation)

  const [briefs, setBriefs] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const rows = await listBriefs({ locationId: activeLocation?.id })
      setError(null)
      setBriefs(rows)
    } catch (err) {
      setError(err?.message || 'Failed to load')
      setBriefs([])
    }
  }, [activeLocation?.id])

  // Reload on focus, and when the active studio changes (load closes over it).
  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canView, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Briefs', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[13px] text-un1t-subtle text-center mt-1">Briefs aren’t enabled for you at {activeLocation?.name || 'this studio'}.</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerClassName="px-4 pt-3 pb-10"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
        >
          {error && (
            <View className="bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3">
              <Text className="text-un1t-danger text-sm">{error}</Text>
            </View>
          )}

          {loading ? (
            <View className="py-12 items-center"><ActivityIndicator /></View>
          ) : briefs.length === 0 ? (
            error ? null : (
              <View className="py-16 items-center px-6">
                <Ionicons name="newspaper-outline" size={30} color={colors.subtle} />
                <Text className="text-base font-semibold text-un1t-text mt-3">No briefs yet.</Text>
                <Text className="text-[13px] text-un1t-subtle text-center mt-1">Briefs prepared for {activeLocation?.name || 'this studio'} show up here.</Text>
              </View>
            )
          ) : (
            briefs.map((brief) => (
              <Pressable
                key={brief.id}
                onPress={() => router.push(`/briefs/${brief.id}`)}
                className="bg-white border border-un1t-border rounded-2xl p-4 mb-2 active:opacity-70"
                accessibilityRole="button"
              >
                <Text className="text-base font-semibold text-un1t-text" numberOfLines={2}>{brief.title}</Text>
                <Text className="text-[13px] text-un1t-subtle mt-1">{briefRowSubtitle(brief)}</Text>
                {brief.agent_name ? (
                  <Text className="text-[13px] text-un1t-muted mt-0.5" numberOfLines={1}>{`${BRIEF_PREPARED_BY} ${brief.agent_name}`}</Text>
                ) : null}
              </Pressable>
            ))
          )}
        </ScrollView>
      )}
    </View>
  )
}
