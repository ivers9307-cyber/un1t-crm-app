// EVENT-CHECKIN.E — mobile events browse list (all kinds). Mirrors web
// /events (EVENTSLIST.1): the next event on top, the rest by month, past
// events on their own tab, with a search and a type filter. How events are
// grouped and filtered is shared/event-list, the web's own. Every row opens the
// event's own page; "+" starts a new one (EVENTFORM.APP).
// Gated by canMobile('races') — the same key that gates the whole events
// feature. The list endpoint is staff-accessible, so door staff see it.
import { useState, useCallback } from 'react'
import { View, ScrollView, RefreshControl, ActivityIndicator, Pressable } from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tabs from '../../../components/ui/Tabs'
import Tag from '../../../components/ui/Tag'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listEvents } from '../../../lib/events-api'
import { eventKindLabel, isRaceKind } from 'shared/events'
import {
  ALL, eventDayParts, eventFillPercent, eventKindOptions, eventPeopleText, eventPlacesText, eventRoomText,
  filterEvents, groupEventsByMonth, nextEventLabel, splitNextEvent,
} from 'shared/event-list'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const time = (e) => (e.start_time ? String(e.start_time).slice(0, 5) : '')
// A server that has not been updated yet sends only its own summary line.
const placesText = (e) => (e.taken === undefined ? e.signup_summary : eventPlacesText(e))

function DayTile({ date }) {
  const d = eventDayParts(date)
  return (
    <View className="w-[56px] items-center justify-center rounded-xl bg-un1t-surface py-1.5" accessible={false} importantForAccessibility="no-hide-descendants">
      {d ? (
        <>
          <Text className="text-[13px] text-un1t-subtle">{d.month}</Text>
          <Text className="text-[20px] font-bold text-un1t-text">{d.day}</Text>
        </>
      ) : <Ionicons name="calendar-outline" size={22} color={colors.subtle} />}
    </View>
  )
}

function EventRow({ event, isPast, first, onPress }) {
  const d = eventDayParts(event.race_date)
  const when = isPast ? d && `${d.weekday} ${d.day} ${d.month}` : [d?.weekday, time(event)].filter(Boolean).join(' ')
  const extra = [placesText(event), eventPeopleText(event), event.waiting > 0 && eventRoomText(event)].filter(Boolean).join(', ')
  return (
    <ListRow
      first={first}
      onPress={onPress}
      left={isPast ? null : <DayTile date={event.race_date} />}
      title={event.name || 'Event'}
      detail={(
        <>
          <Text className="mt-0.5 text-[15px] text-un1t-subtle">
            {[when, eventKindLabel(event.kind), event.hosted_by].filter(Boolean).join(', ')}
          </Text>
          <View className="mt-1 flex-row flex-wrap items-center gap-x-2.5 gap-y-1">
            {event.sale ? <Tag tone={event.sale.tone} className="self-center">{event.sale.label}</Tag> : null}
            <Text className="text-[15px] text-un1t-text">{extra}</Text>
          </View>
        </>
      )}
    />
  )
}

