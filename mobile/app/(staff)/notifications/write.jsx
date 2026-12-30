// NOTIFCENTRE.1 — a manager or owner writes to one person or to everyone at a
// studio. Nothing goes before the review, and one written message has one key,
// so pressing Send again after a lost answer never sends it twice.
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { MESSAGE_BODY_MAX, MESSAGE_TITLE_MAX, peopleText, ringPreview } from 'shared/staff-notifications'
import { Button, Field, Modal, Notice, Text, TextInput } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import ChoiceChips from '../../../components/ChoiceChips'
import { draftUuid } from '../../../lib/email-api'
import { sendMessage, writeOptions } from '../../../lib/notifications-api'
import { colors } from '../../../lib/colors'

const INPUT = 'rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-[17px] text-un1t-text'

export default function WriteMessageScreen() {
  const router = useRouter()
  const [options, setOptions] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [audience, setAudience] = useState(null)
  const [person, setPerson] = useState(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [problem, setProblem] = useState(null)
  const [review, setReview] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState(null)
  const key = useRef(null)
  const turn = useRef(0)
  const asked = useRef(undefined)

  const load = useCallback(async (locationId) => {
    const mine = ++turn.current
    asked.current = locationId
    setOptions((o) => (o ? { ...o, location_id: locationId, recipients: null } : null))
    setLoadError(null); setAudience(null); setPerson(null)
    try {
      const next = await writeOptions(locationId)
      if (mine === turn.current) setOptions(next)
    } catch (err) {
      if (mine === turn.current) setLoadError(err.message)
    }
  }, [])
  useEffect(() => { load() }, [load])

  const people = options?.recipients || []
  const studio = options?.studios.find((s) => s.id === options.location_id)?.name || 'this studio'
  const chosen = audience === 'everyone' ? people : people.filter((p) => p.id === person)
  const edit = (set) => (value) => { key.current = null; setProblem(null); set(value) }

  function toReview() {
    if (!chosen.length) return setProblem('Choose who gets it.')
    if (!title.trim()) return setProblem('Give it a title.')
    if (!body.trim()) return setProblem('Write the message.')
    key.current = key.current || draftUuid()
    setSendError(null)
    return setReview(true)
  }

  async function send() {
    setSending(true); setSendError(null)
    try {
      const sent = await sendMessage({
        location_id: options.location_id, title, body, client_key: key.current, audience,
        ...(audience === 'one' ? { profile_id: person } : {}),
      })
      setReview(false)
      router.replace(`/notifications/${sent.id}`)
    } catch (err) {
      setSendError(err.message)
      setSending(false)
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: 'Write a message', headerLeft: () => <BackHeaderLeft label="Notifications" fallbackHref="/notifications" /> }} />
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16" keyboardShouldPersistTaps="handled">
        {loadError ? <Notice tone="rose" className="mb-4" onAction={() => load(asked.current)} actionLabel="Try again">{loadError}</Notice> : null}
        {options?.studios.length > 1 ? (
          <Field label="Studio" className="mb-5">
            <ChoiceChips options={options.studios.map((s) => ({ key: s.id, label: s.name }))} value={options.location_id} onChange={(id) => { key.current = null; load(id) }} />
          </Field>
        ) : null}
        <Field label="Who gets it" className="mb-5">
          {options?.recipients ? (people.length ? (
            <ChoiceChips
              options={[{ key: 'everyone', label: `Everyone else at ${studio} (${people.length})` }, { key: 'one', label: 'One person' }]}
              value={audience}
              onChange={edit(setAudience)}
            />
          ) : <Text className="text-[15px] text-un1t-subtle">Nobody else works here yet.</Text>)
            : loadError ? null : <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" className="self-start" />}
        </Field>
        {audience === 'one' ? (
          <Field label="Person" className="mb-5">
            <ChoiceChips options={people.map((p) => ({ key: p.id, label: p.name }))} value={person} onChange={edit(setPerson)} />
          </Field>
        ) : null}
        <Field label="Title" hint={`${title.length} of ${MESSAGE_TITLE_MAX}`} className="mb-5">
          {(p) => <TextInput {...p} value={title} onChangeText={edit(setTitle)} maxLength={MESSAGE_TITLE_MAX} className={INPUT} />}
        </Field>
        <Field label="Message" hint={`No customer details. ${body.length} of ${MESSAGE_BODY_MAX}`}>
          {(p) => <TextInput {...p} value={body} onChangeText={edit(setBody)} maxLength={MESSAGE_BODY_MAX} multiline textAlignVertical="top" style={{ minHeight: 120 }} className={INPUT} />}
        </Field>
        {problem ? <Notice tone="rose" className="mt-4">{problem}</Notice> : null}
        <Button size="lg" className="mt-6" label="Review and send" disabled={!options?.recipients} onPress={toReview} />
      </ScrollView>

      <Modal
        open={review}
        dismissable={!sending}
        onClose={() => setReview(false)}
        title={audience === 'everyone' ? `Send to ${peopleText(chosen.length)}?` : `Send to ${chosen[0]?.name}?`}
        footer={(
          <>
            <Button label="Go back" variant="secondary" disabled={sending} onPress={() => setReview(false)} />
            <Button label="Send message" loading={sending} onPress={send} />
          </>
        )}
      >
        <Text className="text-row text-un1t-text">{audience === 'everyone' ? `Everyone who works at ${studio}, apart from you, will see this in their notifications.` : `Only ${chosen[0]?.name} will see this.`}</Text>
        <View className="my-3 rounded-2xl bg-un1t-surface p-4">
          <Text className="text-row font-semibold text-un1t-text">{title.trim()}</Text>
          <Text className="mt-0.5 text-[15px] text-un1t-text">{body.trim()}</Text>
        </View>
        <Text className="text-[15px] text-un1t-subtle">{ringPreview(chosen, options?.rings_now)}</Text>
        {sendError ? <Notice tone="rose" className="mt-3">{sendError}</Notice> : null}
      </Modal>
    </KeyboardAvoidingView>
  )
}
