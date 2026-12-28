// W3 — race picker. Lists races at the active studio (the manager-gated
// GET /api/races); tap one to open its control board. Gated by
// canMobile(races) (manager+ default, matching the route).
import { useState, useCallback } from 'react'
import { View, ScrollView, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { classifyBookingState } from 'shared/race-control'
import { listRaces, raceDateLabel } from '../../../lib/races-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

function summarise(registrations) {
  let teams = 0, onCourse = 0, completed = 0
  for (const r of registrations || []) {
    const s = classifyBookingState(r)
    if (s === 'no_show') continue
    teams++
    if (s === 'on_course') onCourse++
    else if (s === 'completed') completed++
  }
  return { teams, onCourse, completed }
}

export default function RacesList() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canMobile(profile, 'races', activeLocation)

  const [races, setRaces] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const res = await listRaces({ locationId: activeLocation?.id })
    if (res.success === false) { setError(res.error || 'Failed to load'); setRaces([]); return }
    setError(null)
    setRaces(Array.isArray(res.data) ? res.data : [])
  }, [activeLocation?.id])

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canView, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Races', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Race-day control is manager+ and only where races are enabled.</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerClassName="px-4 pb-10"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        >
          {error && (
            <Notice tone="rose" className="mb-3">{error}</Notice>
          )}

          {loading ? (
            <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
          ) : races.length === 0 ? (
            <View className="py-16 items-center px-6">
              <Ionicons name="flag-outline" size={30} color={colors.subtle} />
              <Text className="text-base font-semibold text-un1t-text mt-3">No races</Text>
              <Text className="text-[15px] text-un1t-subtle text-center mt-1">Races at {activeLocation?.name || 'this studio'} show up here. Create them on the web.</Text>
            </View>
          ) : (
            races.map((race, i) => {
              const { teams, onCourse, completed } = summarise(race.registrations)
              return (
                <ListRow
                  key={race.id}
                  first={i === 0}
                  onPress={() => router.push(`/races/${race.id}`)}
                  title={race.name || 'Race'}
                  detail={(
                    <>
                      {race.race_date ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{raceDateLabel(race.race_date)}</Text> : null}
                      <Text className="mt-0.5 text-[15px] text-un1t-subtle">{teams} team{teams === 1 ? '' : 's'} · {completed} finished</Text>
                    </>
                  )}
                  tags={onCourse > 0 ? <Tag tone="mint">{onCourse} on course</Tag> : null}
                />
              )
            })
          )}
        </ScrollView>
      )}
    </View>
  )
}
