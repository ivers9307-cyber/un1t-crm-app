// ONBOARD.7 — location for shifts: what it is for, turning it on, asking to do
// without it, and clocking in by hand.
import { Redirect, Stack } from 'expo-router'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { staffStackOptions } from '../../../components/StaffStackHeader'
import { useAuth } from '../../../lib/auth-context'

export default function LocationLayout() {
  const { session, loading } = useAuth()
  // Signing out happens on the page itself, so this is what leaves it.
  if (!loading && !session) return <Redirect href="/(auth)/login" />
  return (
    <Stack screenOptions={{ ...staffStackOptions, headerLeft: () => <BackHeaderLeft fallbackHref="/location" /> }}>
      <Stack.Screen name="index" options={{ title: 'Location', headerLeft: () => <BackHeaderLeft fallbackHref="/(tabs)" /> }} />
      <Stack.Screen name="excuse" options={{ title: 'Use the app without location' }} />
      <Stack.Screen name="clock-in" options={{ title: 'Clock in by hand' }} />
    </Stack>
  )
}
