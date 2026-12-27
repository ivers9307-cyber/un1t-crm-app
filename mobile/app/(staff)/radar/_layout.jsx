// MOBILE-RADAR — radar glance stack. Single screen.
//
// Lives outside (tabs) so the bottom tab bar hides here — the radar
// glance is reached from More, not a primary tab.

import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function RadarLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Radar' }} />
    </Stack>
  )
}
