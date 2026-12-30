// NOTIFCENTRE.1 — the bell in the dark green top of Home.
import { View, Pressable } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { Text } from './ui/Text'
import { unreadLabel } from '../lib/notifications-api'
import { useUnreadNotifications } from '../lib/use-unread-notifications'
import { colors } from '../lib/colors'

export default function NotificationBell() {
  const router = useRouter()
  const count = useUnreadNotifications()
  const label = unreadLabel(count)
  return (
    <Pressable
      onPress={() => router.push('/notifications')}
      accessibilityRole="button"
      accessibilityLabel={count ? `Notifications, ${count} unread` : 'Notifications'}
      className="h-[46px] w-[46px] items-center justify-center rounded-full bg-un1t-menu-raised active:opacity-70"
    >
      <Ionicons name="notifications-outline" size={22} color={colors.bg} />
      {label ? (
        <View className="absolute -right-1 -top-1 min-w-[22px] items-center rounded-full bg-tone-apricot px-1.5 py-0.5">
          <Text className="text-[13px] font-semibold text-tone-apricot-ink">{label}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}
