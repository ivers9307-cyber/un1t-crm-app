// mobile/components/StudioPinPad.jsx
// Full-screen opaque PIN pad shown over the app on a paired studio
// device when it's idle-locked or signed out. Enters 4 digits, auto-
// submits to /api/auth/pin-login with mint_session, and hands the minted
// tokens back to the provider. Uses a plain fetch (pin-login is a public
// route — it authenticates by device token + PIN, not a Bearer).
import { useState, useCallback } from 'react'
import { View, Pressable, ActivityIndicator } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { Ionicons } from '@expo/vector-icons'
import { Text } from './ui/Text'
import Constants from 'expo-constants'
import { colors } from '../lib/colors'
import { useStaffFontLoaded } from '../lib/staff-font'

const API_BASE = Constants.expoConfig?.extra?.apiBaseUrl
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del']

export default function StudioPinPad({ deviceToken, onSuccess }) {
  const fontLoaded = useStaffFontLoaded()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const submit = useCallback(async (value) => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`${API_BASE}/api/auth/pin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_token: deviceToken, pin: value, mint_session: true }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json?.access_token) {
        setPin('')
        setError(res.status === 429 ? 'Too many attempts. Wait a few minutes.' : 'Incorrect PIN.')
        setBusy(false)
        return
      }
      // Hand tokens to the provider; the overlay unmounts once the
      // session lands (provider clears `locked` + session becomes truthy).
      await onSuccess({ access_token: json.access_token, refresh_token: json.refresh_token })
    } catch {
      setPin('')
      setError('Network error. Try again.')
      setBusy(false)
    }
  }, [deviceToken, onSuccess])

  const press = useCallback((k) => {
    if (busy) return
    if (k === 'del') { setPin(p => p.slice(0, -1)); return }
    if (k === '') return
    setPin(p => {
      if (p.length >= 4) return p
      const next = p + k
      if (next.length === 4) submit(next)
      return next
    })
  }, [busy, submit])

  return (
    <View key={fontLoaded ? 'figtree' : 'system'} className="absolute inset-0 items-center justify-center bg-un1t-menu px-6">
      <StatusBar style="light" />
      <Text className="mb-1 text-[28px] leading-[34px] font-semibold text-white" accessibilityRole="header">Enter your PIN</Text>
      <Text className="mb-8 text-base text-un1t-menu-text">Tap in to use Repset</Text>

      <View className="mb-6 flex-row gap-4" accessible accessibilityLabel={`${pin.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map(i => (
          <View key={i} className={`h-4 w-4 rounded-full border-2 border-un1t-menu-text ${i < pin.length ? 'bg-un1t-menu-text' : ''}`} />
        ))}
      </View>

      {error ? <Text className="mb-4 text-center text-base font-medium text-tone-rose" accessibilityRole="alert">{error}</Text> : null}

      {busy ? (
        <ActivityIndicator color={colors.bg} accessibilityLabel="Checking your PIN" />
      ) : (
        <View className="w-72 flex-row flex-wrap">
          {KEYS.map((k, i) => (
            <View key={i} className="h-20 w-1/3 items-center justify-center">
              {k === '' ? null : (
                <Pressable
                  onPress={() => press(k)}
                  accessibilityRole="button"
                  accessibilityLabel={k === 'del' ? 'Delete the last digit' : k}
                  className={`h-[68px] w-[68px] items-center justify-center rounded-full active:opacity-60 ${k === 'del' ? '' : 'bg-un1t-menu-raised'}`}
                >
                  {k === 'del'
                    ? <Ionicons name="backspace-outline" size={26} color={colors.bg} />
                    : <Text className="text-[28px] leading-[34px] font-medium text-white" maxFontSizeMultiplier={1.4}>{k}</Text>}
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  )
}
