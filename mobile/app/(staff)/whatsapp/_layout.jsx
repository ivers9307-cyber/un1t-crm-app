// WhatsApp conversation stack — push from the inbox tab. iOS-native
// back-swipe and breadcrumb header.

import { Stack } from 'expo-router'
import { staffChatOptions } from '../../../components/StaffStackHeader'

export default function WhatsAppLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffChatOptions,
        headerBackTitle: 'Inbox',
      }}
    />
  )
}
