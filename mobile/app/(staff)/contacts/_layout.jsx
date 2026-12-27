// W1 — contacts section stack (search/list + detail). Light header,
// matching the staff section. Reached from More, outside the tab bar.
import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function ContactsLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
      }}
    />
  )
}
