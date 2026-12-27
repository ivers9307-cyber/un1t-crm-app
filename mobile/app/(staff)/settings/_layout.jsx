// WIDGET.1 (Phase 2, Task 5) — Settings stack. Lives outside (tabs) so the
// bottom tab bar hides; same shape as doors/ and sonos/ (reached by a push
// from the More tab, a different navigator, so no auto back chevron).
//
// Two screens: `app` (App settings, reached from More) and `widgets`
// (reached from App settings).

import { Stack } from 'expo-router'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function SettingsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
      }}
    >
      <Stack.Screen
        name="app"
        options={{ title: 'App settings', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }}
      />
      <Stack.Screen
        name="widgets"
        options={{ title: 'Home screen widgets', headerLeft: () => <BackHeaderLeft label="App settings" fallbackHref="/settings/app" /> }}
      />
    </Stack>
  )
}
