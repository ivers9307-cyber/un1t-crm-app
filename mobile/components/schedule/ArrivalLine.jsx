// mobile/components/schedule/ArrivalLine.jsx
// ARRIVALSHOW.1 — one line under a coach's own shift: what the app recorded
// as their arrival. Words and every decision: lib/shift-arrival.js. Tone
// classes are whole literals HERE because NativeWind does not scan mobile/lib.
// Green for a recorded arrival, grey for none. Never red or amber: late and
// no-show alerts are held (00-INDEX).

import { View } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { arrivalLine } from '../../lib/shift-arrival'
import { colors } from '../../lib/colors'

const TONE = {
  arrived: { icon: 'checkmark-circle-outline', color: colors.accent, text: 'text-tone-mint-ink' },
  on_site: { icon: 'checkmark-circle-outline', color: colors.accent, text: 'text-tone-mint-ink' },
  not_yet: { icon: 'time-outline', color: colors.subtle, text: 'text-un1t-subtle' },
  not_recorded: { icon: 'remove-circle-outline', color: colors.subtle, text: 'text-un1t-subtle' },
}

export default function ArrivalLine({ shift, nowMs, stale = false, compact = false }) {
  const line = arrivalLine(shift, nowMs, { stale })
  if (!line) return null
  const tone = TONE[line.kind]
  return (
    <View className="flex-row items-center mt-1" accessible accessibilityLabel={line.text}>
      <Ionicons name={tone.icon} size={compact ? 11 : 13} color={tone.color} />
      <Text
        className={compact ? `text-[13px] ml-1 flex-1 ${tone.text}` : `text-[13px] ml-1 flex-1 ${tone.text}`}
        numberOfLines={compact ? 2 : 1}
      >
        {line.text}
      </Text>
    </View>
  )
}
