// NOTIFCENTRE.1 — one sent message and who it reached. "Sent to a phone" is
// what we can know: whether it was read is not shown.
import { useCallback, useState } from 'react'
import { ActivityIndicator, ScrollView, View } from 'react-native'
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { timeLabelIn } from 'shared/zoned-time'
import { dayHeading, peopleText, reachOf } from 'shared/staff-notifications'
import { ListRow, Notice, Text } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { getSent } from '../../../lib/notifications-api'
import { colors } from '../../../lib/colors'

export default function SentMessageScreen() {
  const { id } = useLocalSearchParams()
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    let alive = true
    setError(null)
    getSent(id).then((m) => { if (alive) setMessage(m) }).catch((err) => { if (alive) setError(err.message) })
    return () => { alive = false }
  }, [id])
  useFocusEffect(load)

  const one = message?.audience === 'one'
  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Sent', headerLeft: () => <BackHeaderLeft label="Notifications" fallbackHref="/notifications" /> }} />
      <ScrollView contentContainerClassName="px-4 pb-10">
        {error ? <Notice tone="rose" className="mb-3" onAction={load} actionLabel="Try again">{error}</Notice> : null}
        {!message && !error ? <View className="items-center py-12"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View> : null}
        {message ? (
          <>
            <Text className="text-row font-semibold text-un1t-text">{message.title}</Text>
            <Text className="mt-0.5 text-[15px] text-un1t-text">{message.body}</Text>
            <Text className="mb-4 mt-1 text-[15px] text-un1t-subtle">
              {`${message.from} to ${one ? message.people[0]?.name || 'one person' : `everyone at ${message.studio}`}, ${dayHeading(message.created_at, message.zone, Date.now())} ${timeLabelIn(message.created_at, message.zone)}`}
            </Text>
            {reachOf(message.people).map((g) => (
              <ListRow
                key={g.key}
                title={g.label}
                detail={['sent', 'waiting'].includes(g.key) ? undefined : g.names.join(', ')}
                right={<Text className="text-row font-semibold text-un1t-text">{g.names.length}</Text>}
              />
            ))}
            <Notice className="mt-5">{`${one ? `${message.people[0]?.name || 'They'} has it` : `All ${peopleText(message.people.length)} have it`} in their notifications, on the website and in the app.`}</Notice>
          </>
        ) : null}
      </ScrollView>
    </View>
  )
}
