// Stack layout for the policies subtree. Same shape as
// contracts/_layout.jsx — /policies is the root list, /policies/[slug]
// pushes the viewer.

import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function PoliciesLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Policies' }} />
      <Stack.Screen name="[slug]" options={{ title: 'Policy' }} />
    </Stack>
  )
}
