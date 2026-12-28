// INCPLAN.3 — the plans the person may see (their own; a manager also sees those they manage), one
// row each: person, tier, pay now, KPI bonus so far. Tap one for the plan. Read-only.
// GET /api/incentive-plans decides who sees which plan; the list reads no live figures, so a tier or a
// pay that is not known says "Open the plan", never a zero. The words are shared/incentive-words', the
// same as the web list's.
import { useState, useCallback } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { ENDED, euro, bonusWords, paidTierWords, planStateLabel } from 'shared/incentive-words'
import { listPlans } from '../../../lib/incentive-plans-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const OPEN_THE_PLAN = 'Open the plan'

function Figure({ label, value }) {
  return (
    <View className="flex-1 mr-2">
      <Text className="text-[13px] text-un1t-subtle">{label}</Text>
      <Text className="text-sm font-semibold text-un1t-text mt-0.5">{value}</Text>
    </View>
  )
}

export default function PlansList() {
  const router = useRouter()
  const [plans, setPlans] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const rows = await listPlans()
      setError(null)
      setPlans(rows)
    } catch (err) {
      setError(err?.message || 'Failed to load')
      setPlans([])
    }
  }, [])

  useFocusEffect(useCallback(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Plans', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />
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
        ) : plans.length === 0 ? (
          error ? null : (
            <View className="py-16 items-center px-6">
              <Ionicons name="ribbon-outline" size={30} color={colors.subtle} />
              <Text className="text-base font-semibold text-un1t-text mt-3">No plans to show.</Text>
            </View>
          )
        ) : (
          plans.map((row) => {
            const bonus = bonusWords(
              {
                amount: row.bonus_so_far ?? null,
                quarters: typeof row.bonus_quarters === 'number' ? row.bonus_quarters : null,
                of: typeof row.bonus_of === 'number' ? row.bonus_of : null,
              },
              { unreadable: row.bonus_unreadable === true })
            const state = planStateLabel(row)
            return (
              <Pressable
                key={row.id}
                onPress={() => router.push(`/plan/${row.id}`)}
                className="bg-white border border-un1t-border rounded-2xl p-4 mb-2 active:opacity-70"
                accessibilityRole="button"
              >
                <Text className="text-base font-semibold text-un1t-text" numberOfLines={1}>{row.person_name || 'Unnamed'}</Text>
                <Text className="text-[13px] text-un1t-subtle mt-0.5" numberOfLines={1}>{[row.role_label, state].filter(Boolean).join(' · ')}</Text>
                <View className="flex-row mt-3">
                  <Figure label="Tier" value={paidTierWords(row.paid_tier) ?? OPEN_THE_PLAN} />
                  <Figure label="Pay now" value={row.state === 'ended' ? ENDED : euro(row.provisional_pay?.total) ?? OPEN_THE_PLAN} />
                  <Figure label="KPI bonus" value={bonus.value} />
                </View>
              </Pressable>
            )
          })
        )}
      </ScrollView>
    </View>
  )
}
