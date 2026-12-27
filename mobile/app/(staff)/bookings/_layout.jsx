// NOTIF.2 — booking detail stack. Sits outside (tabs) because we
// only want the bottom bar visible on the Bookings tab itself, not
// on detail pages.

import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function BookingsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
      }}
    >
      <Stack.Screen name="[id]" options={{ title: 'Booking' }} />
    </Stack>
  )
}
