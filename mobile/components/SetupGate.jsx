// ONBOARD.6 — sends a new person to their setup from any staff screen that waits
// for it, a push notification's included, and covers that screen until they are
// there. A guide, as on the website, not a security boundary.
import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { usePathname, useRouter, useSegments } from 'expo-router'
import { useSetup } from '../lib/setup-context'
import { SETUP_HOME, setupHolds } from '../lib/setup'
import { colors } from '../lib/colors'

export default function SetupGate() {
  const router = useRouter()
  const segments = useSegments()
  const pathname = usePathname()
  const { setup } = useSetup()
  const held = setupHolds({ setup, segments, pathname })
  // `pathname` too: a second held screen opened over the first is sent back as well.
  useEffect(() => { if (held) router.replace(SETUP_HOME) }, [held, pathname, router])
  if (!held) return null
  return (
    <View className="items-center justify-center bg-un1t-bg" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <ActivityIndicator color={colors.accent} />
    </View>
  )
}
