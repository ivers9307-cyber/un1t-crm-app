// ONBOARD.6 — a new person's setup. The list is the root; each step opens over
// it and comes back to it.
import { Redirect, Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'
import { useAuth } from '../../../lib/auth-context'
import { useSetup } from '../../../lib/setup-context'

export default function SetupLayout() {
  const { session, loading } = useAuth()
  const { setup } = useSetup()
  // Signing out happens on the list itself, so this is what leaves it.
  if (!loading && !session) return <Redirect href="/(auth)/login" />
  return (
    <Stack screenOptions={{ ...staffStackOptions, headerBackTitle: setup?.hereBefore ? 'Back' : 'Your setup' }}>
      <Stack.Screen name="index" options={{ title: 'Your setup', headerBackTitle: 'Back' }} />
      <Stack.Screen name="details" options={{ title: 'Check your details' }} />
      <Stack.Screen name="policies" options={{ title: 'Our policies' }} />
      <Stack.Screen name="photo" options={{ title: 'Add your photo' }} />
      <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
    </Stack>
  )
}
