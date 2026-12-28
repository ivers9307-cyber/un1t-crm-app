// SPEND.P3 (mobile) — "My receipts": the caller's own company-card
// receipt submissions.
//
// Every receipt the caller has snapped, newest first. Tap a row to drill
// into /card-receipts/[id] (detail + view receipt). FAB → /card-receipts/new
// to capture a fresh one. Pull-to-refresh + useFocusEffect refetch so a
// freshly submitted receipt lands immediately on the back-bounce.
//
// There's no approver queue and no per-status branching — once submitted,
// a receipt is simply "With accounts" (the bookkeeper reads the details
// off the photo and files it to Xero downstream in /invoices).
//
// It's a folder route reached from the More launcher (so it crosses the
// tab→stack boundary and needs an explicit BackHeaderLeft chevron) and
// it's gated on the card_receipts mobile permission.

import { useState, useCallback } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl, ActivityIndicator,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listCardReceipts, formatSubmittedAt } from '../../../lib/card-receipts-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import TabletConstrained from '../../../components/TabletConstrained'
import { colors } from '../../../lib/colors'

export default function CardReceiptsList() {
  const router = useRouter()
  const { profile, activeLocation } = useAuth()
  const canView = canMobile(profile, 'card_receipts', activeLocation)

  const [receipts, setReceipts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const fetchList = useCallback(async () => {
    setError(null)
    const r = await listCardReceipts()
    if (r.success === false) {
      setError(r.error || 'Failed to load')
      setReceipts([])
    } else {
      setReceipts(r.data || [])
    }
  }, [])

  // Re-fetch on focus — covers the round-trip from /new and
  // /card-receipts/[id] back to the list.
  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    fetchList().finally(() => setLoading(false))
  }, [canView, fetchList]))

  async function onRefresh() {
    setRefreshing(true)
    await fetchList()
    setRefreshing(false)
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'Card receipts',
          headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
        }}
      />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Ionicons name="card-outline" size={32} color={colors.subtle} />
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[13px] text-un1t-subtle text-center mt-1">
            Company-card receipts aren&rsquo;t enabled for you at {activeLocation?.name || 'this studio'}.
          </Text>
        </View>
      ) : (
        <>
          {/* STUDIO-IPAD.3 — constrain content on tablet; the floating +
              button stays anchored to the device edge. */}
          <TabletConstrained className="flex-1">
          <ScrollView
            contentContainerStyle={{ padding: 16, paddingBottom: 96 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.subtle} />}
          >
            <Text className="text-2xl font-bold text-un1t-text mb-1">My receipts</Text>
            <Text className="text-sm text-un1t-subtle mb-5">
              Snap a receipt the moment you pay on the company card. Accounts read
              the details off the photo and file it to Xero — you don&rsquo;t type anything.
            </Text>

            {loading ? (
              <View className="py-16 items-center">
                <ActivityIndicator color={colors.subtle} />
              </View>
            ) : error ? (
              <View className="bg-tone-rose border border-tone-rose rounded-xl p-4">
                <Text className="text-sm text-tone-rose-ink">{error}</Text>
              </View>
            ) : receipts.length === 0 ? (
              <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-8 items-center">
                <Ionicons name="card-outline" size={32} color={colors.subtle} />
                <Text className="text-sm text-un1t-subtle mt-2 text-center">
                  No card receipts yet. Tap + to snap your first.
                </Text>
              </View>
            ) : (
              receipts.map((r) => (
                <Pressable
                  key={r.id}
                  onPress={() => router.push(`/card-receipts/${r.id}`)}
                  className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-2 active:opacity-70"
                >
                  <View className="flex-row items-center justify-between mb-1.5">
                    <Text className="text-base font-semibold text-un1t-text">
                      {formatSubmittedAt(r.submitted_at)}
                    </Text>
                    {r.card_last4 ? (
                      <Text className="text-[13px] text-un1t-subtle">••{r.card_last4}</Text>
                    ) : null}
                  </View>
                  {r.notes ? (
                    <Text className="text-sm text-un1t-subtle mb-2" numberOfLines={2}>
                      {r.notes}
                    </Text>
                  ) : null}
                  <View className="px-2 py-0.5 rounded-full flex-row items-center self-start bg-tone-apricot">
                    <Ionicons name="time-outline" size={11} color={colors.tone.apricot.ink} />
                    <Text className="text-[13px] font-medium ml-1 text-tone-apricot-ink">
                      With accounts
                    </Text>
                  </View>
                </Pressable>
              ))
            )}
          </ScrollView>
          </TabletConstrained>

          {/* Floating "new receipt" button */}
          <Pressable
            onPress={() => router.push('/card-receipts/new')}
            className="absolute bottom-6 right-6 w-14 h-14 rounded-full bg-un1t-accent items-center justify-center shadow-lg active:opacity-80"
            style={{ shadowColor: colors.text, shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Capture a new card receipt"
          >
            <Ionicons name="add" size={28} color={colors.bg} />
          </Pressable>
        </>
      )}
    </View>
  )
}
