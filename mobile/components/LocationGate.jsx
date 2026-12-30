// GEO-ATT, ONBOARD.7 — somebody on a rota whose phone is not set to "Always" is
// taken to the location page from any staff screen, a push notification's
// included. Their own work stays open, and so does the way to say no
// (mobile/lib/location-wall.js). It was a cover over the whole app.
import { usePathname, useSegments } from 'expo-router'
import { useSetup } from '../lib/setup-context'
import { useLocationRule } from '../lib/location-context'
import { LOCATION_HOME, locationHolds } from '../lib/location-wall'
import HeldCover from './HeldCover'

export default function LocationGate() {
  const segments = useSegments()
  const pathname = usePathname()
  const { setup, loading: setupLoading } = useSetup()
  const { state } = useLocationRule()
  return locationHolds({ state, setup, setupLoading, segments, pathname }) ? <HeldCover home={LOCATION_HOME} /> : null
}
