// CARDLENS-M.3 — the grey studio pill on a contact's threads, bookings and
// timeline rows. Renders nothing without a name (a one-studio person, or a
// server older than this app): see mobile/lib/contact-platform-cards.js.
import { View } from 'react-native'
import { Text } from './ui/Text'

export default function StudioTag({ name }) {
  if (!name) return null
  return (
    <View className="rounded-[7px] bg-tone-neutral px-2 py-0.5" accessibilityLabel={`Studio: ${name}`}>
      <Text className="text-[13px] font-medium text-tone-neutral-ink">{name}</Text>
    </View>
  )
}
