// CARDLENS-M.3 — the grey studio pill on a contact's threads, bookings and
// timeline rows. Renders nothing without a name (a one-studio person, or a
// server older than this app): see mobile/lib/contact-platform-cards.js.
import { View } from 'react-native'
import { Text } from './ui/Text'
import { chipClasses } from '../lib/ui-styles'

export default function StudioTag({ name }) {
  if (!name) return null
  return (
    <View className={chipClasses('bg-tone-neutral')} accessibilityLabel={`Studio: ${name}`}>
      <Text className="text-[13px] font-medium text-tone-neutral-ink">{name}</Text>
    </View>
  )
}
