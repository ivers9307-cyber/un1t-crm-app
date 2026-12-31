// PHONEMKT.1 — the Ads report. One screen, reached from More and from the
// Business dashboard's ads card.
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function AdsLayout() {
  return (
    <Stack screenOptions={{ ...staffStackOptions }}>
      <Stack.Screen name="index" options={{ title: 'Ads report' }} />
    </Stack>
  )
}
