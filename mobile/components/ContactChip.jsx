// APPLOOK.6: a Tag for the contact screen's status words, whose colours come
// with the word from lib/contact-command-centre.js.
import { View } from 'react-native'
import { Text } from './ui/Text'

/** @param {{ meta: { label: string, cls: string, text: string } | null }} props */
export default function ContactChip({ meta }) {
  if (!meta) return null
  return (
    <View className={`shrink rounded-[7px] px-2 py-0.5 ${meta.cls}`}>
      <Text className={`text-[13px] font-medium ${meta.text}`}>{meta.label}</Text>
    </View>
  )
}
