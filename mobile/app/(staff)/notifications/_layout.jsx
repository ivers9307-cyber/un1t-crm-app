// NOTIFCENTRE.1 — the person's notifications, and for managers and owners
// writing to staff. Each screen supplies its own BackHeaderLeft: a tapped push
// opens the list with nothing behind it.
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function NotificationsLayout() {
  return (
    <Stack screenOptions={{ ...staffStackOptions, headerBackTitle: 'Back' }}>
      <Stack.Screen name="index" options={{ title: 'Notifications' }} />
      <Stack.Screen name="write" options={{ title: 'Write a message' }} />
      <Stack.Screen name="sent" options={{ title: 'Sent' }} />
      <Stack.Screen name="[id]" options={{ title: 'Sent' }} />
    </Stack>
  )
}
