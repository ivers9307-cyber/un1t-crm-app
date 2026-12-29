// ONBOARD.6 — sends a new person to their setup from any staff screen that waits
// for it, a push notification's included, and covers that screen until they are
// there. A guide, as on the website, not a security boundary.
import { usePathname, useSegments } from 'expo-router'
import { useSetup } from '../lib/setup-context'
import { SETUP_HOME, setupHolds } from '../lib/setup'
import HeldCover from './HeldCover'

export default function SetupGate() {
  const segments = useSegments()
  const pathname = usePathname()
  const { setup } = useSetup()
  return setupHolds({ setup, segments, pathname }) ? <HeldCover home={SETUP_HOME} /> : null
}
