// APPLOOK.1: a person's initials in a pale green circle. The name is always
// written beside it, so screen readers skip this.
import { View } from 'react-native'
import { Text } from './Text'
import { initialsOf } from '../../lib/ui-styles'

/** @param {{ name?: string, size?: number }} props */
export default function Avatar({ name, size = 44 }) {
  return (
    <View
      className="items-center justify-center bg-tone-mint"
      style={{ width: size, height: size, borderRadius: size / 2 }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text className="font-semibold text-tone-mint-ink" style={{ fontSize: Math.max(13, Math.round(size * 0.36)) }} allowFontScaling={false}>
        {initialsOf(name)}
      </Text>
    </View>
  )
}
