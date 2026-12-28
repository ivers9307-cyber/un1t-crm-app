// APPLOOK.7: one of the ways to attach a receipt (camera, photos, file), side
// by side. Shared by New invoice, New receipt and an expense claim's item form.
import { Pressable } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Text } from '../ui/Text'
import { colors } from '../../lib/colors'

/** @param {{ icon: string, label: string, onPress: () => void }} props */
export default function AttachButton({ icon, label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="min-h-[72px] flex-1 items-center justify-center rounded-[10px] bg-un1t-control px-2 py-3 active:bg-un1t-control-hover"
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
      <Text className="mt-1 text-center text-[15px] font-medium text-un1t-text">{label}</Text>
    </Pressable>
  )
}
