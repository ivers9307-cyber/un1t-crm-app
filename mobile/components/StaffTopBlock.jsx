// APPLOOK.2: the dark green top of Home and More, in place of the tab header.
// It stays put while the page scrolls, because the light status bar text needs
// the green behind it. That text is light only while this screen is in front
// and no banner is above it: a banner is pale, so its text stays dark.
import { View } from 'react-native'
import { useIsFocused } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text } from './ui/Text'
import IdentitySwitcher from './IdentitySwitcher'
import { useBannerAbove, useTopInset } from './TopInset'

/**
 * @param {object} props
 * @param {string} props.title
 * @param {React.ReactNode} [props.detail]    the line under the title
 * @param {React.ReactNode} [props.right]     the page's own action
 * @param {React.ReactNode} [props.children]  a card inside the block
 */
export default function StaffTopBlock({ title, detail = null, right = null, children = null }) {
  const insets = useSafeAreaInsets()
  const top = useTopInset()
  const bannerAbove = useBannerAbove()
  const focused = useIsFocused()
  return (
    <View
      className="rounded-b-[22px] bg-un1t-menu pb-5"
      style={{ paddingTop: top + 12, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }}
    >
      {focused && !bannerAbove ? <StatusBar style="light" /> : null}
      <View className="min-h-[44px] flex-row items-center gap-3">
        <View className="flex-1">
          <Text className="text-[28px] leading-[34px] font-semibold text-white" numberOfLines={2} accessibilityRole="header">{title}</Text>
          {typeof detail === 'string' ? <Text className="mt-1 text-base text-un1t-menu-text">{detail}</Text> : detail}
        </View>
        {right}
        <IdentitySwitcher side="staff" onDark />
      </View>
      {children}
    </View>
  )
}
