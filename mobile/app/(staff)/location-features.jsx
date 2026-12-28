// W1 — per-location feature toggles (master only). Flip which features
// are enabled at the ACTIVE studio. Mirrors the web LocationFeatures:
// each toggle PUTs the FULL features blob to /api/locations/[id]/features
// (master-gated server-side via canEditLocationFeatures), optimistic with
// revert-on-failure. After a save it refreshes the auth context so the
// gate change takes effect across the app (tiles/tabs re-derive).
import { useState } from 'react'
import { View, ScrollView, Switch, ActivityIndicator } from 'react-native'
import { Text } from '../../components/ui/Text'
import Notice from '../../components/ui/Notice'
import SectionTitle from '../../components/ui/SectionTitle'
import { Stack } from 'expo-router'
import { useAuth } from '../../lib/auth-context'
import { api } from '../../lib/api'
import { WEB_PERMISSIONS, MOBILE_PERMISSIONS, isFeatureGatedByLocation } from 'shared/permissions'
import BackHeaderLeft from '../../components/BackHeaderLeft'
import { colors } from '../../lib/colors'

// Notification keys are personal prefs, never location-gated — so the
// gateable set is web + mobile permissions minus notify keys.
const WEB = WEB_PERMISSIONS.filter(p => isFeatureGatedByLocation(p.key))
const MOBILE = MOBILE_PERMISSIONS.filter(p => isFeatureGatedByLocation(p.key))

// A feature is ON unless the blob explicitly sets it false (absent = on).
const isOn = (features, key) => (features?.[key]) !== false

function Section({ title, items, features, onToggle, busyKey }) {
  return (
    <View className="mb-6">
      <SectionTitle className="mb-2">{title}</SectionTitle>
      <View className="rounded-2xl bg-un1t-surface px-4">
        {items.map((p, i) => {
          const on = isOn(features, p.key)
          return (
            <View key={p.key} className={`min-h-[56px] flex-row items-center gap-3 py-2 ${i > 0 ? 'border-t border-un1t-border' : ''}`}>
              <View className="flex-1">
                <Text className="text-base text-un1t-text">{p.label}</Text>
                <Text className={`text-[13px] ${on ? 'text-un1t-accent-hover' : 'text-un1t-subtle'}`}>{on ? 'On' : 'Off'}</Text>
              </View>
              {busyKey === p.key ? (
                <ActivityIndicator color={colors.accent} accessibilityLabel={`Saving ${p.label}`} />
              ) : (
                <Switch
                  style={{ alignSelf: 'center' }}
                  value={on}
                  onValueChange={() => onToggle(p.key)}
                  accessibilityLabel={p.label}
                  trackColor={{ false: colors.menuText, true: colors.accent }}
                  thumbColor={colors.bg}
                  ios_backgroundColor={colors.border}
                />
              )}
            </View>
          )
        })}
      </View>
    </View>
  )
}

export default function LocationFeaturesScreen() {
  const { profile, activeLocation, refresh } = useAuth()
  const isMaster = !!profile?.isMaster || profile?.role === 'master'

  const [features, setFeatures] = useState(activeLocation?.features || {})
  const [busyKey, setBusyKey] = useState(null)
  const [error, setError] = useState(null)

  async function toggle(key) {
    if (!activeLocation?.id) return
    setBusyKey(key)
    setError(null)
    const prev = features
    const next = { ...features, [key]: !isOn(features, key) }
    setFeatures(next) // optimistic
    const res = await api(`/api/locations/${activeLocation.id}/features`, { method: 'PUT', body: { features: next } })
    setBusyKey(null)
    if (res.success === false) {
      setError(res.error || 'Could not save')
      setFeatures(prev) // revert
      return
    }
    // Propagate the gate change app-wide (tiles/tabs re-derive from the
    // refreshed activeLocation.features).
    refresh?.().catch(() => {})
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Location features', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!isMaster ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Only a master can turn features on or off.</Text>
        </View>
      ) : (
        <ScrollView contentContainerClassName="px-4 pb-10">
          {error && <Notice tone="rose" className="mb-3">{error}</Notice>}
          <Text className="mb-6 text-[15px] leading-[21px] text-un1t-subtle">
            Turning a feature off hides it for <Text className="text-un1t-text font-semibold">everyone</Text> at {activeLocation?.name || 'this studio'}.
          </Text>
          <Section title="Web features" items={WEB} features={features} onToggle={toggle} busyKey={busyKey} />
          <Section title="Mobile features" items={MOBILE} features={features} onToggle={toggle} busyKey={busyKey} />
        </ScrollView>
      )}
    </View>
  )
}
