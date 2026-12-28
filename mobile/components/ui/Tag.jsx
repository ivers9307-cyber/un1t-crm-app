// APPLOOK.1: a small label. The tone says what kind; the words say what.
import { View } from 'react-native'
import { Text } from './Text'
import { tagClasses } from '../../lib/ui-styles'

/** @param {{ tone?: 'mint'|'apricot'|'plum'|'rose'|'neutral', children: React.ReactNode }} props */
export default function Tag({ tone = 'neutral', className = '', children }) {
  const c = tagClasses(tone)
  return (
    <View className={`${c.box} ${className}`.trim()}>
      <Text className={c.text}>{children}</Text>
    </View>
  )
}
