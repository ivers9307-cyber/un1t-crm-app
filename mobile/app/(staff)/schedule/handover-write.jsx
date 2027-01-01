// HANDOVER.1 — leave a handover note, or change your own (`id`).
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { HANDOVER_MAX, normaliseHandover } from 'shared/shift-handover'
import { Button, Field, Notice, Text, TextInput } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { useAuth } from '../../../lib/auth-context'
import { addHandover, editHandover, listHandovers } from '../../../lib/handover'
import { colors } from '../../../lib/colors'

const INPUT = 'rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-[17px] text-un1t-text'

export default function HandoverWriteScreen() {
  const router = useRouter()
  const { locations, activeLocation } = useAuth()
  const params = useLocalSearchParams()
  const locationId = typeof params.loc === 'string' ? params.loc : activeLocation?.id
  const id = typeof params.id === 'string' ? params.id : null
  const studio = (locations || []).find((l) => l.id === locationId)?.name || 'this studio'
  const [body, setBody] = useState(id ? null : '') // null = the note is still being read
  const [problem, setProblem] = useState(null)
  const [saving, setSaving] = useState(false)
  const pressed = useRef(false)

  useEffect(() => {
    if (!id) return undefined
    let alive = true
    listHandovers(locationId).then(({ notes }) => {
      if (!alive) return
      const note = notes.find((n) => n.id === id && n.mine)
      if (note) setBody(note.body)
      else setProblem('This note is no longer open.')
    }).catch((err) => { if (alive) setProblem(err.message) })
    return () => { alive = false }
  }, [id, locationId])

  async function save() {
    const text = normaliseHandover(body)
    if (!text) return setProblem('Write the note first.')
    if (pressed.current) return undefined
    pressed.current = true
    setSaving(true); setProblem(null)
    try {
      if (id) await editHandover(id, text)
      else await addHandover(locationId, text)
      if (router.canGoBack()) router.back()
      else router.replace('/')
    } catch (err) {
      setProblem(err.message)
      setSaving(false)
      pressed.current = false
    }
    return undefined
  }

  const title = id ? 'Edit note' : 'Leave a note'
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title, headerLeft: () => <BackHeaderLeft label="Cancel" fallbackHref="/" /> }} />
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pt-4 pb-16" keyboardShouldPersistTaps="handled">
        <Text className="mb-4 text-[15px] text-un1t-subtle">Everyone who works at {studio} can read this.</Text>
        {body === null ? (problem ? null : <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" className="py-6" />) : (
          <>
            <Field label="What should the next team know?" hint={`Leave out health and payment details. ${body.length} of ${HANDOVER_MAX}`}>
              {(p) => (
                <TextInput {...p} value={body} onChangeText={(t) => { setProblem(null); setBody(t) }} maxLength={HANDOVER_MAX} autoFocus multiline textAlignVertical="top" style={{ minHeight: 140 }} className={INPUT} />
              )}
            </Field>
            <Button size="lg" className="mt-6" label={id ? 'Save change' : 'Leave note'} loading={saving} onPress={save} />
          </>
        )}
        {problem ? <Notice tone="rose" className="mt-4">{problem}</Notice> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
