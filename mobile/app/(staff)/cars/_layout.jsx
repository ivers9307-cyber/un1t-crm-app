// Stack layout for the cars subtree (list + detail). Reached from the
// More launcher (/cars). Light header; each screen supplies its own title
// + BackHeaderLeft (the list crosses the tab→stack navigator boundary, so
// iOS won't auto-render a chevron).
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function CarsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
        headerBackTitle: 'Back',
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Cars' }} />
      <Stack.Screen name="[id]" options={{ title: 'Car' }} />
    </Stack>
  )
}
