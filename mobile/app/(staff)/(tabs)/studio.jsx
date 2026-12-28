// Studio hub — sub-tiles for the on-site studio features.
//
// STUDIO-HUB.1 split the old single AC + Door scroll into per-feature
// sub-screens reached from here, and added a TV tile (the mobile mirror
// of the web tv_displays feature):
//   • Air conditioning → /ac     (Sensibo gym floor + LG ThinQ units)
//   • Door unlock      → /doors  (UniFi Access)
//   • Class timer      → /timer  (Myzone-style interval timer on the TV)
//   • TV displays      → /tv     (view TVs + current content + clear)
//   • Studio music     → /sonos  (live Sonos control — SONOSMOB.5)
//   • Smart plugs      → /shelly (live on/off for adopted relays — SHELLY-MOB.1)
//
// AC + Door gate on `studio_management` (cross-platform key, mig 093);
// Class timer gates on `class_timer` (CLASS-TIMER-PERM.1 — every role by
// default, so coaches can run the timer without door unlock); TV gates on
// the `tv_displays` mobile permission. Studio music AND Smart plugs gate on
// `device_control` (cross-platform since SONOSMOB.2 — the same key the
// `/api/sonos/*` and `/api/shelly/*` routes enforce), so one grant opens both
// device surfaces and neither offers what its routes would refuse. Reached
// from the Studio tile in More (or the bottom bar if pinned there).

import { View, ScrollView } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import ChoiceCard from '../../../components/ChoiceCard'
import { colors } from '../../../lib/colors'

export default function StudioHub() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()

  const canStudio = canMobile(profile, 'studio_management', activeLocation)
  const canTimer = canMobile(profile, 'class_timer', activeLocation)
  const canTv = canMobile(profile, 'tv_displays', activeLocation)
  // One key, two device surfaces (SHELLY-MOB.1) — deliberately the same
  // resolution, not two calls that could drift apart.
  const canDevices = canMobile(profile, 'device_control', activeLocation)

  // Defence in depth — the tab/tile won't show without access, but a
  // hand-typed deep link would otherwise reach the hub.
  if (!canStudio && !canTimer && !canTv && !canDevices) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <Text className="text-sm text-un1t-subtle text-center">
          Studio features aren&apos;t enabled for your role at this location.
        </Text>
      </View>
    )
  }

  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Text className="text-sm text-un1t-subtle mb-4">
        On-site controls for {activeLocation?.name || 'your active location'}.
      </Text>
      <View className="gap-3">
        {canStudio && (
          <ChoiceCard
            icon="snow-outline"
            tint={colors.accent}
            title="Air conditioning"
            subtitle="Sensibo gym floor + LG ThinQ units"
            onPress={() => router.push('/ac')}
          />
        )}
        {canStudio && (
          <ChoiceCard
            icon="key-outline"
            tint={colors.tone.plum.ink}
            title="Door unlock"
            subtitle="UniFi Access doors"
            onPress={() => router.push('/doors')}
          />
        )}
        {canTimer && (
          <ChoiceCard
            icon="stopwatch-outline"
            tint={colors.accent}
            title="Class timer"
            subtitle="Run a Myzone-style interval timer on the TV"
            onPress={() => router.push('/timer')}
          />
        )}
        {canTv && (
          <ChoiceCard
            icon="tv-outline"
            tint={colors.accent}
            title="TV displays"
            subtitle="What's on the studio TVs — view & clear"
            onPress={() => router.push('/tv')}
          />
        )}
        {canDevices && (
          <ChoiceCard
            icon="musical-notes-outline"
            tint={colors.tone.apricot.ink}
            title="Studio music"
            subtitle="Play, pause, volume, favourites"
            onPress={() => router.push('/sonos')}
          />
        )}
        {canDevices && (
          <ChoiceCard
            icon="flash-outline"
            tint={colors.tone.plum.ink}
            title="Smart plugs"
            subtitle="Switch an adopted Shelly relay on or off"
            onPress={() => router.push('/shelly')}
          />
        )}
      </View>
    </ScrollView>
  )
}
