// APPLOOK.6: pick one of a few. The chosen one is pale green with a tick.
import { View, Pressable } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Text } from './ui/Text'
import { colors } from '../lib/colors'

/**
 * @param {object} props
 * @param {{ key: string, label: string, icon?: string }[]} props.options
 * @param {string} props.value
 * @param {(key: string) => void} props.onChange
 */
export default function ChoiceChips({ options, value, onChange }) {
  return (
    <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
      {options.map((opt) => {
        const active = value === opt.key
        const icon = active ? 'checkmark' : opt.icon
        return (
          <Pressable
            key={opt.key}
            onPress={() => onChange(opt.key)}
            accessibilityRole="radio"
            accessibilityLabel={opt.label}
            accessibilityState={{ checked: active, selected: active }}
            className={`min-h-[44px] flex-row items-center justify-center gap-1.5 rounded-[10px] border px-3 py-2 ${
              active ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-un1t-bg active:bg-un1t-surface'
            }`}
          >
            {icon ? <Ionicons name={icon} size={16} color={active ? colors.accentHover : colors.subtle} /> : null}
            <Text className={`text-[15px] ${active ? 'font-semibold text-un1t-accent-hover' : 'font-medium text-un1t-text'}`}>{opt.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}
