// STUDIO-HUB.1 — Door unlock stack. Lives outside (tabs) so the bottom
// tab bar hides; reached from the Studio hub's Door tile.

import { Stack } from 'expo-router'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function DoorsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
      }}
    >
      {/* Pushed from the Studio hub (a different navigator) → supply the
          back chevron explicitly (no auto chevron cross-navigator). */}
      <Stack.Screen
        name="index"
        options={{ title: 'Door unlock', headerLeft: () => <BackHeaderLeft label="Studio" fallbackHref="/studio" /> }}
      />
    </Stack>
  )
}
