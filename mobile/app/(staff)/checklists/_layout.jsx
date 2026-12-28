// CHECKLIST.2 — stack header for the coach's checklist drill-in.
// Single screen for now (today.jsx); PR 3 may add a history
// browser for owners to look back.

import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function ChecklistsLayout() {
  return (
    <Stack screenOptions={{
      ...staffStackOptions,
    }}>
      <Stack.Screen name="today" options={{ title: "Today's checklist" }} />
    </Stack>
  )
}
