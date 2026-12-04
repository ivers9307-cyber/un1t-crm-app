// MCPAGENT.4 — Stack layout for the briefs subtree (list + detail). Reached
// from the More launcher (/briefs) and from a brief_ready push
// (/briefs/<id>?location=<studio id>). Light header; each screen supplies its
// own BackHeaderLeft (the list crosses the tab→stack navigator boundary, and
// a push opens the detail with nothing behind it, so iOS won't auto-render a
// chevron).
import { Stack } from 'expo-router'

export default function BriefsLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: '#FFFFFF' },
        headerTintColor: '#111827',
        headerTitleStyle: { fontWeight: '600' },
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Briefs' }} />
      <Stack.Screen name="[id]" options={{ title: 'Brief' }} />
    </Stack>
  )
}
