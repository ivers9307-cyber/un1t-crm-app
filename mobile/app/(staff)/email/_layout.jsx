// Email conversation stack — pushed from the Email tab (INBOX-SPLIT.M1; it was the
// Messages tab while email was a channel there). iOS-native back-swipe and
// breadcrumb header (same shell as whatsapp/_layout).

import { Stack } from 'expo-router'
import { staffChatOptions } from '../../../components/StaffStackHeader'

export default function EmailLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffChatOptions,
        headerBackTitle: 'Email',
      }}
    />
  )
}
