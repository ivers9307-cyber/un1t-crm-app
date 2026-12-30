// NOTIFCENTRE.1 — the person's own notifications, newest first. A row is read
// once it is pressed, here or on the website, and opens what it is about.
import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Stack, useFocusEffect, useRouter } from 'expo-router'
import { timeLabelIn } from 'shared/zoned-time'
import { groupByDay, KEPT_DAYS } from 'shared/staff-notifications'
import { Button, Notice, Tag, Text } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { listNotifications, markRead, pathForItem } from '../../../lib/notifications-api'
import { colors } from '../../../lib/colors'

export default function NotificationsScreen() {
  const router = useRouter()
  const [list, setList] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const turn = useRef(0)

  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      const first = await listNotifications()
      if (mine === turn.current) { setList(first); setError(null) }
    } catch (err) {
      if (mine === turn.current) setError(err.message)
    }
  }, [])
  useFocusEffect(useCallback(() => {
    load()
    return () => { turn.current += 1 }
  }, [load]))

  function open(item) {
    if (!item.read) {
      markRead({ id: item.id })
      setList((l) => ({ ...l, unread: Math.max(0, l.unread - 1), items: l.items.map((i) => (i.id === item.id ? { ...i, read: true } : i)) }))
    }
    const path = pathForItem(item)
    if (path) router.push(path)
  }

  async function readAll() {
    setBusy('read')
    if (await markRead({ up_to: list.items[0].created_at })) {
      setError(null)
      setList((l) => ({ ...l, unread: 0, items: l.items.map((i) => ({ ...i, read: true })) }))
    } else setError('Could not mark them as read. Try again.')
    setBusy(null)
  }

  async function more() {
    setBusy('more')
    const mine = turn.current
    try {
      const page = await listNotifications(list.next)
      if (mine === turn.current) {
        setError(null)
        setList((l) => ({ ...l, next: page.next, items: [...l.items, ...page.items.filter((i) => !l.items.some((had) => had.id === i.id))] }))
      }
    } catch (err) { setError(err.message) }
    setBusy(null)
  }

  const items = list?.items || []
  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'Notifications',
          headerLeft: () => <BackHeaderLeft fallbackHref="/(tabs)" />,
          headerRight: () => (list?.unread > 0 && items.length > 0 ? (
            <Pressable onPress={readAll} disabled={busy !== null} hitSlop={8} accessibilityRole="button" className="min-h-[44px] justify-center">
              <Text className="text-row font-medium text-un1t-accent">Mark all as read</Text>
            </Pressable>
          ) : null),
        }}
      />
      <ScrollView
        contentContainerClassName="px-4 pb-10"
        refreshControl={<RefreshControl refreshing={busy === 'refresh'} onRefresh={async () => { setBusy('refresh'); await load(); setBusy(null) }} tintColor={colors.accent} />}
      >
        {error ? <Notice tone="rose" className="mb-3" onAction={list ? undefined : load} actionLabel="Try again">{error}</Notice> : null}
        {list?.can_write ? (
          <View className="mb-2 flex-row flex-wrap gap-2">
            <Button label="Write a message" onPress={() => router.push('/notifications/write')} />
            <Button label="Sent" variant="secondary" onPress={() => router.push('/notifications/sent')} />
          </View>
        ) : null}
        {!list && !error ? <View className="items-center py-12"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View> : null}
        {list && items.length === 0 ? (
          <View className="items-center px-6 py-16">
            <Text className="text-row font-semibold text-un1t-text">{list.viewing_as ? 'Not shown while viewing as somebody' : 'No notifications yet'}</Text>
            <Text className="mt-1 text-center text-[15px] text-un1t-subtle">{list.viewing_as ? 'A person’s notifications are only for them.' : 'What is sent to your phone shows up here too.'}</Text>
          </View>
        ) : null}
        {groupByDay(items, Date.now()).map((group) => (
          <View key={group.items[0].id} className="mt-4">
            <Text className="border-b border-un1t-border pb-2 text-[15px] font-medium text-un1t-subtle" accessibilityRole="header">{group.title}</Text>
            {group.items.map((item, i) => (
              <Pressable
                key={item.id}
                onPress={() => open(item)}
                accessibilityRole="button"
                accessibilityLabel={[!item.read && 'Unread', item.title, item.body, item.from && `From ${item.from.name}`].filter(Boolean).join('. ')}
                className={`min-h-[56px] flex-row items-start gap-3 py-3 active:bg-un1t-surface ${i === 0 ? '' : 'border-t border-un1t-border'}`}
              >
                <View className={`mt-2 h-2.5 w-2.5 rounded-full ${item.read ? '' : 'bg-un1t-accent'}`} />
                <View className="flex-1">
                  <Text className={`text-row text-un1t-text ${item.read ? 'font-medium' : 'font-semibold'}`}>{item.title}</Text>
                  {item.body ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{item.body}</Text> : null}
                  {item.from ? <Tag tone="mint" className="mt-1.5">{`From ${item.from.name}, ${item.from.role === 'master' ? 'owner' : item.from.role}`}</Tag> : null}
                </View>
                <Text className="text-[13px] text-un1t-subtle">{timeLabelIn(item.created_at, item.zone || undefined)}</Text>
              </Pressable>
            ))}
          </View>
        ))}
        {list?.next ? <Button className="mt-4" label="Show older" variant="secondary" loading={busy === 'more'} onPress={more} /> : null}
        {items.length > 0 && !list.next ? <Text className="mt-6 text-center text-[13px] text-un1t-subtle">{`Kept for ${KEPT_DAYS} days.`}</Text> : null}
      </ScrollView>
    </View>
  )
}
