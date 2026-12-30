import { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { Redirect } from 'expo-router'
import { Button, Field, Notice, Text, TextInput } from '../../../components/ui'
import { useAuth } from '../../../lib/auth-context'
import { useSetup } from '../../../lib/setup-context'
import { saveMyDetails } from '../../../lib/setup-api'
import { SETUP_HOME } from '../../../lib/setup'
import { useStepDone } from '../../../lib/use-step-done'

export default function SetupDetails() {
  const done = useStepDone()
  const { refresh } = useAuth()
  const { setup } = useSetup()
  const [typed, setTyped] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  if (!setup) return <Redirect href={SETUP_HOME} />
  const name = typed ?? setup.name

  async function save() {
    setBusy(true); setError(null)
    const res = await saveMyDetails(name)
    if (!res.success) { setError(res.error || 'That was not saved. Try again.'); setBusy(false); return }
    if (name !== setup.name) refresh().catch(() => {}) // the name on the rest of the app
    await done()
  }
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16" keyboardShouldPersistTaps="handled">
        <Field label="Full name" hint={setup.canRename ? 'As it should appear on your contract.' : 'This is the name on your contract. Ask your manager if it needs changing.'}>
          {(p) => (
            <TextInput
              {...p}
              value={name}
              onChangeText={setTyped}
              editable={setup.canRename}
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              maxLength={200}
              className={`min-h-[52px] rounded-[10px] border border-un1t-border px-3 py-3 text-[17px] text-un1t-text ${setup.canRename ? 'bg-un1t-bg' : 'bg-un1t-surface'}`}
            />
          )}
        </Field>
        <View className="mt-6">
          {setup.facts.map(([label, words], i) => (
            <View key={label} className={`flex-row justify-between gap-4 py-3 ${i ? 'border-t border-un1t-border' : ''}`}>
              <Text className="text-row text-un1t-subtle">{label}</Text>
              <Text className="flex-1 text-right text-row font-medium text-un1t-text">{words}</Text>
            </View>
          ))}
        </View>
        <Text className="mt-3 text-[15px] text-un1t-subtle">Something wrong in this list? {setup.hereBefore ? 'Tell your manager.' : 'Tell your manager before you sign your contract.'}</Text>
        {error ? <Notice tone="rose" className="mt-4">{error}</Notice> : null}
        <Button size="lg" className="mt-6" label={setup.hereBefore ? 'Save' : 'Save and continue'} loading={busy} disabled={!name.trim()} onPress={save} />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
