// PHONEMKT.1 — Email results: the sent marketing emails, and one email.
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function EmailResultsLayout() {
  return (
    <Stack screenOptions={{ ...staffStackOptions, headerBackTitle: 'Back' }}>
      <Stack.Screen name="index" options={{ title: 'Email results' }} />
      <Stack.Screen name="[id]" options={{ title: 'Email' }} />
    </Stack>
  )
}
