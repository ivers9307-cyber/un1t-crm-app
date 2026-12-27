// APPLOOK.1: one row of a list. Flat, with a thin line above every row but the
// first. Not pressable without onPress.
import { View, Pressable } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Text } from './Text'
import { colors } from '../../lib/colors'

/**
 * @param {object} props
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode} [props.detail]
 * @param {React.ReactNode} [props.left]    an icon or Avatar
 * @param {React.ReactNode} [props.right]   replaces the arrow
 * @param {React.ReactNode} [props.tags]    Tag parts, on their own line
 * @param {() => void} [props.onPress]
 * @param {boolean} [props.first]           no line above
 */
export default function ListRow({ title, detail, left = null, right, tags = null, onPress, first = false, className = '', ...rest }) {
  const cls = `min-h-[56px] flex-row items-center gap-3 py-3 ${first ? '' : 'border-t border-un1t-border'} ${className}`.trim()
  const body = (
    <>
      {left}
      <View className="flex-1">
        {typeof title === 'string' ? <Text className="text-base font-medium text-un1t-text">{title}</Text> : title}
        {typeof detail === 'string' ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{detail}</Text> : detail}
        {tags ? <View className="mt-1.5 flex-row flex-wrap gap-1.5">{tags}</View> : null}
      </View>
      {right !== undefined ? right : onPress ? <Ionicons name="chevron-forward" size={18} color={colors.subtle} /> : null}
    </>
  )
  if (!onPress) return <View className={cls} {...rest}>{body}</View>
  return <Pressable className={`${cls} active:bg-un1t-surface`} onPress={onPress} accessibilityRole="button" {...rest}>{body}</Pressable>
}
