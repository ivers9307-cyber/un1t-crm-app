// Pinned amber banner shown at the top of every tab while a master is
// "viewing as" another user. Mirrors the web ImpersonationBanner. Tap
// "Stop" to end the session — clears local state, calls
// /api/mobile/impersonate/stop to close the audit row, then refreshes
// /me so the master's own profile re-appears.
//
// Renders nothing when not impersonating, so it's safe to mount
// unconditionally inside the tabs layout.

import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text } from './ui/Text'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { useRouter } from 'expo-router'
import { useAuth } from '../lib/auth-context'
import { colors } from '../lib/colors'

export default function ImpersonateBanner() {
  const { impersonatingFrom, profile, stopImpersonation } = useAuth()
  const [stopping, setStopping] = useState(false)
  const router = useRouter()

  if (!impersonatingFrom) return null

  async function handleStop() {
    if (stopping) return
    setStopping(true)
    // Navigate to the master's own profile (the More tab) BEFORE ending
    // the session. Stopping reloads the master's profile, which changes
    // which tabs/routes exist (Expenses, Invoices, Studio appear or
    // disappear with role + employment_type). If the user is left on a
    // route that no longer exists for their own account, expo-router
    // crashes — the focused route gets removed underneath it. More is
    // unconditional, so landing there first is always safe and matches
    // the expected "back to my profile" behaviour.
    router.replace('/(tabs)/more')
    try {
      await stopImpersonation()
    } catch {
      // A failed stop shouldn't crash the app; the banner stays up so
      // the user can retry.
    } finally {
      setStopping(false)
    }
  }

  return (
    // SafeAreaView pushes the banner below the iOS status bar / Dynamic
    // Island. We only consume the top edge — the navigator below us
    // claims the rest of the safe area itself.
    <SafeAreaView edges={['top']} style={{ backgroundColor: colors.tone.apricot.ink }}>
      <View className="px-4 py-2 flex-row items-center">
        <Ionicons name="eye-outline" size={16} color="#000" />
        <View className="flex-1 ml-2">
          <Text className="text-[13px] font-semibold text-black" numberOfLines={1}>
            Viewing as {profile?.full_name || 'user'}
          </Text>
          <Text className="text-[13px] text-black/70" numberOfLines={1}>
            Logged in as {impersonatingFrom.masterName || impersonatingFrom.masterEmail || 'master'}
          </Text>
        </View>
        <Pressable
          onPress={handleStop}
          disabled={stopping}
          accessibilityRole="button"
          accessibilityLabel="Stop viewing as this user"
          className="bg-black/80 active:opacity-80 px-3 py-1.5 rounded-md"
        >
          {stopping ? (
            <ActivityIndicator size="small" color={colors.bg} />
          ) : (
            <Text className="text-[13px] font-semibold text-white">Stop</Text>
          )}
        </Pressable>
      </View>
    </SafeAreaView>
  )
}