function NextEvent({ event, onOpen, onDoor, onPeople }) {
  const d = eventDayParts(event.race_date)
  const isRace = isRaceKind(event.kind)
  const pct = eventFillPercent(event)
  const room = [eventRoomText(event), eventPeopleText(event)].filter(Boolean).join(', ')
  return (
    <View className="mb-6 mt-1 rounded-2xl bg-un1t-selected p-4">
      <Pressable onPress={onOpen} accessibilityRole="button" className="active:opacity-60">
        <Text className="text-[15px] font-semibold text-un1t-accent-hover">{nextEventLabel(event.days_away)}</Text>
        <Text className="mt-0.5 text-[20px] font-bold text-un1t-text">{event.name}</Text>
        <Text className="mt-0.5 text-[15px] text-un1t-subtle">
          {[[d?.long, time(event) && `at ${time(event)}`].filter(Boolean).join(' '), event.hosted_by].filter(Boolean).join(', ')}
        </Text>
        {pct === null ? null : (
          <View className="mt-3 h-1.5 overflow-hidden rounded-full bg-un1t-bg">
            <View className="h-full rounded-full bg-un1t-accent" style={{ width: `${pct}%` }} />
          </View>
        )}
        <View className="mt-2 flex-row flex-wrap items-center gap-x-2.5 gap-y-1">
          <Text className="text-[15px] text-un1t-text">
            <Text className="font-semibold">{placesText(event)}</Text>{room ? `, ${room}` : ''}
          </Text>
          {event.sale && event.sale.label !== 'On sale' ? <Tag tone={event.sale.tone} className="self-center">{event.sale.label}</Tag> : null}
        </View>
      </Pressable>
      <View className="mt-3.5 flex-row gap-2">
        <Button className="flex-1" label={isRace ? 'Race day' : 'Check in'} onPress={onDoor} />
        <Button className="flex-1 !bg-un1t-bg" variant="secondary" label={isRace ? 'Teams' : 'Attendees'} onPress={onPeople} />
      </View>
    </View>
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
  const [tab, setTab] = useState('upcoming')
  const [kind, setKind] = useState(ALL)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')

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

  // Every kind opens its own page: a race's has "Race-day control" on it, and
  // the next event's card keeps its own button straight to the board.
  function openEvent(ev) { router.push(`/events/${ev.id}`) }

  function toggleSearch() {
    setSearching((on) => !on)
    setQuery('')
  }

  const isPast = tab === 'past'
  const inTab = events.filter((e) => (e.is_upcoming === false) === isPast)
  const pastCount = events.filter((e) => e.is_upcoming === false).length
  const kinds = eventKindOptions(events)
  // Another studio may not have the kind that was picked here.
  const kindNow = kinds.some((k) => k.value === kind) ? kind : ALL
  const filtering = kindNow !== ALL || query.trim() !== ''
  const found = filterEvents(inTab, { query, kind: kindNow })
  // While someone is looking for an event, the answer is one plain list.
  const { next, rest } = isPast || filtering ? { next: null, rest: found } : splitNextEvent(found)

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Events', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />, headerRight: canView ? () => (
        <View className="-mr-2 flex-row">
          <Pressable onPress={toggleSearch} accessibilityRole="button" accessibilityLabel={searching ? 'Close search' : 'Search events'} className="h-[44px] w-[44px] items-center justify-center active:opacity-60">
            <Ionicons name={searching ? 'close' : 'search'} size={24} color={colors.accent} />
          </Pressable>
          <Pressable onPress={() => router.push('/events/new')} accessibilityRole="button" accessibilityLabel="New event" className="h-[44px] w-[44px] items-center justify-center active:opacity-60">
            <Ionicons name="add" size={28} color={colors.accent} />
          </Pressable>
        </View>
      ) : undefined }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-row font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Events are only shown where they're enabled for you.</Text>
        </View>
      ) : (
        <>
          {searching ? (
            <View className="mx-4 mb-2 min-h-[46px] flex-row items-center rounded-[10px] bg-un1t-control pl-3">
              <Ionicons name="search" size={18} color={colors.subtle} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                autoFocus
                placeholder="Search events"
                placeholderTextColor={colors.subtle}
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search events"
                className="min-h-[44px] flex-1 px-2 py-0 text-[16px] text-un1t-text"
              />
            </View>
          ) : null}
          <View className="mx-4 mb-2 flex-row gap-1 rounded-xl bg-un1t-control p-1">
            {[['upcoming', 'Upcoming', events.length - pastCount], ['past', 'Past', pastCount]].map(([key, label, count]) => (
              <Pressable
                key={key}
                onPress={() => setTab(key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === key }}
                className={`min-h-[44px] flex-1 items-center justify-center rounded-[9px] ${tab === key ? 'bg-un1t-bg' : ''}`}
              >
                <Text className={`text-[15px] font-semibold ${tab === key ? 'text-un1t-text' : 'text-un1t-subtle'}`}>{label}{loading || error ? '' : ` ${count}`}</Text>
              </Pressable>
            ))}
          </View>
          {kinds.length > 1 ? (
            <View className="px-1 pb-2">
              <Tabs tabs={[{ key: ALL, label: 'All types' }, ...kinds.map((k) => ({ key: k.value, label: k.label }))]} value={kindNow} onChange={setKind} />
            </View>
          ) : null}

          <ScrollView
            contentContainerClassName="px-4 pb-10"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error && (
              <Notice tone="rose" className="mb-3">{error}</Notice>
            )}

            {loading && events.length === 0 ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : found.length === 0 ? (error ? null : (
              <View className="py-16 items-center px-6">
                <Ionicons name={filtering ? 'search' : 'calendar-outline'} size={30} color={colors.subtle} />
                <Text className="text-row font-semibold text-un1t-text mt-3">{filtering ? 'No events match' : isPast ? 'No past events yet' : 'No upcoming events'}</Text>
                <Text className="text-[15px] text-un1t-subtle text-center mt-1">
                  {filtering ? 'Try a different search or type.' : isPast ? 'An event moves here the day after it runs.' : `Events at ${activeLocation?.name || 'this studio'} show up here.`}
                </Text>
                {filtering ? <Button className="mt-4" variant="secondary" label="Clear filters" onPress={() => { setKind(ALL); setQuery('') }} />
                  : isPast ? null : <Button className="mt-4" label="New event" onPress={() => router.push('/events/new')} />}
              </View>
            )) : (
              <>
                {next ? (
                  <NextEvent
                    event={next}
                    onOpen={() => openEvent(next)}
                    onDoor={() => router.push(isRaceKind(next.kind) ? `/races/${next.id}` : `/races/checkin/${next.id}`)}
                    onPeople={() => router.push(`/events/entries/${next.id}`)}
                  />
                ) : null}
                {groupEventsByMonth(rest).map((g) => (
                  <View key={g.key} className="mb-5">
                    <SectionTitle className="mb-1">{g.label}</SectionTitle>
                    {g.events.map((ev, i) => (
                      <EventRow key={ev.id} event={ev} isPast={isPast} first={i === 0} onPress={() => openEvent(ev)} />
                    ))}
                  </View>
                ))}
              </>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}
