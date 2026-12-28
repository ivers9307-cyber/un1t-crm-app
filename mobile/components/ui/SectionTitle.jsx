// APPLOOK.1: the title of a group on a page.
import { View } from 'react-native'
import { Text } from './Text'

/** @param {{ children: React.ReactNode, right?: React.ReactNode }} props */
export default function SectionTitle({ children, right = null, className = 'mt-6 mb-2' }) {
  return (
    <View className={`flex-row items-center justify-between gap-3 ${className}`.trim()}>
      <Text className="flex-1 text-section font-semibold text-un1t-text" accessibilityRole="header">{children}</Text>
      {right}
    </View>
  )
}
