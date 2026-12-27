// APPLOOK.1: a message that belongs to the page: a warning, a failure, good news.
import { View } from 'react-native'
import { Text } from './Text'
import Button from './Button'
import { tagClasses } from '../../lib/ui-styles'
import { colors } from '../../lib/colors'

/**
 * @param {object} props
 * @param {'mint'|'apricot'|'plum'|'rose'|'neutral'} [props.tone]
 * @param {string} [props.title]
 * @param {React.ReactNode} [props.children]
 * @param {() => void} [props.onAction]
 * @param {string} [props.actionLabel]
 */
export default function Notice({ tone = 'neutral', title, children, onAction, actionLabel, className = '' }) {
  const ink = tagClasses(tone).text.split(' ').pop()
  const bg = tagClasses(tone).box.split(' ').pop()
  return (
    <View className={`rounded-2xl p-4 ${bg} ${className}`.trim()} accessibilityRole={tone === 'rose' ? 'alert' : undefined}>
      {title ? <Text className={`text-base font-semibold ${ink}`}>{title}</Text> : null}
      {children ? <Text className={`text-[15px] leading-[21px] ${title ? 'mt-1' : ''} ${ink}`}>{children}</Text> : null}
      {onAction && actionLabel ? <Button label={actionLabel} variant="secondary" size="sm" onPress={onAction} className="mt-3 self-start" style={{ backgroundColor: colors.bg }} /> : null}
    </View>
  )
}
