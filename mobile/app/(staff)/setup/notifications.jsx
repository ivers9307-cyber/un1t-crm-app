import { useCallback, useEffect, useState } from 'react'
import { AppState, Linking, ScrollView } from 'react-native'
import { useRouter } from 'expo-router'
import * as Notifications from 'expo-notifications'
import { Button, Notice, Text } from '../../../components/ui'
import { registerForPushNotifications } from '../../../lib/push-register'
import { SETUP_HOME } from '../../../lib/setup'

export default function SetupNotifications() {
  const router = useRouter()
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const read = useCallback(async () => {
    const now = await Notifications.getPermissionsAsync().then((p) => p.status, () => null)
    setStatus(now)
    return now
  }, [])
  useEffect(() => {
    read()
    // Back from the phone's settings.
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') read() })
    return () => sub.remove()
  }, [read])

  async function turnOn() {
    setBusy(true)
    await registerForPushNotifications().catch(() => {})
    const now = await read()
    setBusy(false)
    if (now === 'granted') router.dismissTo(SETUP_HOME)
  }
  const on = status === 'granted'
  const off = status === 'denied'
  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
      <Text className="mb-5 text-row text-un1t-subtle">We tell you when your rota changes, when somebody sends you a message, and when something is waiting for you.</Text>
      {on ? <Notice tone="mint" title="Notifications are on" /> : null}
      {off ? <Notice tone="apricot" title="Notifications are off">You can turn them on in your phone’s settings.</Notice> : null}
      {on ? null : (
        <Button size="lg" className="mt-3" label={off ? 'Open settings' : 'Turn on notifications'} loading={busy} onPress={off ? () => Linking.openSettings() : turnOn} />
      )}
      <Button size="lg" variant="ghost" className="mt-3" label={on ? 'Back to your setup' : 'Not now'} onPress={() => router.dismissTo(SETUP_HOME)} />
    </ScrollView>
  )
}
