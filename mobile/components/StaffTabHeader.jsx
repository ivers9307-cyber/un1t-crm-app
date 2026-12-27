// APPLOOK.1: the header of a tab: its large title, and on the right the
// tab's own action and the staff/member switcher (`headerRight`).
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text } from './ui/Text'
import { useTopInset } from './TopInset'

export default function StaffTabHeader({ options }) {
  const insets = useSafeAreaInsets()
  const top = useTopInset()
  const title = typeof options.headerTitle === 'string' ? options.headerTitle : options.title
  return (
    <View
      className="flex-row items-center gap-3 bg-un1t-bg pb-3"
      style={{ paddingTop: top + 8, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }}
    >
      <Text className="flex-1 text-[28px] leading-[34px] font-semibold text-un1t-text" numberOfLines={2} accessibilityRole="header">{title}</Text>
      {options.headerRight?.({}) ?? null}
    </View>
  )
}
