// HOME-LOC.9 — Studio controls launcher stack (manual/remote entry from Home).
import { Stack } from 'expo-router'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function ControlsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
      }}
    >
      <Stack.Screen
        name="index"
        options={{ title: 'Studio controls', headerLeft: () => <BackHeaderLeft label="Home" fallbackHref="/" /> }}
      />
    </Stack>
  )
}
