// EVENT-CHECKIN.E — mobile events browse list (all kinds). Mirrors web
// /events. Race rows open the existing race-day control board; non-race
// rows open the event detail (→ the kind-agnostic check-in roster).
// Gated by canMobile('races') — the same key that gates the whole events
// feature. The list endpoint is staff-accessible, so door staff see it.
import { useState, useCallback } from 'react'
import { View, ScrollView, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listEvents, eventDateLabel } from '../../../lib/events-api'
import { eventKindLabel, isRaceKind } from 'shared/events'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

function EventRow({ event, first, onPress }) {
  return (
    <ListRow
      first={first}
      onPress={onPress}
      title={event.name || 'Event'}
      detail={(
        <>
          {event.race_date ? (
            <Text className="mt-0.5 text-[15px] text-un1t-subtle">
              {eventDateLabel(event.race_date)}
              {event.start_time ? ` · ${String(event.start_time).slice(0, 5)}` : ''}
            </Text>
          ) : null}
          <Text className="mt-0.5 text-[15px] text-un1t-subtle">{event.signup_summary}</Text>
        </>
      )}
      tags={(
        <>
          <Tag tone="plum">{eventKindLabel(event.kind)}</Tag>
          {event.active === false ? <Tag>Inactive</Tag> : null}
        </>
      )}
    />
  )
}

export default function EventsList() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canMobile(profile, 'races', activeLocation)

  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const res = await listEvents({ locationId: activeLocation?.id })
    if (res.success === false) { setError(res.error || 'Failed to load'); setEvents([]); return }
    setError(null)
    setEvents(Array.isArray(res.data) ? res.data : [])
  }, [activeLocation?.id])

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canView, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  function openEvent(ev) {
    // Race → existing control board; non-race → the event detail.
    if (isRaceKind(ev.kind)) router.push(`/races/${ev.id}`)
    else router.push(`/events/${ev.id}`)
  }

  // First past event marks where the "Past" divider goes.
  const firstPastId = events.find((e) => e.is_upcoming === false)?.id || null

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Events', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Events are only shown where they're enabled for you.</Text>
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
          ) : events.length === 0 ? (
            <View className="py-16 items-center px-6">
              <Ionicons name="calendar-outline" size={30} color={colors.subtle} />
              <Text className="text-base font-semibold text-un1t-text mt-3">No events</Text>
              <Text className="text-[15px] text-un1t-subtle text-center mt-1">Events at {activeLocation?.name || 'this studio'} show up here. Create them on the web.</Text>
            </View>
          ) : (
            events.map((ev, i) => (
              <View key={ev.id}>
                {ev.id === firstPastId && (
                  <SectionTitle className="mt-5 mb-1">Past</SectionTitle>
                )}
                <EventRow event={ev} first={i === 0 || ev.id === firstPastId} onPress={() => openEvent(ev)} />
              </View>
            ))
          )}
        </ScrollView>
      )}
    </View>
  )
}
