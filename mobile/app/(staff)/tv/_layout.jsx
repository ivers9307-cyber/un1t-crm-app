// STUDIO-HUB.1 — TV displays stack. Lives outside (tabs) so the bottom
// tab bar hides; reached from the Studio hub's TV tile.

import { Stack } from 'expo-router'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function TvLayout() {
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
        options={{ title: 'TV displays', headerLeft: () => <BackHeaderLeft label="Studio" fallbackHref="/studio" /> }}
      />
      {/* Template editor (TV-MOBILE.C) — pushed from the TV list; back
          to the list (within this same stack, but supply it explicitly
          so a cold deep-link still has somewhere to go). */}
      <Stack.Screen
        name="template-edit"
        options={{ title: 'Template', headerLeft: () => <BackHeaderLeft label="TV displays" fallbackHref="/tv" /> }}
      />
    </Stack>
  )
}
