// RUNWAY.1 — an upcoming week that is not built or not published. Apricot inside
// 10 days, rose inside 5. Draws lib/roster-runway-chip.js's view-model and
// nothing else: every decision (copy, tone, deep link) is made and tested
// there. WHO sees it is the route's call (GET /api/schedule/runway is
// manager-only at that studio; anyone else gets null and no chip).

import { Pressable } from 'react-native'
import { Text } from '../ui/Text'
import { useRouter } from 'expo-router'
import { rosterRunwayChip } from '../../lib/roster-runway-chip'

// The chip's own tone names, as the look draws them.
const TONE = {
  red: { box: 'bg-tone-rose', title: 'text-tone-rose-ink' },
  amber: { box: 'bg-tone-apricot', title: 'text-tone-apricot-ink' },
}

export default function RosterRunwayChip({ runway }) {
  const router = useRouter()
  const chip = rosterRunwayChip(runway)
  if (!chip) return null
  const tone = TONE[chip.tone]
  return (
    <Pressable
      onPress={() => router.push(chip.route)}
      accessibilityRole="button"
      className={`rounded-2xl p-4 mb-3 active:opacity-80 ${tone.box}`}
    >
      <Text className={`text-base font-semibold ${tone.title}`}>{chip.title}</Text>
      <Text className={`text-[15px] mt-1 ${tone.title}`}>{chip.detail}</Text>
    </Pressable>
  )
}
