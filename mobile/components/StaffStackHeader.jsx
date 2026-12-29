// APPLOOK.1: the header of every pushed staff page: the back link and the
// page's actions on one line, then the page's one large title, left-aligned.
// A native bar always centres its title on iOS, so this one is drawn here. The
// words come from the `title` a screen already sets, so a title that changes
// while the screen is open changes here too.
import { Platform, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text } from './ui/Text'
import BackHeaderLeft from './BackHeaderLeft'
import { useTopInset } from './TopInset'
import { colors } from '../lib/colors'

// A sheet starts below the status bar. The first page of a stack is never a
// sheet, whatever its options say (NativeStackView treats it as a card).
function isSheet({ navigation, route, options }) {
  if (Platform.OS !== 'ios' || !['modal', 'formSheet', 'pageSheet'].includes(options.presentation)) return false
  return navigation.getState().routes.findIndex((r) => r.key === route.key) > 0
}

export default function StaffStackHeader({ back, options, route, navigation, compact = false }) {
  const insets = useSafeAreaInsets()
  const top = useTopInset()
  const sheet = isSheet({ navigation, route, options })
  // Always a way back: a page opened from a notification has nothing under it,
  // and BackHeaderLeft then goes Home.
  const left = options.headerLeft
    ? options.headerLeft({ canGoBack: Boolean(back), tintColor: colors.accent })
    : <BackHeaderLeft label={(back && options.headerBackTitle) || 'Back'} />
  const right = options.headerRight?.({ canGoBack: Boolean(back), tintColor: colors.accent }) ?? null
  const title = typeof options.headerTitle === 'string' ? options.headerTitle : options.title

  return (
    <View
      className={`bg-un1t-bg px-4 ${compact ? 'border-b border-un1t-border' : ''}`}
      style={{ paddingTop: sheet ? 12 : top, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }}
    >
      <View className="min-h-[44px] flex-row items-center gap-3">
        {left}
        {compact && typeof options.headerTitle === 'function' ? options.headerTitle({ children: options.title }) : compact ? (
          <Text className="flex-1 text-section font-semibold text-un1t-text" numberOfLines={1} accessibilityRole="header">{title}</Text>
        ) : <View className="flex-1" />}
        {right}
      </View>
      {!compact && title ? (
        <Text className="pb-3 text-[28px] leading-[34px] font-semibold text-un1t-text" numberOfLines={2} accessibilityRole="header">
          {title}
        </Text>
      ) : null}
    </View>
  )
}

/** Spread into a staff stack's `screenOptions`. */
export const staffStackOptions = Object.freeze({
  header: (props) => <StaffStackHeader {...props} />,
  contentStyle: { backgroundColor: colors.bg },
})

/** The same for conversations, where the name sits beside the back link. */
export const staffChatOptions = Object.freeze({
  ...staffStackOptions,
  header: (props) => <StaffStackHeader {...props} compact />,
})
