// EVENT-CHECKIN.D — in-app QR scanner for event check-in. A general scanner:
// each attendee's QR self-contains its event (parseCheckinQr → {eventId,token}),
// so one screen handles every event of the day, of any kind. The signed token
// is re-verified server-side (POST /api/events/[id]/checkin/scan). Reuses the
// `races` perm.
//
// W18 — one ticket is one request: the camera reports a code many times a
// second, so a gate held in a ref (createScanGate) takes it once, ignores every
// sighting while a request is out or its answer is on screen, and holds the
// same ticket, once it has checked someone in, until it has been out of view
// for a few seconds (any other answer lets it be read again at once). The answer is
// worded by doorOutcome: "Already checked in", "Not paid" and "Cancelled" are
// their own states, and a request that got no answer is never a success.
//
// expo-camera is a NATIVE module → this screen ships only in a native build,
// NOT over OTA. The manual roster (races/checkin/[id]) is always the fallback.
import { useState, useCallback, useEffect, useRef } from 'react'
import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { useEventSide } from '../../../lib/event-side'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { parseCheckinQr } from '../../../lib/event-checkin-qr'
import { scanCheckin } from '../../../lib/event-checkin-api'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { doorOutcome, checkedInAtLabel, createScanGate, holdsTicket } from '../../../lib/event-door'
import { colors } from '../../../lib/colors'

// A tone is a colour AND an icon, and the title says it in words.
const LOOK = {
  ok: { bg: 'bg-un1t-accent', icon: 'checkmark', ink: colors.semantic.white },
  warn: { bg: 'bg-tone-apricot', icon: 'warning-outline', ink: colors.tone.apricot.ink },
  bad: { bg: 'bg-un1t-danger', icon: 'close', ink: colors.semantic.white },
}

export default function MobileCheckinScanner() {
  const router = useRouter()
  const { activeLocation } = useAuth()
  const { mine, canView } = useEventSide() // HOSTAPP.1 — a host's own door
  const zone = useStudioZone()

  const [permission, requestPermission] = useCameraPermissions()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null) // doorOutcome's { kind, tone, title, detail }
  // Not state: a second sighting arrives before any re-render could say "locked".
  const gateRef = useRef(null)
  if (!gateRef.current) gateRef.current = createScanGate()
  const askedRef = useRef(false)

  // Ask for camera access once on mount if we can.
  useEffect(() => {
    if (!askedRef.current && permission && !permission.granted && permission.canAskAgain) {
      askedRef.current = true
      requestPermission()
    }
  }, [permission, requestPermission])

  const handleScan = useCallback(async ({ data }) => {
    // Asked on EVERY sighting, so a ticket still held to the camera keeps its hold.
    if (!gateRef.current.take(data, Date.now())) return
    const parsed = parseCheckinQr(data)
    if (!parsed) {
      setResult({ kind: 'not_a_code', tone: 'bad', title: 'Not checked in', detail: 'That’s not a check-in code.' })
      return
    }
    setBusy(true)
    let res = null
    try {
      res = await scanCheckin(parsed.eventId, { token: parsed.token, locationId: activeLocation?.id, mine })
    } catch {
      res = null
    }
    setBusy(false)
    // A repeat says when they were first checked in, where the server sends it
    // (an older server sends none, and the line is simply the name).
    setResult(doorOutcome(res, { at: checkedInAtLabel(res?.data?.checked_in_at, zone) }))
  }, [activeLocation?.id, zone, mine])

  // Only a ticket that checked someone in (now or before) stays held while it
  // is in view. Any other answer forgets it, so it can be read again at once.
  function scanNext() {
    gateRef.current.release({ forget: !holdsTicket(result?.kind) })
    setResult(null)
  }

  const look = result ? (LOOK[result.tone] || LOOK.bad) : null

  return (
    <View className="flex-1 bg-black">
      <Stack.Screen options={{ title: 'Scan check-in', headerLeft: () => <BackHeaderLeft label="Back" fallbackHref={mine ? '/events?mine=1' : '/races'} /> }} />

      {!canView ? (
        <View className="flex-1 items-center justify-center px-6 bg-un1t-bg">
          <Ionicons name="lock-closed-outline" size={28} color={colors.subtle} />
          <Text className="text-row font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Check-in is only available where events are enabled for you.</Text>
        </View>
      ) : !permission ? (
        <View className="flex-1 items-center justify-center"><ActivityIndicator color={colors.semantic.white} /></View>
      ) : !permission.granted ? (
        <View className="flex-1 items-center justify-center px-6 bg-un1t-bg">
          <Ionicons name="camera-outline" size={32} color={colors.subtle} />
          <Text className="text-row font-semibold text-un1t-text mt-3">Camera access needed</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1 mb-5">
            {permission.canAskAgain
              ? 'Allow camera access to scan attendee check-in codes.'
              : 'Enable camera access for Repset in Settings to scan check-in codes.'}
          </Text>
          {permission.canAskAgain && (
            <Button label="Allow camera" onPress={requestPermission} />
          )}
        </View>
      ) : (
        <View className="flex-1">
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={handleScan}
          />

          {/* Aiming guide */}
          {!result && (
            <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
              <View className="w-60 h-60 rounded-3xl border-4 border-white" />
              <View className="mt-5 mx-8 rounded-[10px] bg-black/80 px-4 py-2">
                <Text className="text-white text-row text-center">Point at an attendee’s check-in QR</Text>
              </View>
            </View>
          )}

          {/* Result / busy overlay */}
          {(result || busy) && (
            <View className="absolute inset-0 items-center justify-center bg-black/80 px-8">
              {busy ? (
                <>
                  <ActivityIndicator color={colors.semantic.white} />
                  <Text className="text-white text-section font-semibold mt-3">Checking in…</Text>
                </>
              ) : (
                <View className="items-center" accessibilityRole="alert" accessibilityLiveRegion="assertive">
                  <View className={`w-24 h-24 rounded-full items-center justify-center ${look.bg}`}>
                    <Ionicons name={look.icon} size={56} color={look.ink} />
                  </View>
                  <Text className="text-white text-[28px] leading-[34px] font-semibold mt-4 text-center">{result.title}</Text>
                  {result.detail ? <Text className="text-white text-section mt-1 text-center">{result.detail}</Text> : null}
                  <Pressable onPress={scanNext} accessibilityRole="button" className="bg-white rounded-[10px] px-6 py-3 mt-6 min-h-[52px] justify-center active:opacity-80">
                    <Text className="text-un1t-text text-section font-semibold">Scan a ticket</Text>
                  </Pressable>
                  <Pressable onPress={() => router.back()} accessibilityRole="button" className="px-6 py-3 mt-1 min-h-[44px] justify-center active:opacity-60">
                    <Text className="text-white text-row font-medium">Done</Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  )
}
