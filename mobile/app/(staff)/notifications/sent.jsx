// NOTIFCENTRE.1 — what was sent to staff at a studio: a manager's own messages,
// an owner's whole studio. Press one to see who it reached.
import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, View } from 'react-native'
import { Stack, useFocusEffect, useRouter } from 'expo-router'
import { timeLabelIn } from 'shared/zoned-time'
import { dayHeading, peopleText, reachOf } from 'shared/staff-notifications'
import { Button, ListRow, Notice, Tag, Text } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import ChoiceChips from '../../../components/ChoiceChips'
import { listSent } from '../../../lib/notifications-api'
import { colors } from '../../../lib/colors'

const whoLine = (m) => `${m.from} to ${m.audience === 'everyone' ? `everyone (${peopleText(m.people.length)})` : m.people[0]?.name || 'one person'}`

export default function SentScreen() {
  const router = useRouter()
  const [list, setList] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const studioId = useRef(undefined)
  const turn = useRef(0)

  const load = useCallback(async () => {
    const mine = ++turn.current
    setError(null)
    try {
      const first = await listSent(studioId.current)
      if (mine === turn.current) setList(first)
    } catch (err) {
      if (mine === turn.current) setError(err.message)
    }
  }, [])
  useFocusEffect(useCallback(() => {
    load()
    return () => { turn.current += 1 }
  }, [load]))

  async function more() {
    setBusy(true)
    const mine = turn.current
    try {
      const page = await listSent(list.location_id, list.next)
      if (mine === turn.current) setList((l) => ({ ...l, next: page.next, items: [...l.items, ...page.items] }))
    } catch (err) { setError(err.message) }
    setBusy(false)
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Sent', headerLeft: () => <BackHeaderLeft label="Notifications" fallbackHref="/notifications" /> }} />
      <ScrollView contentContainerClassName="px-4 pb-10">
        {error ? <Notice tone="rose" className="mb-3" onAction={load} actionLabel="Try again">{error}</Notice> : null}
        {list?.studios.length > 1 ? (
          <View className="mb-3">
            <ChoiceChips
              options={list.studios.map((s) => ({ key: s.id, label: s.name }))}
              value={list.location_id}
              onChange={(id) => { studioId.current = id; setList((l) => ({ ...l, location_id: id, items: null, next: null })); load() }}
            />
          </View>
        ) : null}
        {!list?.items && !error ? <View className="items-center py-12"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View> : null}
        {list?.items?.length === 0 ? <Text className="py-12 text-center text-[15px] text-un1t-subtle">Nothing sent yet.</Text> : null}
        {(list?.items || []).map((m, i) => (
          <ListRow
            key={m.id}
            first={i === 0}
            onPress={() => router.push(`/notifications/${m.id}`)}
            title={m.title}
            detail={`${whoLine(m)}, ${dayHeading(m.created_at, m.zone, Date.now())} ${timeLabelIn(m.created_at, m.zone)}`}
            tags={reachOf(m.people).map((g) => <Tag key={g.key} tone={g.tone}>{m.audience === 'one' ? g.label : `${g.names.length} ${g.short}`}</Tag>)}
          />
        ))}
        {list?.next ? <Button className="mt-4" label="Show older" variant="secondary" loading={busy} onPress={more} /> : null}
      </ScrollView>
    </View>
  )
}
