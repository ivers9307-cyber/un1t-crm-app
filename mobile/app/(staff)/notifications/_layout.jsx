// PUSH-HISTORY.1 — Stack layout for the Notifications screen (the pushes the
// signed-in person was sent in the last 30 days). Single screen, reached from
// the More launcher (/notifications). Lives outside (tabs) so the bottom tab
// bar hides here. Light header; the screen supplies its own BackHeaderLeft
// (it crosses the tab→stack navigator boundary, so iOS won't auto-render a
// chevron).
import { Stack } from 'expo-router'

export default function NotificationsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: '#FFFFFF' },
        headerTintColor: '#111827',
        headerTitleStyle: { fontWeight: '600' },
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Notifications' }} />
    </Stack>
  )
}
