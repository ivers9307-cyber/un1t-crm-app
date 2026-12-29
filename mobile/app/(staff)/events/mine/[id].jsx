// HOSTAPP.1 — one of "My events": an event run by the host this person is
// linked to. Where it stands with the public, who has come, the door, and its
// details. Sales, entries and emails to attendees stay in the host's own portal.
import { useCallback, useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { eventKindLabel } from 'shared/events'
import { useAuth } from '../../../../lib/auth-context'
import { getCheckinRoster } from '../../../../lib/event-checkin-api'
import { editElsewhere, isBareDraft } from '../../../../lib/event-form'
import { eventDateLabel } from '../../../../lib/events-api'
import { colors } from '../../../../lib/colors'
import { Text } from '../../../../components/ui/Text'
import Button from '../../../../components/ui/Button'
import Notice from '../../../../components/ui/Notice'
import Tag from '../../../../components/ui/Tag'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { EventDetailsList, EventSaleCard } from '../../../../components/EventSetup'

export default function MyEvent() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const { host } = useAuth()
  const canView = Boolean(host?.id)
  const [data, setData] = useState(null) // { event, counts }: never the names
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const res = await getCheckinRoster(id, { mine: true })
    if (res?.success !== true) { setError(res?.error || 'The event could not be read.'); return }
    setError(null)
    setData({ event: res.data.event, counts: res.data.counts })
  }, [id])
  useFocusEffect(useCallback(() => { if (canView) load() }, [canView, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  const event = data?.event
  const counts = data?.counts
  const draft = isBareDraft(event)
  const elsewhere = event ? editElsewhere(event) : null
  const openEdit = () => router.push(`/events/edit/${id}?mine=1`)
  const start = event?.waves?.[0]?.start_time || event?.start_time

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: event?.name || 'Event', headerLeft: () => <BackHeaderLeft label="Events" fallbackHref="/events?mine=1" /> }} />
      {!canView ? (
        <View className="px-4"><Notice>Your login is not linked to an event host.</Notice></View>
      ) : !event ? (
        <View className="px-4">
          {error ? <Notice tone="rose" onAction={load} actionLabel="Try again">{error}</Notice>
            : <View className="items-center py-12"><ActivityIndicator color={colors.accent} /></View>}
        </View>
      ) : (
        <ScrollView
          contentContainerClassName="px-4 pb-12"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        >
          {error ? <Notice tone="rose" className="mb-3">{error}</Notice> : null}
          <View className="mb-3 flex-row items-center gap-3">
            <Tag tone="plum">{eventKindLabel(event.kind)}</Tag>
            <Text className="flex-1 text-[15px] text-un1t-subtle">
              {eventDateLabel(event.race_date)}{start ? ` at ${String(start).slice(0, 5)}` : ''}
            </Text>
          </View>
          <EventSaleCard setup={event} today={event.today} pageUrl={event.public_url} onChanged={load} />
          {draft ? null : (
            <>
              <View className="mb-4 rounded-2xl bg-un1t-surface p-4">
                <Text className="mb-0.5 text-[15px] text-un1t-subtle">Checked in</Text>
                {counts?.expected > 0 ? (
                  <Text className="text-[28px] leading-[34px] font-semibold text-un1t-text">{counts.present} <Text className="text-row font-normal text-un1t-subtle">/ {counts.expected} people</Text></Text>
                ) : <Text className="text-[15px] text-un1t-subtle">Nobody has booked yet.</Text>}
              </View>
              <Button
                size="lg"
                label="Attendees & check in"
                onPress={() => router.push(`/races/checkin/${id}?mine=1`)}
                icon={<Ionicons name="checkmark-done-outline" size={18} color={colors.bg} />}
                className="mb-6"
              />
            </>
          )}
          {elsewhere ? <Notice>{elsewhere}</Notice> : <EventDetailsList setup={event} onEdit={openEdit} />}
        </ScrollView>
      )}
    </View>
  )
}
