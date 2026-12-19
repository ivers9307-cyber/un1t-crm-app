// PUSH-HISTORY.1 — Notifications: the pushes the signed-in person was sent in
// the last 30 days, newest first, grouped by day. A push that was missed used
// to be gone; this is where to find it. Tapping a row goes where tapping the
// push itself would have gone.
//
// For every signed-in staff member: there is no permission key, because the
// list is the person's own (GET /api/mobile/notifications answers the
// caller's rows and takes no person or studio).
//
// The decisions live in tested pure code (there is no RN component test
// runner): notifications-api (the call), notification-history (the days, the
// times, the paging merge) and notification-side (openNotification, the SAME
// function the root layout calls for a tapped push; notificationOpens, which
// says whether a row leads anywhere). tests/mobile-notifications-screen.test.js
// pins this screen's use of them.
//
// Loaded once when the screen opens, then by pull to refresh and Load more.
// Deliberately NOT reloaded on focus: coming back from a row that was opened
// must find the list where it was left, not reset to its first page.
import { useState, useCallback, useEffect, useRef } from 'react'
import { View, Text, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { listNotifications } from '../../../lib/notifications-api'
import { groupNotificationsByDay, appendNotifications, notificationRowLabel } from '../../../lib/notification-history'
import { openNotification, notificationOpens } from '../../../lib/notification-side'
import { writeLastSide } from '../../../lib/last-side'
import BackHeaderLeft from '../../../components/BackHeaderLeft'

function Row({ item, dayLabel, onOpen }) {
  const opens = notificationOpens(item.data)
  const content = (
    <>
      <View className="flex-row items-start">
        <Text className="flex-1 text-base font-semibold text-un1t-text" numberOfLines={2}>{item.title}</Text>
        {item.time ? <Text className="text-xs text-un1t-muted ml-3 mt-1">{item.time}</Text> : null}
        {opens ? <Ionicons name="chevron-forward" size={16} color="#94A3B8" style={{ marginLeft: 4, marginTop: 3 }} /> : null}
      </View>
      {item.body ? <Text className="text-sm text-un1t-subtle mt-1" numberOfLines={4}>{item.body}</Text> : null}
    </>
  )
  const label = notificationRowLabel(item, dayLabel)
  // A push that leads nowhere (a test push, a type this build does not know)
  // is shown as plain text: nothing to press, so nothing that does nothing.
  if (!opens) {
    return (
      <View className="bg-white border border-un1t-border rounded-2xl p-4 mb-2" accessible accessibilityLabel={label}>
        {content}
      </View>
    )
  }
  return (
    <Pressable
      onPress={() => onOpen(item)}
      className="bg-white border border-un1t-border rounded-2xl p-4 mb-2 active:opacity-70"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens what this notification is about"
    >
      {content}
    </Pressable>
  )
}

export default function NotificationsScreen() {
  const router = useRouter()

  const [rows, setRows] = useState([])
  const [nextBefore, setNextBefore] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)
  const [moreError, setMoreError] = useState(null)

  // Each fresh read of the first page starts a new generation. An answer from
  // an older one (a Load more overtaken by a refresh, or anything that lands
  // after the screen has gone) is dropped rather than mixed into the list.
  const generation = useRef(0)
  useEffect(() => () => { generation.current = -1 }, [])

  const loadFirst = useCallback(async () => {
    const mine = generation.current + 1
    generation.current = mine
    try {
      const page = await listNotifications()
      if (generation.current !== mine) return
      setRows(page.notifications)
      setNextBefore(page.nextBefore)
      setError(null)
      setMoreError(null)
    } catch (err) {
      if (generation.current !== mine) return
      // What is already on screen stays: a failed refresh is not an empty list.
      setError(err?.message || 'Could not load notifications')
    }
  }, [])

  useEffect(() => {
    loadFirst().finally(() => { if (generation.current !== -1) setLoading(false) })
  }, [loadFirst])

  async function onRefresh() {
    setRefreshing(true)
    await loadFirst()
    if (generation.current !== -1) setRefreshing(false)
  }

  async function retry() {
    setLoading(true)
    await loadFirst()
    if (generation.current !== -1) setLoading(false)
  }

  async function loadMore() {
    if (!nextBefore || loadingMore) return
    const mine = generation.current
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await listNotifications({ before: nextBefore })
      if (generation.current !== mine) return
      setRows((shown) => appendNotifications(shown, page.notifications))
      setNextBefore(page.nextBefore)
    } catch (err) {
      if (generation.current !== mine) return
      setMoreError(err?.message || 'Could not load more')
    } finally {
      if (generation.current !== -1) setLoadingMore(false)
    }
  }

  // The same function the root layout runs for a tapped push. A row with no
  // route is never given this (see Row); an unknown type simply does nothing.
  // One at a time: a double tap must not push the same screen twice.
  const opening = useRef(false)
  async function open(item) {
    if (opening.current) return
    opening.current = true
    try {
      await openNotification(item.data, { router, writeLastSide })
    } catch {
      // Nothing to show: the row stays where it is and can be pressed again.
    } finally {
      opening.current = false
    }
  }

  const groups = groupNotificationsByDay(rows)

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Notifications', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      <ScrollView
        contentContainerClassName="px-4 pt-3 pb-10"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#111827" />}
      >
        {error ? (
          <View className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 mb-3">
            <Text className="text-sm font-semibold text-red-700">Couldn’t load notifications</Text>
            <Text className="text-xs text-red-700 mt-1">{error}</Text>
            <Pressable
              onPress={retry}
              disabled={loading}
              className="mt-3 bg-red-600 active:opacity-80 px-3 py-2 rounded-md self-start"
              accessibilityRole="button"
              accessibilityLabel="Try again"
            >
              <Text className="text-xs font-semibold text-white">Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {loading ? (
          <View className="py-12 items-center"><ActivityIndicator /></View>
        ) : groups.length === 0 ? (
          error ? null : (
            <View className="py-16 items-center px-6">
              <Ionicons name="notifications-outline" size={30} color="#94A3B8" />
              <Text className="text-base font-semibold text-un1t-text mt-3">Nothing in the last 30 days.</Text>
              <Text className="text-xs text-un1t-subtle text-center mt-1">Notifications sent to you show up here.</Text>
            </View>
          )
        ) : (
          <>
            {groups.map((group) => (
              <View key={group.key} className="mb-2">
                <Text className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle px-1 mb-2 mt-2" accessibilityRole="header">{group.label}</Text>
                {group.items.map((item) => <Row key={item.id} item={item} dayLabel={group.label} onOpen={open} />)}
              </View>
            ))}

            {moreError ? (
              <View className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-2">
                <Text className="text-red-700 text-sm">{moreError}</Text>
              </View>
            ) : null}

            {nextBefore ? (
              <Pressable
                onPress={loadMore}
                disabled={loadingMore}
                className="mt-1 py-3 rounded-xl border border-un1t-border items-center active:opacity-70 flex-row justify-center"
                accessibilityRole="button"
                accessibilityLabel={moreError ? 'Try loading more again' : 'Load more'}
              >
                {loadingMore
                  ? <ActivityIndicator />
                  : <Text className="text-sm font-medium text-un1t-text">{moreError ? 'Try again' : 'Load more'}</Text>}
              </Pressable>
            ) : (
              <Text className="text-center text-xs text-un1t-muted mt-2">That’s everything from the last 30 days.</Text>
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}
