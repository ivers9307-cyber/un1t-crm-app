// mobile/components/EnableLocationCard.jsx
//
// LOC-NUDGE.1 — Home's "enable location" card: shown (by the caller, via
// shouldShowLocationNudge) only when foreground location permission is the
// one thing standing between the user and the on-site Home. Two modes:
//   'ask'      — the in-app iOS/Android prompt can still be shown; the
//                button fires requestForegroundPermissionsAsync and then
//                ALWAYS calls onChanged() — the hook re-reads the permission
//                on its next resolve, so a grant flips Home on-site
//                immediately and a hard denial flips this card to settings
//                mode without any state juggling here.
//   'settings' — permanently denied; the button deep-links to the OS
//                Settings app, and the next foreground calls onChanged() so
//                a toggle made there lands without waiting for the hook's
//                own time-away gate (a Settings round trip is usually well
//                under it).
//
// Asks for FOREGROUND ("While Using") only — the background/"Always" ask
// belongs to the location page (app/(staff)/location), whose audience never
// sees this card anyway (they granted more than it needs to get in).

import { useEffect, useRef } from 'react'
import { View, AppState, Linking } from 'react-native'
import { Text } from './ui/Text'
import Button from './ui/Button'
import { Ionicons } from '@expo/vector-icons'
import * as Location from 'expo-location'
import { colors } from '../lib/colors'

export default function EnableLocationCard({ mode, onChanged, onDismiss }) {
  const settingsPendingRef = useRef(false)

  async function enable() {
    if (mode === 'settings') {
      settingsPendingRef.current = true
      try { await Linking.openSettings() } catch { settingsPendingRef.current = false }
      return
    }
    try {
      await Location.requestForegroundPermissionsAsync()
    } catch { /* unreadable — onChanged() below re-reads and the nudge hides */ }
    onChanged?.()
  }

  // After a Settings round trip, re-resolve on the very next foreground —
  // don't rely on the hook's time-away threshold, which a quick toggle
  // legitimately stays under.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !settingsPendingRef.current) return
      settingsPendingRef.current = false
      onChanged?.()
    })
    return () => sub.remove()
  }, [onChanged])

  return (
    <View className="mb-2 rounded-2xl bg-un1t-surface p-4">
      <View className="flex-row items-start gap-3">
        <Ionicons name="location-outline" size={22} color={colors.accent} />
        <View className="flex-1">
          <Text className="text-row font-semibold text-un1t-text">Enable location</Text>
          <Text className="mt-0.5 text-[15px] text-un1t-subtle">
            Home becomes your studio&apos;s remote: controls and today&apos;s roster appear
            the moment you walk in. Location is only read while you&apos;re using the app.
          </Text>
        </View>
      </View>
      <View className="mt-3 flex-row flex-wrap items-center gap-2">
        <Button label={mode === 'settings' ? 'Open Settings' : 'Enable location'} size="sm" onPress={enable} />
        <Button label="Not now" variant="ghost" size="sm" onPress={onDismiss} />
      </View>
    </View>
  )
}
