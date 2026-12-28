// Pinned apricot banner shown at the top of every tab while a master is
// "viewing as" another user. Mirrors the web ImpersonationBanner. Tap
// "Stop" to end the session — clears local state, calls
// /api/mobile/impersonate/stop to close the audit row, then refreshes
// /me so the master's own profile re-appears.
//
// Renders nothing when not impersonating, so it's safe to mount
// unconditionally inside the tabs layout.

import { View } from 'react-native'
import { Text } from './ui/Text'
import Button from './ui/Button'
import { useReportBanner } from './TopInset'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { useRouter } from 'expo-router'
import { useAuth } from '../lib/auth-context'
import { colors } from '../lib/colors'

export default function ImpersonateBanner() {
  const { impersonatingFrom, profile, stopImpersonation } = useAuth()
  const [stopping, setStopping] = useState(false)
  const router = useRouter()
  const insets = useSafeAreaInsets()
  useReportBanner('viewing-as', Boolean(impersonatingFrom))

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
    // Always the first banner, so it leaves the space under the status bar for
    // everything below it (TopInset).
    <View className="bg-tone-apricot" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center gap-3 px-4 py-2">
        <Ionicons name="eye-outline" size={20} color={colors.tone.apricot.ink} />
        <View className="flex-1">
          <Text className="text-[15px] font-semibold text-tone-apricot-ink" numberOfLines={1}>
            Viewing as {profile?.full_name || 'user'}
          </Text>
          <Text className="text-[13px] text-tone-apricot-ink" numberOfLines={1}>
            Logged in as {impersonatingFrom.masterName || impersonatingFrom.masterEmail || 'master'}
          </Text>
        </View>
        <Button
          label="Stop"
          variant="secondary"
          size="sm"
          onPress={handleStop}
          loading={stopping}
          accessibilityLabel="Stop viewing as this user"
          style={{ backgroundColor: colors.bg }}
        />
      </View>
    </View>
  )
}
