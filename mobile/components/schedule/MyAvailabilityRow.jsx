// mobile/components/schedule/MyAvailabilityRow.jsx
// AVAIL.2 — "My availability" on the Schedule tab (Me view): opens the form
// where a coach says when they can't work. Every role; no gate of its own
// (the Schedule tab is the gate). Words from lib/availability-form.js.

import { View, Pressable } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { AVAILABILITY_ROW } from '../../lib/availability-form'
import { colors } from '../../lib/colors'

export default function MyAvailabilityRow({ onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={AVAILABILITY_ROW.title}
      accessibilityHint={AVAILABILITY_ROW.subtitle}
      className="flex-row items-center gap-3 min-h-[56px] border-t border-un1t-border py-3 active:bg-un1t-surface"
    >
      <Ionicons name="time-outline" size={22} color={colors.accent} />
      <View className="flex-1">
        <Text className="text-base font-medium text-un1t-text">{AVAILABILITY_ROW.title}</Text>
        <Text className="text-[15px] text-un1t-subtle mt-0.5">{AVAILABILITY_ROW.subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
    </Pressable>
  )
}
