// APPLOOK.2: App settings, opened from the More tab: Face ID, the bottom bar,
// widgets, the shared-device pairing and signing out. All of it was on More;
// the conditions and the questions asked are the same
// (tests/mobile-more-conditions.test.js).

import { View, ScrollView, Alert, Switch } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import ListRow from '../../../components/ui/ListRow'
import { useAuth } from '../../../lib/auth-context'
import { resolveLayoutForUser } from '../../../lib/mobile-layout'
import { canManageWidgets } from '../../../lib/widget-tokens'
import { groupMoreItems } from '../../../lib/more-groups'
import { buildSummary } from '../../../lib/build-info'
import { useBiometricLock } from '../../../lib/biometric-lock'
import { useStudioPin } from '../../../lib/studio-pin'
import { colors } from '../../../lib/colors'

export default function AppSettings() {
  const router = useRouter()
  const { profile, activeLocation, signOut } = useAuth()

  // FACE-ID — biometric app-lock toggle (shown only when biometrics are
  // available + enrolled). Enabling/disabling both re-auth first.
  const biometric = useBiometricLock()
  const { paired, unpair } = useStudioPin()

  // Both of these end the session. The tabs send a person with no session to
  // the sign-in page, but only while they are in front, so go back to More
  // first: ending it from here would leave this page up with nobody signed in.
  function endSession() {
    router.dismissTo('/(tabs)/more')
    signOut()
  }
  function forgetDevice() {
    router.dismissTo('/(tabs)/more')
    unpair()
  }

  function confirmUnpair() {
    Alert.alert(
      'Forget this studio device?',
      'This iPad will go back to normal email + password sign-in. Staff PINs will no longer work here until it is paired again.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Forget device', style: 'destructive', onPress: forgetDevice },
      ],
    )
  }
  async function onToggleBiometric(next) {
    const res = await biometric.setEnabled(next)
    if (!res.success) {
      Alert.alert('Couldn’t confirm', `${biometric.typeLabel} wasn’t confirmed, so the setting wasn’t changed.`)
    }
  }
  function confirmSignOut() {
    Alert.alert('Sign out?', 'You can sign back in any time with your email and password.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: endSession },
    ])
  }

  if (!profile) return null

  const { allowed } = resolveLayoutForUser(profile, activeLocation)
  const tiles = []
  // WIDGET.1 (Phase 2, Task 5) — mint/revoke the iOS home-screen widget's
  // per-device credential. Gated on canManageWidgets: a widget can show
  // doors + AC (studio_management) or Sonos + Shelly (device_control), same
  // composite the Studio hub itself gates on, so this never offers a mint
  // screen for a studio the widget would then have nothing to show.
  if (canManageWidgets(profile, activeLocation)) tiles.push({ key: 'widgets', icon: 'apps-outline', label: 'Widgets', onPress: () => router.push('/settings/widgets') })
  if (allowed.length > 0)      tiles.push({ key: 'customise', icon: 'grid-outline', label: 'Customise bar', onPress: () => router.push('/customise-bar') })
  const rows = groupMoreItems(tiles).settings

  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-8">
      <Text className="text-base font-semibold text-un1t-text">{profile.full_name || 'Account'}</Text>
      {profile.email ? <Text className="mt-0.5 text-[15px] text-un1t-subtle">{profile.email}</Text> : null}

      {(biometric.available || rows.length > 0) && (
        <View className="mt-4 rounded-2xl bg-un1t-surface px-4">
          {biometric.available && (
            <ListRow
              first
              left={<Ionicons name="lock-closed-outline" size={22} color={colors.accent} />}
              title={`Require ${biometric.typeLabel} to unlock`}
              detail="Locks the app on open and after 5 min away."
              right={(
                <Switch
                  style={{ alignSelf: 'center' }}
                  trackColor={{ false: colors.menuText, true: colors.accent }}
                  value={biometric.enabled} onValueChange={onToggleBiometric}
                  accessibilityLabel={`Require ${biometric.typeLabel} to unlock`}
                />
              )}
            />
          )}
          {rows.map((t, i) => (
            <ListRow
              key={t.key}
              first={i === 0 && !biometric.available}
              left={<Ionicons name={t.icon} size={22} color={colors.accent} />}
              title={t.label}
              onPress={t.onPress}
              className="active:opacity-70"
            />
          ))}
        </View>
      )}

      {paired && (
        <Button variant="quietDanger" label="Forget this studio device" onPress={confirmUnpair} className="mt-4" />
      )}
      <Button
        variant="quietDanger"
        label="Sign out"
        icon={<Ionicons name="log-out-outline" size={20} color={colors.tone.rose.ink} />}
        onPress={confirmSignOut}
        className="mt-4"
      />

      <Text className="mt-4 text-center text-[13px] text-un1t-subtle">Repset · {buildSummary()}</Text>
    </ScrollView>
  )
}
