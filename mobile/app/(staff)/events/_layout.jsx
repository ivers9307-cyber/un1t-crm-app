// Stack layout for the mobile events browse surface (EVENT-CHECKIN.E).
// Reached from the More launcher (/events). Each screen sets its own
// title + BackHeaderLeft. Mirrors mobile/app/races/_layout.jsx.
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function EventsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Events' }} />
      <Stack.Screen name="[id]" options={{ title: 'Event' }} />
      <Stack.Screen name="mine/[id]" options={{ title: 'Event' }} />
      <Stack.Screen name="new" options={{ title: 'New event' }} />
      <Stack.Screen name="edit/[id]" options={{ title: 'Edit event' }} />
    </Stack>
  )
}
