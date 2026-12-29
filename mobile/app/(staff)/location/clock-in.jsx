import { useCallback, useState } from 'react'
import { ActivityIndicator, ScrollView, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { Button, Notice, Text } from '../../../components/ui'
import { clockIn, getClockInShifts } from '../../../lib/location-api'
import { colors } from '../../../lib/colors'

export default function ClockIn() {
  const [shifts, setShifts] = useState(null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const res = await getClockInShifts()
    if (res.success) { setShifts(res.data.shifts); setError(null) } else setError('Your shifts could not be read. Check your connection.')
  }, [])
  useFocusEffect(useCallback(() => { load() }, [load]))

  async function here(shift) {
    setBusy(shift.id); setError(null)
    const res = await clockIn(shift.id)
    if (res.success) setShifts((all) => all.map((s) => (s.id === shift.id ? res.data : s)))
    else setError(res.error || 'That was not saved. Try again.')
    setBusy(null)
  }
  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
      <Text className="mb-5 text-row text-un1t-subtle">Press “I’m here” when you get to the studio. It records the time now, and your manager can see you did it by hand.</Text>
      {error ? <Notice tone="rose" className="mb-4" onAction={load} actionLabel="Try again">{error}</Notice> : null}
      {!shifts && !error ? <ActivityIndicator color={colors.accent} /> : null}
      {shifts?.length === 0 ? <Notice title="No shift to clock in to right now">It opens 45 minutes before your shift starts.</Notice> : null}
      {(shifts || []).map((s) => (
        <View key={s.id} className="mb-4 rounded-2xl bg-un1t-surface p-4">
          <Text className="text-section font-semibold text-un1t-text">{s.start} to {s.end}</Text>
          {s.studio ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{s.studio}</Text> : null}
          {s.arrived
            ? <Notice tone="mint" className="mt-3" title={`Clocked in at ${s.arrived}`} />
            : <Button size="lg" className="mt-3" label="I’m here" loading={busy === s.id} disabled={!!busy} onPress={() => here(s)} />}
        </View>
      ))}
    </ScrollView>
  )
}
