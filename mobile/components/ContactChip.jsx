// APPLOOK.6: a Tag for the contact screen's status words, whose colours come
// with the word from lib/contact-command-centre.js.
import { View } from 'react-native'
import { Text } from './ui/Text'
import { chipClasses } from '../lib/ui-styles'

/** @param {{ meta: { label: string, cls: string, text: string } | null }} props */
export default function ContactChip({ meta }) {
  if (!meta) return null
  return (
    <View className={`shrink ${chipClasses(meta.cls)}`}>
      <Text className={`text-[13px] font-medium ${meta.text}`}>{meta.label}</Text>
    </View>
  )
}
