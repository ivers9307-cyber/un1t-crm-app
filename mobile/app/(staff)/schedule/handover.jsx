// HANDOVER.1 — every open handover note at one studio, and a way to leave one.
// You can change or delete your own; anybody who works here can mark one sorted.
import { useCallback, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, RefreshControl, ScrollView } from 'react-native'
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { HANDOVER_SHOWN_DAYS } from 'shared/shift-handover'
import { Button, Notice, Text } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import HandoverNote from '../../../components/schedule/HandoverNote'
import { useAuth } from '../../../lib/auth-context'
import { deleteHandover, listHandovers } from '../../../lib/handover'
import { colors } from '../../../lib/colors'

export default function HandoverScreen() {
  const router = useRouter()
  const { locations, activeLocation } = useAuth()
  const params = useLocalSearchParams()
  const locationId = typeof params.loc === 'string' ? params.loc : activeLocation?.id
  const studio = (locations || []).find((l) => l.id === locationId)?.name || 'this studio'
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const latest = useRef(0)

  const load = useCallback(async () => {
    const mine = ++latest.current
    try {
      const next = await listHandovers(locationId)
      if (mine === latest.current) { setData(next); setError(null) }
    } catch (err) {
      if (mine === latest.current) setError(err.message)
    }
  }, [locationId])
  useFocusEffect(useCallback(() => {
    load()
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') load() })
    return () => { latest.current += 1; app.remove() }
  }, [load]))

  async function refresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const write = (id) => router.push({ pathname: '/schedule/handover-write', params: id ? { loc: locationId, id } : { loc: locationId } })
  const askDelete = (note) => Alert.alert('Delete this note?', 'Nobody will see it again.', [
    { text: 'Keep it', style: 'cancel' },
    {
      text: 'Delete note',
      style: 'destructive',
      onPress: async () => {
        try { await deleteHandover(note.id) } catch (err) { Alert.alert('Not deleted', err.message) }
        load()
      },
    },
  ])

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pt-4 pb-16"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}
    >
      <Stack.Screen options={{ title: 'Handover notes', headerLeft: () => <BackHeaderLeft label="Back" fallbackHref="/schedule" /> }} />
      <Text className="mb-4 text-[15px] text-un1t-subtle">
        For the next people on at {studio}. A note stays until somebody marks it as sorted, or for {HANDOVER_SHOWN_DAYS} days.
      </Text>
      {error ? <Notice tone="rose" className="mb-4" onAction={load} actionLabel="Try again">{error}</Notice> : null}
      {data?.can_write ? <Button label="Leave a note" className="mb-3" onPress={() => write()} /> : null}
      {data && !data.can_write ? (
        <Text className="mb-3 text-[15px] text-un1t-subtle">You can leave a note here on a day you are on the rota.</Text>
      ) : null}
      {!data ? (error ? null : <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" className="py-6" />)
        : data.notes.length === 0 ? (error ? null : <Text className="py-3 text-row text-un1t-text">No notes waiting.</Text>)
          : data.notes.map((note, i) => (
            <HandoverNote key={note.id} note={note} zone={data.timezone} canSort={data.can_sort} first={i === 0} onSorted={load}>
              {note.mine ? (
                <>
                  <Button label="Edit" size="sm" variant="ghost" accessibilityLabel={`Edit: ${note.body}`} onPress={() => write(note.id)} />
                  <Button label="Delete" size="sm" variant="quietDanger" accessibilityLabel={`Delete: ${note.body}`} onPress={() => askDelete(note)} />
                </>
              ) : null}
            </HandoverNote>
          ))}
    </ScrollView>
  )
}
