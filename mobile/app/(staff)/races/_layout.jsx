// Stack layout for race-day control (picker + control board). Reached from
// the More launcher (/races). Light header; each screen supplies its own
// title + BackHeaderLeft (the picker crosses the tab→stack boundary).
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function RacesLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Races' }} />
      <Stack.Screen name="[id]" options={{ title: 'Race control' }} />
    </Stack>
  )
}
