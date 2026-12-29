// What location is for, where this phone stands, and what to do about it. The
// explanation is the server's text and comes before the phone's own question:
// Google Play requires that order for location in the background.
import { useState } from 'react'
import { ActivityIndicator, Alert, Linking, Platform, ScrollView, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { Button, ListRow, Notice, Text } from '../../../components/ui'
import { useAuth } from '../../../lib/auth-context'
import { useSetup } from '../../../lib/setup-context'
import { useLocationRule } from '../../../lib/location-context'
import { CLOCK_IN } from '../../../lib/location-wall'
import { SETUP_HOME } from '../../../lib/setup'
import { canMobile } from '../../../lib/permissions'
import { API_BASE } from '../../../lib/api'
import { colors } from '../../../lib/colors'

// The words each phone uses in its own questions and settings.
const PHONE = Platform.OS === 'ios'
  ? { asks: 'Choose “Allow While Using App” first, then “Change to Always Allow”.', settings: 'Choose Location, then Always.' }
  : { asks: 'Choose “While using the app” first, then “Allow all the time”.', settings: 'Choose Permissions, Location, then “Allow all the time”.' }

export default function LocationPage() {
  const router = useRouter()
  const { profile, activeLocation, signOut } = useAuth()
  const { setup } = useSetup()
  const { state, config, permission, loading, turnOn } = useLocationRule()
  const [busy, setBusy] = useState(false)
  // The phone asks once. After that only its settings can change the answer.
  const [asked, setAsked] = useState(false)

  if (loading) return <View className="flex-1 items-center justify-center bg-un1t-bg"><ActivityIndicator color={colors.accent} /></View>

  const settingUp = setup?.locked === true
  const onwards = <Button size="lg" className="mt-6" label={settingUp ? 'Back to your setup' : 'Go to the app'} onPress={() => (settingUp ? router.dismissTo(SETUP_HOME) : router.replace('/(tabs)'))} />

  if (state !== 'off') {
    return (
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
        {state === 'on' ? <Notice tone="mint" title="Location is on">You are clocked in when you arrive for a shift. You can still clock in by hand if your phone misses it.</Notice> : null}
        {state === 'by_hand' ? (
          <Notice tone="mint" title="You clock in by hand">
            {config?.excuse === 'waiting' ? 'Your manager has been told. The app is open while they look at it.' : 'The app does not ask for your location for your shifts.'}
          </Notice>
        ) : null}
        {state ? null : <Notice title="Nothing to do here">Location is only asked for when you are on a rota at a studio that records arrivals.</Notice>}
        {state ? <ListRow first className="mt-4" title="Clock in by hand" detail="Opens 45 minutes before your shift" onPress={() => router.push(CLOCK_IN)} /> : null}
        {onwards}
      </ScrollView>
    )
  }

  // Not while its questions are up: the page would change behind them.
  const inSettings = !busy && (asked || permission?.sendToSettings === true)
  async function turnItOn() {
    setBusy(true)
    const now = await turnOn()
    setBusy(false)
    if (now?.blocks) setAsked(true)
  }
  const confirmSignOut = () => Alert.alert('Sign out?', 'You can sign in again with your email.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
  ])
  const stillOpen = [
    ['Clock in by hand', CLOCK_IN], ['Time off', '/schedule/my-leave'], ['Your contracts', '/contracts'], ['Policies', '/policies'],
    canMobile(profile, 'invoices', activeLocation) && ['Your invoices', '/(tabs)/invoices'],
    canMobile(profile, 'expenses', activeLocation) && ['Your expenses', '/(tabs)/expenses'],
  ].filter(Boolean)

  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
      {/* Nothing is behind this page while the rest of the app waits. */}
      <Stack.Screen options={{ title: inSettings ? 'Set location to Always' : 'Location clocks you in', ...(settingUp ? {} : { headerLeft: () => null }) }} />
      <Text className="text-row text-un1t-subtle">{config.gate_copy}</Text>
      <Notice className="mt-5" title={inSettings ? 'In your phone’s settings' : 'Your phone asks twice'}>
        {inSettings
          ? `${PHONE.settings}${permission?.whileUsing ? ' Yours is set to While Using.' : ''} Then come back here.`
          : PHONE.asks}
      </Notice>
      <Button size="lg" className="mt-5" label={inSettings ? 'Open phone settings' : 'Turn on location'} loading={busy} onPress={inSettings ? () => Linking.openSettings() : turnItOn} />
      <Button size="lg" variant="secondary" className="mt-3" label="I can’t or don’t want to use this" onPress={() => router.push('/location/excuse')} />
      {settingUp ? null : (
        <>
          <Text className="mt-8 text-section font-semibold text-un1t-text" accessibilityRole="header">Still open to you</Text>
          <Text className="mt-1 text-[15px] text-un1t-subtle">The rest of the app, your rota included, opens when location is on or you ask to do without it.</Text>
          {stillOpen.map(([label, path], i) => <ListRow key={path} first={i === 0} title={label} onPress={() => router.push(path)} />)}
          <ListRow title="Delete your account" detail="Opens the website" onPress={() => Linking.openURL(`${API_BASE}/account-deletion`).catch(() => {})} />
          <Button variant="ghost" className="mt-6" label="Sign out" onPress={confirmSignOut} />
        </>
      )}
    </ScrollView>
  )
}
