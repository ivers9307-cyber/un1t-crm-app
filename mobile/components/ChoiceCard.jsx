// mobile/components/ChoiceCard.jsx
// Extracted from the Studio hub (HOME-LOC.6): shared by the hub, the Home
// controls, the manual controls launcher and the Accounting and Reports hubs.
import { View, Pressable } from 'react-native'
import { Text } from './ui/Text'
import Tag from './ui/Tag'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '../lib/colors'

/**
 * @param {object} props
 * @param {boolean} [props.compact]  the icon and the name only, two to a line;
 *   the description is then read out as the hint
 * @param {string} [props.badge]  what is waiting inside, in words ("3 open")
 */
export default function ChoiceCard({ icon, title, subtitle, onPress, compact = false, badge = null }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${title}, ${badge}` : title}
      accessibilityHint={subtitle}
      className={`flex-row items-center gap-3 rounded-2xl bg-un1t-surface active:bg-un1t-control-hover ${compact ? 'min-h-[60px] px-3 py-2' : 'min-h-[64px] p-4'}`}
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
      <View className="flex-1">
        <Text className={compact ? 'text-[15px] font-semibold text-un1t-text' : 'text-base font-semibold text-un1t-text'}>{title}</Text>
        {!compact && subtitle ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{subtitle}</Text> : null}
        {badge ? <Tag tone="apricot" className="mt-1.5">{badge}</Tag> : null}
      </View>
      {compact ? null : <Ionicons name="chevron-forward" size={18} color={colors.subtle} />}
    </Pressable>
  )
}
