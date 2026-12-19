// MOBILE-RADAR — radar stack. Single screen: the glance, and for a person
// who may act on the web radar, the at-risk members (MOBILE-RADAR.2).
//
// Lives outside (tabs) so the bottom tab bar hides here — the radar
// is reached from More, not a primary tab.

import { Stack } from 'expo-router'

export default function RadarLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: '#FFFFFF' },
        headerTitleStyle: { fontWeight: '600' },
        headerTintColor: '#111827',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Radar' }} />
    </Stack>
  )
}
