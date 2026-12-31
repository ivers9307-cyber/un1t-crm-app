// PHASE2 (one-app merge, stage B) — the staff navigation stack, moved
// verbatim from the former root app/_layout.jsx <Stack> block. The (staff)
// route group adds NO URL segment, so every staff path (and therefore every
// push deep link) is byte-identical to before the move. Screen names below
// are this navigator's DIRECT children again — exactly as they were when
// this Stack lived at the root — so all the per-screen options keep applying.
//
// Providers (Auth, StudioPin, BiometricLock, setup, location) stay in the root
// app/_layout.jsx.

import { Stack } from 'expo-router'
import UsageTracker from '../../components/UsageTracker'
import SetupGate from '../../components/SetupGate'
import LocationGate from '../../components/LocationGate'
import { staffStackOptions } from '../../components/StaffStackHeader'

export default function StaffLayout() {
  return (
    <>
      {/* USAGE.1 — staff app usage recording (renders nothing). */}
      <UsageTracker />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="tasks" options={{ headerShown: false }} />
        <Stack.Screen name="bookings" options={{ headerShown: false }} />
        <Stack.Screen name="radar" options={{ headerShown: false }} />
        <Stack.Screen name="ads" options={{ headerShown: false }} />
        <Stack.Screen name="email-results" options={{ headerShown: false }} />
        <Stack.Screen name="staff" options={{ headerShown: false }} />
        <Stack.Screen name="cars" options={{ headerShown: false }} />
        <Stack.Screen name="briefs" options={{ headerShown: false }} />
        <Stack.Screen name="notifications" options={{ headerShown: false }} />
        <Stack.Screen name="plan" options={{ headerShown: false }} />
        <Stack.Screen name="races" options={{ headerShown: false }} />
        {/* Single-file routes have no folder _layout to host a header,
            so enable the header here (each screen still supplies
            its own title + BackHeaderLeft). Without this they inherit
            the headerless root stack and render under the status bar —
            the same bug the folder sections fix via their _layout.jsx. */}
        <Stack.Screen name="approvals" options={{ headerShown: true, ...staffStackOptions }} />
        <Stack.Screen name="customise-bar" options={{ headerShown: true, ...staffStackOptions }} />
        <Stack.Screen name="location-features" options={{ headerShown: true, ...staffStackOptions }} />
        <Stack.Screen name="orders" options={{ headerShown: true, ...staffStackOptions }} />
        <Stack.Screen name="accounting" options={{ headerShown: true, ...staffStackOptions }} />
        <Stack.Screen name="events" options={{ headerShown: false }} />
        <Stack.Screen name="setup" options={{ headerShown: false }} />
        <Stack.Screen name="location" options={{ headerShown: false }} />
      </Stack>
      {/* ONBOARD.6 — after the Stack, so it covers whatever screen is up.
          ONBOARD.7 — the location page waits for the setup. */}
      <SetupGate />
      <LocationGate />
    </>
  )
}
