// HANDOVER.1 — one handover note: what it says, who left it and when, and
// Sorted. Sorting takes it off everybody's list, so it asks first.
import { useRef, useState } from 'react'
import { Alert, View } from 'react-native'
import { handoverWhen } from 'shared/shift-handover'
import Button from '../ui/Button'
import { Text } from '../ui/Text'
import { sortHandover } from '../../lib/handover'

export default function HandoverNote({ note, zone, canSort, onSorted, first = false, children }) {
  const [busy, setBusy] = useState(false)
  const pressed = useRef(false)

  async function sort() {
    if (pressed.current) return
    pressed.current = true
    setBusy(true)
    try {
      await sortHandover(note.id)
      onSorted(note.id)
    } catch (err) {
      Alert.alert('Not marked as sorted', err.message)
    } finally {
      pressed.current = false
      setBusy(false)
    }
  }
  const ask = () => Alert.alert('Mark as sorted?', 'It comes off the list for everyone at this studio.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Mark as sorted', onPress: sort },
  ])

  return (
    <View className={`py-3 ${first ? '' : 'border-t border-un1t-border'}`}>
      <Text className="text-row text-un1t-text">{note.body}</Text>
      <View className="mt-1.5 flex-row flex-wrap items-center justify-between gap-2">
        <Text className="flex-1 text-[15px] text-un1t-subtle">
          {note.mine ? 'You' : note.author} · {handoverWhen(note.created_at, zone)}{note.edited ? ' · edited' : ''}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {children}
          {canSort ? (
            <Button label="Sorted" size="sm" variant="secondary" loading={busy} onPress={ask} accessibilityLabel={`Mark as sorted: ${note.body}`} />
          ) : null}
        </View>
      </View>
    </View>
  )
}
