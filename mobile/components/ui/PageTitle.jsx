// APPLOOK.1: the one large title of a page. The native bar above it holds only
// the back link and the page's actions (lib/nav-style.js).
import { View } from 'react-native'
import { Text } from './Text'

/** @param {{ children: React.ReactNode, detail?: React.ReactNode, right?: React.ReactNode }} props */
export default function PageTitle({ children, detail = null, right = null, className = 'px-5 pt-1 pb-3' }) {
  return (
    <View className={`flex-row items-center gap-3 ${className}`.trim()}>
      <View className="flex-1">
        <Text className="text-[28px] leading-[34px] font-semibold text-un1t-text" accessibilityRole="header">{children}</Text>
        {detail ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{detail}</Text> : null}
      </View>
      {right}
    </View>
  )
}
