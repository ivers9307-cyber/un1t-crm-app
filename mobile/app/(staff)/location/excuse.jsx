import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native'
import { useRouter } from 'expo-router'
import { Button, Field, Notice, Text, TextInput } from '../../../components/ui'
import { useSetup } from '../../../lib/setup-context'
import { useLocationRule } from '../../../lib/location-context'
import { askToBeExcused } from '../../../lib/location-api'
import { SETUP_HOME } from '../../../lib/setup'

export default function LocationExcuse() {
  const router = useRouter()
  const { setup } = useSetup()
  const { reload } = useLocationRule()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function send() {
    setBusy(true); setError(null)
    const res = await askToBeExcused(note.trim())
    if (!res.success) { setError(res.error || 'That was not sent. Try again.'); setBusy(false); return }
    await reload()
    if (setup?.locked) router.dismissTo(SETUP_HOME)
    else router.replace('/(tabs)')
  }
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16" keyboardShouldPersistTaps="handled">
        <Text className="mb-5 text-row text-un1t-subtle">That’s fine, and it doesn’t change your job or your pay. You clock in by hand instead.</Text>
        <Field label="Anything you want to tell your manager" hint="You don’t have to say why. Only the managers who answer this see it, and it is deleted once they do.">
          {(p) => (
            <TextInput
              {...p}
              value={note}
              onChangeText={setNote}
              multiline
              textAlignVertical="top"
              maxLength={500}
              style={{ minHeight: 96 }}
              className="rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-[17px] text-un1t-text"
            />
          )}
        </Field>
        <Notice className="mt-5" title="What happens next">Your manager is told. The app opens now, and you clock in by hand while they look at it.</Notice>
        {error ? <Notice tone="rose" className="mt-4">{error}</Notice> : null}
        <Button size="lg" className="mt-6" label="Ask my manager and open the app" loading={busy} onPress={send} />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
