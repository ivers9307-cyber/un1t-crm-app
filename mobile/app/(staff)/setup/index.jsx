// The list a new person comes back to: what is done, and one button to the next
// thing. The website's twin is src/components/setup/SetupHome.jsx.
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, AppState, ScrollView, View } from 'react-native'
import { Redirect, Stack, useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as Notifications from 'expo-notifications'
import { Button, ListRow, Text } from '../../../components/ui'
import { useAuth } from '../../../lib/auth-context'
import { useSetup } from '../../../lib/setup-context'
import { useLocationRule } from '../../../lib/location-context'
import { appSteps, nextStep, oneStepPath, stepPath } from '../../../lib/setup'
import { canMobile } from '../../../lib/permissions'
import { colors } from '../../../lib/colors'

const ICON = { done: ['checkmark-circle', colors.accent], wait: ['time-outline', colors.subtle], todo: ['ellipse-outline', colors.subtle] }

export default function SetupHome() {
  const router = useRouter()
  const { profile, activeLocation, signOut } = useAuth()
  const { setup, loading, reload } = useSetup()
  const { state: location } = useLocationRule()
  const pushOn = canMobile(profile, 'push_notifications', activeLocation)
  const [permission, setPermission] = useState(null)

  const readPermission = useCallback(() => {
    Notifications.getPermissionsAsync().then((p) => setPermission(p.status), () => setPermission(null))
  }, [])
  useFocusEffect(useCallback(() => { reload(); readPermission() }, [reload, readPermission]))
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') readPermission() })
    return () => sub.remove()
  }, [readPermission])

  if (loading) return <View className="flex-1 items-center justify-center bg-un1t-bg"><ActivityIndicator color={colors.accent} /></View>
  // Nothing to do, or one step they were asked for: there is no list.
  const straightTo = oneStepPath(setup)
  if (straightTo) return <Redirect href={straightTo} />

  const steps = appSteps(setup, pushOn ? permission : null, location)
  const next = nextStep(steps)
  const open = (step) => { const path = stepPath(step, setup); if (path) router.push(path) }
  const openAnyTime = [
    ['Your contracts', '/contracts'], ['Policies', '/policies'], ['Time off', '/schedule/my-leave'],
    canMobile(profile, 'invoices', activeLocation) && ['Your invoices', '/(tabs)/invoices'],
    canMobile(profile, 'expenses', activeLocation) && ['Your expenses', '/(tabs)/expenses'],
  ].filter(Boolean)
  const confirmSignOut = () => Alert.alert('Sign out?', 'What you have done is saved. Sign in again with your email.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
  ])

  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
      {/* Nothing is behind this page while the rest of the app waits. */}
      {setup.locked ? <Stack.Screen options={{ headerLeft: () => null }} /> : null}
      <Text className="mb-3 text-row text-un1t-subtle">
        {next ? `${steps.filter((s) => s.state === 'done').length} of ${steps.length} done. Everything is saved as you go.` : 'That’s everything for now.'}
      </Text>
      <View>
        {steps.map((s, i) => (
          <ListRow
            key={s.key}
            first={i === 0}
            title={s.label}
            detail={s.words}
            left={<Ionicons name={ICON[s.state][0]} size={28} color={ICON[s.state][1]} />}
            onPress={stepPath(s, setup) ? () => open(s) : undefined}
            accessibilityLabel={`${s.label}. ${s.words}`}
          />
        ))}
      </View>
      {next ? <Button size="lg" className="mt-5" label={`Continue: ${next.label.toLowerCase()}`} onPress={() => open(next)} /> : null}
      {setup.locked ? (
        <>
          <Text className="mt-8 text-section font-semibold text-un1t-text" accessibilityRole="header">Open any time</Text>
          <Text className="mt-1 text-[15px] text-un1t-subtle">The rest of the app opens when your setup is done.</Text>
          {openAnyTime.map(([label, path], i) => <ListRow key={path} first={i === 0} title={label} onPress={() => router.push(path)} />)}
        </>
      ) : (
        <Button size="lg" variant={next ? 'secondary' : 'primary'} className="mt-3" label="Go to the app" onPress={() => router.replace('/(tabs)')} />
      )}
      <Button variant="ghost" className="mt-6" label="Sign out" onPress={confirmSignOut} />
    </ScrollView>
  )
}
