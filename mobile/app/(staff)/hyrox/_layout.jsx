// Stack layout for the Hyrox subtree — list at /hyrox is the root; a session
// pushes /hyrox/[id]. Same pattern as contracts/_layout.jsx.
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function HyroxLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Hyrox Training Club' }} />
      <Stack.Screen name="[id]" options={{ title: 'Session' }} />
    </Stack>
  )
}
