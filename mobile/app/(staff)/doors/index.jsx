// STUDIO-HUB.1 — standalone Door unlock screen.
//
// Was a card stacked inside the Studio Management tab; now its own
// sub-screen under the Studio hub. Two-stage arm→fire unlock per door
// (matches the web + UniFi mobile UX). Gated by studio_management;
// re-fetches the door list on focus + whenever the effective identity
// or location changes (impersonation-safe — see #364).

import { useState, useEffect, useRef, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator, RefreshControl, Alert,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { usePhysicalLocation } from '../../../lib/use-physical-location'
import { resolveControlLocation, pickerLocations } from '../../../lib/control-location'
import { listDoors, unlockDoor } from '../../../lib/studio-mgmt-api'
import LocationPill from '../../../components/LocationPill'
import { colors } from '../../../lib/colors'

export default function DoorsScreen() {
  const { profile, activeLocation, locations } = useAuth()
  const router = useRouter()
  const params = useLocalSearchParams()
  const phys = usePhysicalLocation()
  // HOME-LOC.10 — override (this visit's ?loc=) ?? detected ?? activeLocation.
  // The pill below always names what the calls command; both derive from the
  // SAME resolved value, so what you see is what you send.
  const overrideId = typeof params.loc === 'string' ? params.loc : null
  const { location: controlLocation, source } = resolveControlLocation({
    overrideId,
    physical: phys,
    activeLocation,
    locations,
  })
  const locationId = controlLocation?.id
  const allowed = canMobile(profile, 'studio_management', controlLocation)
  const pickable = pickerLocations(profile, locations, 'studio_management')
  // HOME-LOC.10b — the screen is usable before the geofence answer lands, on
  // the activeLocation fallback; say so rather than letting an amber "manual"
  // pill flip green mid-reach. An explicit override needs no detection.
  const detecting = phys.status === 'loading' && !overrideId

  const [refreshing, setRefreshing] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  // Remount key — now keyed on the RESOLVED location, so a pill pick (or a
  // detection flip) throws away the previous studio's door list rather than
  // leaving it painted under the new name.
  const scopeKey = `${profile?.id || 'anon'}:${locationId || 'none'}:${refreshKey}`

  function onRefresh() {
    setRefreshing(true)
    setRefreshKey(k => k + 1)
    setTimeout(() => setRefreshing(false), 600)
  }

  // The pill renders here too: denied at the RESOLVED studio is not denied
  // everywhere, so this is the escape hatch onto one the user does hold.
  if (!allowed) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <LocationPill
          location={controlLocation}
          source={source}
          pickable={pickable}
          onPick={(id) => router.setParams({ loc: id })}
          detecting={detecting}
          className="self-center mb-4"
        />
        <Text className="text-base text-un1t-subtle text-center">
          Studio Management isn&apos;t enabled for your role at this location.
        </Text>
        <Button variant="secondary" label="Back" onPress={() => router.back()} className="mt-4" />
      </View>
    )
  }

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-8"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      <LocationPill
        location={controlLocation}
        source={source}
        pickable={pickable}
        onPick={(id) => router.setParams({ loc: id })}
        detecting={detecting}
      />
      <Text className="text-[15px] text-un1t-subtle mb-4">
        Unlock doors at {controlLocation?.name || 'your studio'}.
      </Text>
      <DoorsCard key={`doors-${scopeKey}`} locationId={locationId} />
    </ScrollView>
  )
}

function DoorsCard({ locationId }) {
  const [doors, setDoors] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    if (!locationId) return
    setLoading(true)
    listDoors(locationId).then(r => {
      if (r.code === 'unifi_not_configured' || (!r.success && /not.*configured/i.test(r.error || ''))) {
        setDoors([])
        setError(r.error || 'UniFi not configured for this location.')
      } else if (!r.success) {
        setError(r.error || 'Failed to load doors')
        setDoors([])
      } else {
        setError(null)
        setDoors(r.data || [])
      }
    }).finally(() => setLoading(false))
  }, [locationId])

  useEffect(() => { load() }, [load])
  useFocusEffect(useCallback(() => { load() }, [load]))

  return (
    <View>
      {loading ? (
        <View className="py-8 items-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading doors" /></View>
      ) : error ? (
        <Notice tone="rose">{error}</Notice>
      ) : doors.length === 0 ? (
        <Text className="text-base text-un1t-subtle">No doors configured at this studio.</Text>
      ) : (
        <View className="gap-3">
          {doors.map((door) => (
            <DoorRow key={door.id} door={door} locationId={locationId} />
          ))}
        </View>
      )}
    </View>
  )
}

// Two-stage unlock: first tap "arms" the button (3-second window),
// second tap fires.
function DoorRow({ door, locationId }) {
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unlockedAt, setUnlockedAt] = useState(null)
  const armTimer = useRef(null)
  const fadeTimer = useRef(null)

  function arm() {
    if (busy) return
    setArmed(true)
    clearTimeout(armTimer.current)
    armTimer.current = setTimeout(() => setArmed(false), 3000)
  }

  async function fire() {
    clearTimeout(armTimer.current)
    setArmed(false)
    setBusy(true)
    const r = await unlockDoor(door.id, locationId)
    setBusy(false)
    if (r.success) {
      setUnlockedAt(Date.now())
      clearTimeout(fadeTimer.current)
      fadeTimer.current = setTimeout(() => setUnlockedAt(null), 5000)
    } else {
      Alert.alert('Unlock failed', r.error || 'Unknown error')
    }
  }

  useEffect(() => () => {
    clearTimeout(armTimer.current)
    clearTimeout(fadeTimer.current)
  }, [])

  // The words under the name always take a line, so arming a door does not move
  // the row from under the second tap.
  const status = busy ? 'Unlocking…'
    : armed ? 'Tap again within 3s to unlock'
      : unlockedAt ? 'Unlocked just now' : 'Tap twice to unlock'

  return (
    <Pressable
      onPress={armed ? fire : arm}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={`Unlock ${door.name}`}
      accessibilityValue={{ text: status }}
      accessibilityState={{ disabled: busy, busy }}
      className={`min-h-[72px] flex-row items-center gap-3 rounded-2xl border-2 px-4 py-3 ${
        armed ? 'border-tone-apricot-ink bg-tone-apricot' : 'border-un1t-surface bg-un1t-surface active:border-un1t-control-hover active:bg-un1t-control-hover'
      }`}
    >
      <Ionicons
        name={armed ? 'lock-open' : 'key-outline'}
        size={22}
        color={armed ? colors.tone.apricot.ink : colors.accent}
      />
      <View className="flex-1">
        <Text className="text-base font-semibold text-un1t-text">{door.name}</Text>
        <Text className={`mt-0.5 text-[15px] ${
          armed ? 'font-semibold text-tone-apricot-ink' : unlockedAt && !busy ? 'font-medium text-un1t-accent-hover' : 'text-un1t-subtle'
        }`}>
          {status}
        </Text>
      </View>
      {busy
        ? <ActivityIndicator color={colors.accent} />
        : armed
          ? <Ionicons name="arrow-forward-circle" size={26} color={colors.tone.apricot.ink} />
          : unlockedAt ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : null}
    </Pressable>
  )
}
