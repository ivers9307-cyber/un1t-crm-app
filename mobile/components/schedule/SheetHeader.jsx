// APPLOOK.5 — the title and the close button of a bottom sheet.
import { View, Pressable } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Text } from '../ui/Text'
import { colors } from '../../lib/colors'

export default function SheetHeader({ title, onClose, disabled = false }) {
  return (
    <View className="flex-row items-center justify-between gap-3 mb-1">
      <Text className="flex-1 text-section font-semibold text-un1t-text" accessibilityRole="header">{title}</Text>
      <Pressable
        onPress={onClose}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Close"
        className="w-[44px] h-[44px] -mr-2 items-center justify-center"
      >
        <Ionicons name="close" size={24} color={colors.subtle} />
      </Pressable>
    </View>
  )
}
