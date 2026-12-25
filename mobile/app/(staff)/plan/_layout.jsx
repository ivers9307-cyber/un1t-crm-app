// INCPLAN.3 — Stack layout for the plan subtree (list + one plan), reached from the More launcher
// (/plan) when the person has a plan to see. Read-only. Light header; each screen supplies its own
// BackHeaderLeft (the list crosses the tab→stack navigator boundary, so iOS won't auto-render a chevron).
import { Stack } from 'expo-router'

export default function PlanLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: '#FFFFFF' },
        headerTintColor: '#111827',
        headerTitleStyle: { fontWeight: '600' },
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Plans' }} />
      <Stack.Screen name="[id]" options={{ title: 'Plan' }} />
    </Stack>
  )
}
